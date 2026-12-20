from .repository import Repository, Row
from typing import Any
from .repository import uid, require, unit, encode, Problem


def outbox(db: Repository, j: Row) -> None:
    db.insert(
        "outbox_event",
        job_id=j["id"],
        generation=j["attempt_no"],
        route="extraction" if j["kind"] == "extraction" else "integration",
    )


def enqueue(db: Repository, p: str, u: str, kind: str, config: Row, **refs: Any) -> Row:
    j = db.insert(
        "job",
        project_id=p,
        created_by=u,
        kind=kind,
        status="queued",
        attempt_no=0,
        config=config,
        **refs,
    )
    outbox(db, j)
    db.audit(u, "job.create", j["id"], kind=kind)
    return dict(job_id=j["id"])


def claim(db: Repository, id: str, extraction: bool) -> Row | None:
    rows = db.query(
        """update job set status='running',attempt_no=attempt_no+1,lease_token=:t,lease_until=clock_timestamp()+interval '5 min'
 where id=:i and status='queued' and (kind='extraction')=:x returning *""",
        i=id,
        t=uid(),
        x=extraction,
    )
    if rows:
        j = rows[0]
        db.insert(
            "job_attempt", job_id=id, attempt_no=j["attempt_no"], status="running"
        )
        db.audit(
            j["created_by"], "job.start", id, attempt=j["attempt_no"], kind=j["kind"]
        )
        return j
    return None


def guard(db: Repository, id: str, token: str) -> Row:
    rows = db.query(
        "select * from job where id=:i and status='running' and lease_token=:t and lease_until>clock_timestamp() for update",
        i=id,
        t=token,
    )
    if not rows:
        raise Problem(409, "lease", "Истекла аренда задания")
    return rows[0]


def heartbeat(id: str, t: str) -> bool:
    with unit() as db:
        return bool(
            db.query(
                "update job set lease_until=clock_timestamp()+interval '5 min' where id=:i and lease_token=:t and lease_until>clock_timestamp() returning id",
                i=id,
                t=t,
            )
        )


def finish(
    db: Repository,
    j: Row,
    result: Row,
    error: str | None = None,
    expired: bool = False,
    retry: bool = False,
) -> None:
    status = "expired" if expired else "failed" if error else "succeeded"
    i = j["id"]
    a = j["attempt_no"]
    retry = bool(
        error and retry and a < 3 and j["kind"] not in ("delivery", "reconcile")
    )
    why = (
        dict(
            code=error,
            message="Проверьте подключение и входные данные",
            retryable=retry,
            trace_id=j["trace_id"],
            job_id=i,
            attempt=a,
        )
        if error
        else None
    )
    db.query(
        "update job_attempt set status=:s,error=:e where job_id=:i and attempt_no=:a",
        s=status,
        e=encode(why) if why else None,
        i=i,
        a=a,
    )
    final = "queued" if retry else "failed" if error else "succeeded"
    rows = db.query(
        """update job set status=:s,lease_token=null,lease_until=null,result=:r where id=:i and lease_token=:t
 and (lease_until<=clock_timestamp())=:expired returning id""",
        s=final,
        r=encode(why or result),
        i=i,
        t=j["lease_token"],
        expired=expired,
    )
    require(rows, "Аренда недействительна", status=409, code="lease")
    if retry:
        outbox(db, j)
    if error and j["kind"] == "export":
        db.query(
            "update export_snapshot set status=:s where id=:e",
            s=final,
            e=j["export_id"],
        )
    if error and j["kind"] == "delivery":
        db.query(
            "update delivery_attempt set outcome='unknown' where job_id=:i and outcome='sending'",
            i=i,
        )
    db.audit(
        j["created_by"],
        "job.finish",
        i,
        error or result.get("outcome", status),
        attempt=a,
        kind=j["kind"],
        export_id=j["export_id"],
        trace_id=j["trace_id"],
    )


def recover(db: Repository) -> None:
    for j in db.query(
        "select * from job where status='running' and lease_until<=clock_timestamp() for update skip locked"
    ):
        finish(db, j, {}, "lease_expired", True, True)


def can_retry(j: Row) -> bool:
    return (
        j["status"] == "failed"
        and j["kind"] not in ("delivery", "reconcile")
        and max(j["tries"].values(), default=0) < 3
    )


def retry(db: Repository, p: str, u: str, id: str) -> Row:
    j = db.one("select * from job where project_id=:p and id=:i for update", i=id, p=p)
    require(
        can_retry(j),
        "Повтор запрещён. Проверьте лимит или откройте снимок",
        status=409,
    )
    db.query("update job set status='queued',result=null where id=:i", i=id)
    if j["kind"] == "export":
        db.query(
            "update export_snapshot set status='queued' where id=:e", e=j["export_id"]
        )
    outbox(db, j)
    db.audit(u, "job.retry", id)
    return dict(job_id=id)
