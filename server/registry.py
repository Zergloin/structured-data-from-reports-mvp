from .repository import Repository, Row
from typing import Any
import os
import csv
import io
from .repository import require, encode, digest
from . import jobs, storage

BASE = """select v.*, r.project_id,to_char(r.period,'YYYY-MM') period,r.work_item_id,r.performer_id,s.definition, s.version_no schema_no,
 (select json_agg(e order by field_id) from accepted_evidence e where record_version_id=v.id) evidence
 from record_version v join record r on v.record_id=r.id join schema_version s on s.id=v.schema_version_id """


def selected(db: Repository, p: str, ids: list[str]) -> list[Row]:
    require(len(ids) == len(set(ids)), "Уберите повторяющиеся версии")
    rows = db.query(
        BASE
        + " join jsonb_array_elements_text(cast(:ids as jsonb)) with ordinality a(val,n) on v.id=cast(a.val as uuid) where r.project_id=:p order by n",
        p=p,
        ids=encode(ids),
    )
    require(len(rows) == len(ids), "Выберите версии своего проекта", status=403)
    return rows


def snapshot(db: Repository, p: str, u: str, ids: list[str]) -> Row:
    selected(db, p, ids)
    e = db.insert(
        "export_snapshot",
        project_id=p,
        created_by=u,
        status="queued",
        selection={"record_version_ids": ids},
    )["id"]
    db.query(
        "insert into export_item select :e,cast(val as uuid),n-1 from jsonb_array_elements_text(cast(:ids as jsonb)) with ordinality a(val,n)",
        e=e,
        ids=encode(ids),
    )
    db.query("update export_snapshot set sealed=true where id=:e", e=e)
    db.audit(u, "export.create", e)
    return dict(
        export_id=e, **jobs.enqueue(db, p, u, "export", {"format": 1}, export_id=e)
    )


def info(db: Repository, p: str, id: str, lock: bool = False) -> Row:
    row = db.one(
        "select * from export_snapshot where id=:i and project_id=:p"
        + (" for update" if lock else ""),
        i=id,
        p=p,
    )
    attempts = db.query(
        "select * from delivery_attempt where export_id=:i order by attempt_no desc",
        i=id,
    )
    row["attempts"] = attempts
    row["outcome"] = attempts[0]["outcome"] if attempts else None
    row["busy"] = bool(
        db.query(
            "select id from job where export_id=:e and status in ('queued','running')",
            e=id,
        )
    )
    row["can_reconcile"] = os.getenv("RECONCILE") == "1"
    return row


def timeline(db: Repository, p: str, u: str, id: str) -> list[Row]:
    # The current attempt changes on reconciliation. Its previous outcome comes
    # from the original job, while a manual decision has its own audit entry.
    return db.query(
        """select a.id,a.created_at,a.changes->>'attempt' attempt_no,
            case when a.action='delivery.manual' then 'manual' else j.kind end kind,
            case when a.action='delivery.manual' then a.changes->>'outcome'
                 else j.result->>'outcome' end outcome,
            case when a.action='delivery.manual' then a.changes->>'reason' end reason,
            case when a.action<>'delivery.manual' then j.status end status,
            case when a.action<>'delivery.manual' then f.created_at end finished_at
           from export_snapshot e
           join audit_event a on a.object_id=cast(e.id as text)
                and a.action in ('delivery.delivery','delivery.reconcile','delivery.manual')
           left join job j on cast(j.id as text)=a.changes->>'job_id'
                and j.project_id=e.project_id and j.export_id=e.id
           left join audit_event f on f.action='job.finish' and f.object_id=cast(j.id as text)
           where e.project_id=:p and e.id=:i
           order by a.created_at desc,a.id""",
        p=p,
        i=id,
    )


def delivery_tasks(db: Repository, p: str, u: str) -> list[Row]:
    # Operational metadata only. The admin endpoint does not expose a snapshot,
    # its items, document links, the exported file or consumer permissions.
    return db.query(
        """select e.id,e.payload_hash,d.attempt_no,d.job_id,j.created_at,
                  j.trace_id,j.config->>'mode' mode,
                  :network as can_reconcile,
                  exists(select 1 from job b where b.project_id=e.project_id
                         and b.export_id=e.id and b.status in ('queued','running')) busy
           from export_snapshot e
           join lateral (select attempt_no,job_id,outcome from delivery_attempt
                         where export_id=e.id order by attempt_no desc limit 1) d on true
           left join job j on j.project_id=e.project_id and j.id=d.job_id and j.export_id=e.id
           where e.project_id=:p and d.outcome='unknown'
           order by j.created_at desc,e.id""",
        network=os.getenv("RECONCILE") == "1",
        p=p,
    )


