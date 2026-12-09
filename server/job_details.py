"""Operational details for an already authorized job in the active project."""

from .repository import Repository, Row


def details(db: Repository, p: str, job: Row, rights: set[str]) -> Row:
    i = job["id"]
    admin = "admin" in rights
    # Attempts have no timestamp columns. Use only matching historical events.
    events = db.query(
        """select a.action,a.changes->>'attempt' attempt,a.created_at
        from audit_event a join job j on cast(j.id as text)=a.object_id
        where j.id=:i and j.project_id=:p and a.object_type='job'
          and a.action in ('job.start','job.finish')""",
        p=p,
        i=i,
    )
    times = {(e["attempt"], e["action"]): e["created_at"] for e in events}
    for attempt in job["attempts"] or []:
        number = str(attempt["attempt_no"])
        attempt["started_at"] = times.get((number, "job.start"))
        attempt["finished_at"] = times.get((number, "job.finish"))

    if admin:
        job["initiator"] = db.one(
            """select u.login from job j join app_user u on j.created_by=u.id
            where j.project_id=:p and j.id=:i""",
            p=p,
            i=i,
        )["login"]
    if job["document_version_id"] and rights & {"operator", "expert"}:
        job["original"] = db.one(
            """select v.version_no,v.metadata->>'reported_period' period
            from document_version v join document d on d.id=v.document_id
            where d.project_id=:p and v.id=:v""",
            p=p,
            v=job["document_version_id"],
        )
    if job["kind"] == "extraction":
        job.update(
            db.one(
                """select s.version_no schema_no,j.config->>'prompt_version' prompt_version
               from job j join schema_version s on s.id=j.schema_version_id
               where j.id=:i and j.project_id=:p and s.project_id=:p""",
                p=p,
                i=i,
            )
        )
        if rights & {"operator", "expert"}:
            job["examples"] = (
                db.one(
                    "select config->'examples' samples from job where id=:i and project_id=:p",
                    i=i,
                    p=p,
                )["samples"]
                or []
            )
            job["examples"] = [
                dict(id=e["id"], title=e["sample"]["field"]["title"])
                for e in job["examples"]
            ]
        job["metrics"] = db.query(
            "select attempt,position,metrics from ai_measure where job_id=:i order by attempt,position",
            i=i,
        )
        job["units"] = db.query(
            """select n, coalesce((j.tries->>cast(n-1 as text))::integer,0) tries,
                    c.job_id is not null done
               from job j cross join lateral generate_series(1,jsonb_array_length(j.config->'plan')) n
               left join checkpoint c on c.job_id=j.id and c.unit_id=cast(n-1 as text)
               where j.id=:i and j.project_id=:p order by n""",
            p=p,
            i=i,
        )
        job["related"] = db.query(
            """select other.id, other.status, other.created_at, other.id=j.parent_job_id is_parent
               from job j join job other on other.parent_job_id=j.id or other.id=j.parent_job_id
               where j.project_id=:p and j.id=:i and other.project_id=:p and other.kind='extraction'
               order by other.created_at""",
            p=p,
            i=i,
        )
        if job["status"] == "succeeded" and rights & {"operator", "expert"}:
            job["resolved"] = db.query(
                "select position,draft_id from ai_resolution where job_id=:i", i=i
            )
            job["drafts"] = db.query(
                """select d.id,d.review_status from draft d join job j on j.id=d.job_id
                   where j.project_id=:p and j.id=:i order by d.review_status,d.id""",
                p=p,
                i=i,
            )
    elif job["kind"] in {"export", "delivery", "reconcile"} and admin:
        # Distinguish the job's original outcome from the current state after reconciliation.
        job["snapshot"] = db.one(
            """select e.id,e.status,
                (select outcome from delivery_attempt where export_id=e.id
                    order by attempt_no desc limit 1) outcome
               from job j join export_snapshot e on e.id=j.export_id
               where j.id=:i and j.project_id=:p and e.project_id=:p""",
            p=p,
            i=i,
        )
        job["related"] = db.query(
            """select id,kind,status,created_at from job
               where project_id=:p and export_id=:e and id<>:i order by created_at""",
            p=p,
            e=job["snapshot"]["id"],
            i=i,
        )
    return job
