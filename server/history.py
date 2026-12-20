"""Read-only provenance of accepted versions within the requested project."""

from .registry import BASE
from .repository import Repository, Row


def versions(db: Repository, p: str, u: str, id: str) -> list[Row]:
    # The records endpoint checks the caller's project role. Follow only the
    # accepted draft and evidence, never other drafts or source fragments.
    rows = db.query(
        """
        with accepted as ("""
        + BASE
        + """ where r.project_id=:p and s.project_id=:p and r.id=:i)
        select v.*, a.login accepted_login, o.title document_title,
               dv.version_no document_no, d.candidates, j.config->>'mode' extraction_mode
        from accepted v
        join app_user a on a.id=v.accepted_by
        join document_version dv on dv.id=v.document_version_id
        join document o on o.id=dv.document_id and o.project_id=:p
        join draft d on d.id=v.draft_id and d.review_status='confirmed'
        join job j on j.id=d.job_id and j.project_id=:p
             and j.document_version_id=dv.id and j.schema_version_id=v.schema_version_id
        order by v.version_no desc""",
        p=p,
        i=id,
    )
    if not rows:
        return []
    by_draft = {v["draft_id"]: v for v in rows}
    for v in rows:
        # Keep conflicting alternatives distinct. A missing candidate does
        # not tell us the value of an earlier revision of the draft.
        v["proposals"] = {}
        for candidate in v.pop("candidates"):
            k = candidate["field_id"]
            if k in v["values"] and "value" in candidate:
                options = v["proposals"].setdefault(k, [])
                if candidate["value"] not in options:
                    options.append(candidate["value"])
        v["edits"] = []
        v["decisions"] = {}
    for edit in db.query(
        """select v.draft_id, a.created_at, actor.login, a.changes
        from record r join record_version v on r.id=v.record_id
        join audit_event a on a.object_id=cast(v.draft_id as text)
        left join app_user actor on actor.id=a.actor_id
        where r.project_id=:p and r.id=:i and a.action='draft.save'
        order by a.created_at, a.id""",
        p=p,
        i=id,
    ):
        version = by_draft.get(edit["draft_id"])
        if version:
            changes = edit["changes"]
            version["edits"].append(
                dict(
                    created_at=edit["created_at"],
                    login=edit["login"],
                    **{
                        k: changes[k]
                        for k in (
                            "reason",
                            "revision",
                            "changed",
                            "values",
                            "sources_changed",
                            "key_changed",
                        )
                        if k in changes
                    },
                )
            )
    for decision in db.query(
        """select v.draft_id, e.field_id, rd.created_at, actor.login,
                  rd.decision, rd.revision
        from record r join record_version v on r.id=v.record_id
        join accepted_evidence e on e.record_version_id=v.id
        join review_decision rd on rd.id=e.review_id and rd.draft_id=v.draft_id
                             and rd.field_id=e.field_id
        join app_user actor on actor.id=rd.actor_id
        where r.project_id=:p and r.id=:i""",
        p=p,
        i=id,
    ):
        version = by_draft.get(decision.pop("draft_id"))
        if version:
            version["decisions"][decision.pop("field_id")] = decision
    return rows
