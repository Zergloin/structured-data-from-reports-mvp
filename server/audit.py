"""Read-only projections of audit_event. Never return the raw changes JSON."""

from datetime import datetime
from .repository import Repository, Row, require

# Permissions today cannot establish where an event happened in the past.
# Resolve immutable object references or use an explicit scope for scoped codes.
_SCOPED = """
with scoped as (
 select a.id,a.created_at,a.action,a.object_id,a.object_type,
        actor.login actor, subject.login subject,
        a.changes->>'outcome' outcome, a.changes->>'attempt' attempt,
        a.changes->>'revision' revision, a.changes->>'format' format,
        case when a.object_type='role' then a.changes->'previous' end previous,
        case when a.object_type='role' then a.changes->'roles' end roles,
        case when a.action='role.bootstrap' then a.changes->>'role' end initial_role,
        j.kind, j.id job_id
 from audit_event a
 left join app_user actor on actor.id=a.actor_id
 left join app_user subject on a.object_type in ('account','role')
           and cast(subject.id as text)=a.object_id
 left join job j on j.project_id=:p and cast(j.id as text)=case
      when a.object_type='job' then a.object_id
      when a.object_type='delivery' then a.changes->>'job_id' end
      and (a.object_type='job' or cast(j.export_id as text)=a.object_id)
 where case
   when a.object_type='job' then j.id is not null
   when a.object_type='document' then exists(
      select from document_version v join document d on d.id=v.document_id
      where cast(v.id as text)=a.object_id and d.project_id=:p)
   when a.object_type='draft' then exists(
      select from draft d join job t on t.id=d.job_id
      where cast(d.id as text)=a.object_id and t.project_id=:p)
   when a.object_type='record' then exists(
      select from record_version v join record r on r.id=v.record_id
      where cast(v.id as text)=a.object_id and r.project_id=:p)
   when a.object_type='schema' then exists(
      select from schema_version s where cast(s.id as text)=a.object_id and s.project_id=:p)
   when a.object_type in ('export','delivery') then exists(
      select from export_snapshot e where cast(e.id as text)=a.object_id and e.project_id=:p)
   when a.object_type='project' then a.object_id=:p
   when a.object_type in ('work','performer','role','account','integration','ai') then
       coalesce(a.changes->>'scope',a.changes->>'project')=:p
   else false end
)
"""

_OUTCOMES = {"ok", "denied", "succeeded", "unknown", "rejected", "accepted"}


def outcome(value: str | None) -> str | None:
    # Worker errors can carry integration codes. Only expose known outcomes.
    return value if not value or value in _OUTCOMES else "error"


def journal(
    db: Repository,
    p: str,
    employee: str,
    action: str,
    start: datetime | None,
    end: datetime | None,
    page: int,
    size: int,
    job_id: str | None = None,
) -> Row:
    require(not start or not end or start < end, "Проверьте даты.", "end")
    params = dict(p=p, employee=employee, action=action, start=start, end=end)
    conditions = []
    if job_id:
        params["job_id"] = job_id
        conditions.append("job_id=:job_id")
    if employee:
        conditions.append("(actor=:employee or subject=:employee)")
    if action:
        conditions.append("action=:action")
    if start:
        conditions.append("created_at>=:start")
    if end:
        conditions.append("created_at<:end")
    predicate = " and ".join(conditions) or "true"
    # Facets, count and page share the same database snapshot and scope.
    result = db.one(
        _SCOPED
        + f""", filtered as (
       select * from scoped where {predicate}
    )
    select (select count(*) from filtered) total,
      array(select distinct action from scoped order by action) actions,
      array(select actor from scoped where actor is not null
            union select subject from scoped where subject is not null order by 1) employees,
      (select coalesce(json_agg(t order by t.created_at desc,t.id desc),'[]'::json)
       from (select * from filtered order by created_at desc,id desc
         limit :size offset :offset) t) items""",
        **params,
        size=size,
        offset=(page - 1) * size,
    )
    for event in result["items"]:
        event["outcome"] = outcome(event["outcome"])
        if event["object_type"] in ("role", "account"):
            event.pop("object_id")
    return result
