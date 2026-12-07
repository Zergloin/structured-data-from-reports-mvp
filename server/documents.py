"""Read models scoped to one registered original and the caller's project."""

from .repository import Repository, Row
from .projects import roles


def versions(db: Repository, p: str) -> list[Row]:
    return db.query(
        """
    select v.id,v.document_id,v.format,v.version_no,v.checksum,v.metadata,v.created_at,d.title,
           latest.status,latest.id job_id,latest.id is null pending,
           counts.waiting,counts.confirmed,counts.rejected
    from document_version v join document d on v.document_id=d.id
    left join lateral (select j.id,j.status from job j where j.project_id=d.project_id
        and j.document_version_id=v.id and j.kind='extraction'
        order by j.created_at desc,j.id limit 1) latest on true
    cross join lateral (select
        count(*) filter(where r.review_status='awaiting_review') waiting,
        count(*) filter(where r.review_status='confirmed') confirmed,
        count(*) filter(where r.review_status='rejected') rejected
        from job j join draft r on r.job_id=j.id where j.project_id=d.project_id
        and j.document_version_id=v.id and j.kind='extraction') counts
    where d.project_id=:p order by v.created_at desc,v.id""",
        p=p,
    )


def flow(db: Repository, p: str, u: str, id: str) -> Row:
    db.one(
        """select v.id from document_version v join document d on d.id=v.document_id
      where v.id=:i and d.project_id=:p""",
        p=p,
        i=id,
    )
    rights = roles(db, p, u)
    runs = db.query(
        """select j.id,j.created_at,j.status,j.attempt_no,j.parent_job_id,
        j.config->>'model' model,j.config->>'mode' mode,j.config->>'prompt_version' prompt,
        jsonb_array_length(j.config->'plan') portions,s.version_no schema_no,
        jsonb_array_length(j.result->'unresolved') unresolved
        from job j join schema_version s on s.id=j.schema_version_id
        where j.kind='extraction' and j.document_version_id=:i and j.project_id=:p and s.project_id=:p
        order by j.created_at desc,j.id""",
        p=p,
        i=id,
    )
    # Operators already see the generated draft IDs in job results. Values and
    # entity keys remain restricted to reviewers / readers of accepted versions.
    key = ",d.entity_key" if "expert" in rights else ""
    drafts = db.query(
        """select d.id,d.job_id,d.review_status"""
        + key
        + """
        from draft d join job j on j.id=d.job_id
        where j.project_id=:p and j.document_version_id=:i order by j.created_at desc,d.id""",
        p=p,
        i=id,
    )
    result: Row = dict(runs=runs, drafts=drafts, events=timeline(db, p, id, rights))
    if rights & {"analyst", "consumer"}:
        result["accepted"] = db.query(
            """select v.id,v.draft_id,v.record_id,v.version_no,
          r.work_item_id,r.performer_id,to_char(r.period,'YYYY-MM') period,v.values,s.definition
          from record_version v join record r on r.id=v.record_id
          join schema_version s on v.schema_version_id=s.id
          where r.project_id=:p and s.project_id=:p and v.document_version_id=:i
          order by v.accepted_at desc""",
            p=p,
            i=id,
        )
    if "consumer" in rights:
        result["exports"] = db.query(
            """
            select e.id,e.created_at,e.status,
              (select t.outcome from delivery_attempt t where t.export_id=e.id
                order by t.attempt_no desc limit 1) outcome,
              (select j.kind from job j where j.export_id=e.id and j.project_id=:p
                and j.status in ('queued','running') order by j.created_at desc limit 1) pending,
              array_agg(v.id order by i.ordinal) versions
            from record_version v join record r on r.id=v.record_id
            join export_item i on i.record_version_id=v.id
            join export_snapshot e on e.id=i.export_id
            where r.project_id=:p and e.project_id=:p and v.document_version_id=:v
            group by e.id order by e.created_at desc,e.id""",
            p=p,
            v=id,
        )
    return result


def timeline(db: Repository, p: str, id: str, rights: set[str]) -> list[Row]:
    """Action history for this original only. A single snapshot can include many originals."""
    from .audit import outcome

    events = db.query(
        """
    with runs as (
       select id,schema_version_id from job where project_id=:p and document_version_id=:v and kind='extraction'
    ), drafts as (
       select d.id,d.job_id from draft d join runs r on r.id=d.job_id
    ), accepted as (
       select v.id,v.draft_id,v.version_no,v.record_id
       from record_version v join record r on r.id=v.record_id
       join drafts d on d.id=v.draft_id
       where r.project_id=:p and v.document_version_id=:v
    ), snapshots as (
       select e.id,array_agg(i.record_version_id order by i.ordinal) versions
       from accepted v join export_item i on i.record_version_id=v.id
       join export_snapshot e on e.id=i.export_id
       where :consumer and e.project_id=:p group by e.id
    ), objects as (
       select 'document' kind,cast(:v as text) ref, null::uuid run_id,null::uuid draft_id,
              null::uuid export_id,null::integer version_no
       union all select 'job',cast(id as text),id,null,null,null from runs
       union all select 'draft',cast(id as text),job_id,id,null,null from drafts
       union all select 'record',cast(v.id as text),d.job_id,d.id,null,v.version_no
           from accepted v join drafts d on d.id=v.draft_id
       union all select 'export',cast(id as text),null,null,id,null from snapshots
       union all select 'delivery',cast(id as text),null,null,id,null from snapshots
       union all select 'job',cast(j.id as text),null,null,e.id,null
           from snapshots e join job j on j.export_id=e.id and j.project_id=:p and j.kind='export'
    )
    select a.id,a.created_at,a.action,o.run_id,o.draft_id,o.export_id,
           case when :reader then o.version_no end version_no,
           case when o.kind='job' and o.export_id is not null then 'export' end file_job,
           case when o.kind='job' or o.kind='delivery' then a.changes->>'attempt' end attempt,
           a.changes->>'outcome' outcome,
           case when (o.kind='draft' and :expert) or (o.kind='record' and :reader)
                     or o.export_id is not null then actor.login end actor,
           case when a.action='draft.save' then a.changes->>'revision' end revision,
           case when a.action='draft.decisions' then a.changes->>'decision' end decision,
           f.title field_title,
           case when a.action='export.create' then e.versions end versions
    from objects o join audit_event a on a.object_type=o.kind and a.object_id=o.ref
    left join app_user actor on actor.id=a.actor_id
    left join snapshots e on e.id=o.export_id
    left join runs r on r.id=o.run_id and a.action='draft.decisions'
    left join schema_field f on f.schema_version_id=r.schema_version_id
        and f.field_id=a.changes->>'field'
    where a.action in ('document.register','job.create','job.retry','job.start','job.finish',
            'draft.reject','record.confirm','export.create','delivery.delivery','delivery.result',
            'delivery.reconcile','delivery.manual')
       or (:expert and a.action in ('draft.save','draft.decisions'))
    order by a.created_at,case a.action when 'export.create' then 0 when 'job.create' then 1
        when 'job.start' then 2 else 3 end,a.id
    """,
        p=p,
        v=id,
        consumer="consumer" in rights,
        expert="expert" in rights,
        reader=bool(rights & {"analyst", "consumer"}),
    )
    for event in events:
        event["outcome"] = outcome(event["outcome"])
    return [{k: v for k, v in event.items() if v is not None} for event in events]
