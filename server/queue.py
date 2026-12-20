"""Summary for the expert queue. GET /drafts requires the project expert role."""

from .projects import roles
from .repository import Repository, Row


def drafts(db: Repository, p: str, u: str) -> list[Row]:
    columns = joins = ""
    if roles(db, p, u) & {"analyst", "consumer"}:
        columns = ",r.version_no,r.accepted_at,a.login accepted_login,r.record_id,r.id record_version_id"
        joins = """
        left join record_version r on r.draft_id=d.id and r.document_version_id=v.id
          and exists(select 1 from record rec where rec.id=r.record_id and rec.project_id=j.project_id)
        left join app_user a on a.id=r.accepted_by
        """
    return db.query(
        f"""
        select d.id,j.config->>'model' model,j.config->>'mode' mode,
          d.entity_key,d.revision,d.review_status,d.job_id,
          j.document_version_id,v.version_no document_no,o.title,
          s.version_no schema_no,jsonb_array_length(s.definition->'fields') total,
          (select count(*) from jsonb_each(d.decisions) decision
           where decision.value->>'decision' in ('supported','missing_verified')) checked{columns}
        from draft d
        join job j on d.job_id=j.id
        join document_version v on v.id=j.document_version_id
        join document o on o.id=v.document_id and o.project_id=j.project_id
        join schema_version s on s.id=j.schema_version_id and s.project_id=j.project_id
        {joins}
        where j.project_id=:p
        order by j.created_at desc,d.id
        """,
        p=p,
    )