def deliver(
    db: Repository, p: str, u: str, e: str, kind: str, manual: Any = None
) -> Row:
    row = info(db, p, e, True)
    require(
        row["status"] == "ready" and not row["busy"],
        "Дождитесь готовности файла или окончания операции",
        status=409,
    )
    outcome = row["outcome"]
    if kind == "delivery":
        require(
            outcome in (None, "rejected"),
            "Повтор запрещён. Проверьте исход доставки",
            status=409,
            code="delivery_blocked",
        )
    else:
        require(
            outcome == "unknown",
            "Сверка доступна только при неизвестном исходе",
            status=409,
        )
        if manual:
            require(not row["can_reconcile"], "Используйте сетевую сверку", status=409)
            a = row["attempts"][0]
            require(
                manual.attempt_no in (None, a["attempt_no"]),
                "Сменилась попытка передачи. Проверьте её реквизиты ещё раз.",
                status=409,
            )
            db.query(
                "update delivery_attempt set outcome=:o where export_id=:i and attempt_no=:a",
                i=e,
                o=manual.outcome,
                a=a["attempt_no"],
            )
            db.audit(
                u,
                "delivery.manual",
                e,
                manual.outcome,
                reason=manual.reason,
                job_id=a["job_id"],
                attempt=a["attempt_no"],
            )
            return dict(export_id=e, outcome=manual.outcome)
        require(row["can_reconcile"], "Нужна ручная сверка", status=409)
    result = jobs.enqueue(
        db,
        p,
        u,
        kind,
        {"mode": os.getenv("ANALYTICS_MODE", "real"), "hash": row["payload_hash"]},
        export_id=e,
    )
    if kind == "delivery":
        db.insert(
            "delivery_attempt",
            export_id=e,
            attempt_no=len(row["attempts"]) + 1,
            outcome="sending",
            job_id=result["job_id"],
        )
    db.audit(
        u,
        "delivery." + kind,
        e,
        **result,
        attempt=len(row["attempts"]) + int(kind == "delivery"),
    )
    return result


def cell(v: object) -> object:
    if isinstance(v, str) and (
        v.lstrip().startswith(("=", "+", "-", "@")) or v.startswith(("\r", "\t", "\n"))
    ):
        return "'" + v
    return v


def csv_bytes(payload: Row) -> bytes:
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";")
    cols = [
        "record_id",
        "id",
        "version_no",
        "schema_version_id",
        "document_version_id",
        "project_id",
        "period",
        "work_item_id",
        "performer_id",
        "accepted_by",
        "accepted_at",
    ]
    fields = sorted({k for r in payload["records"] for k in r["values"]})
    writer.writerow(["export_id", "record_id", "record_version_id", *cols[2:], *fields])
    for r in payload["records"]:
        writer.writerow(
            [
                payload["export_id"],
                *[cell(r[k]) for k in cols],
                *[cell(r["values"].get(k)) for k in fields],
            ]
        )
    return out.getvalue().encode("utf-8-sig")


def claim(db: Repository, id: str) -> Row:
    j = jobs.claim(db, id, False)
    if not j:
        return {}
    e = j["export_id"]
    result = dict(
        lease_token=j["lease_token"], kind=j["kind"], config=j["config"], export_id=e
    )
    if j["kind"] == "export":
        db.query("update export_snapshot set status='running' where id=:i", i=e)
        result["records"] = db.query(
            BASE
            + " join export_item b on v.id=b.record_version_id where b.export_id=:i order by b.ordinal",
            i=e,
        )
    if j["kind"] == "delivery":
        key = db.one("select object_key from export_snapshot where id=:i", i=e)[
            "object_key"
        ]
        raw = storage.read(key + ".json")
        require(digest(raw) == j["config"]["hash"], "Проверьте файл", status=409)
        result["payload"] = raw.decode()
    return result


def complete(db: Repository, id: str, data: Any) -> Row:
    import base64

    j = jobs.guard(db, id, data.lease_token)
    e = j["export_id"]
    kind = j["kind"]
    result = {}
    if data.error:
        jobs.finish(db, j, {}, data.error, retry=kind == "export")
        return {}
    if kind == "export":
        key = "export/" + e + "/" + j["lease_token"]
        payload = data.payload
        require(
            payload
            and payload.get("export_id") == e
            and payload.get("records")
            == db.query(
                BASE
                + " join export_item b on v.id=b.record_version_id where b.export_id=:i order by b.ordinal",
                i=e,
            ),
            "Состав снимка не совпадает",
        )
        raw = encode(payload).encode()
        storage.put(key + ".json", raw)
        storage.put(key + ".csv", csv_bytes(payload))
        db.query(
            "update export_snapshot set object_key=:k,status='ready',payload_hash=:h where id=:i",
            k=key,
            h=digest(raw),
            i=e,
        )
    elif kind == "import":
        cfg = j["config"]
        result = storage.register(
            db,
            j["project_id"],
            j["created_by"],
            data.filename,
            base64.b64decode(data.file, validate=True),
            cfg["period"],
            origin=dict(
                source="archive",
                external_id=cfg["external_id"],
                external_version=cfg["external_version"],
            ),
        )
    else:
        require(data.outcome, "Укажите исход")
        a = db.one(
            "select * from delivery_attempt where export_id=:e order by attempt_no desc limit 1 for update",
            e=e,
        )
        require(
            a["outcome"] == ("sending" if kind == "delivery" else "unknown"),
            "Состояние изменилось",
            status=409,
        )
        db.query(
            "update delivery_attempt set outcome=:o,receipt=:r where export_id=:e and attempt_no=:a",
            o=data.outcome,
            r=encode(data.receipt) if data.receipt else None,
            e=e,
            a=a["attempt_no"],
        )
        result = dict(outcome=data.outcome)
        db.audit(
            j["created_by"],
            "delivery.result",
            e,
            data.outcome,
            attempt=a["attempt_no"],
            job_id=id,
        )
    jobs.finish(db, j, result)
    return result
