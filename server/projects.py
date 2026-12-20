"""Project views. All queries run under the endpoint's access check and transaction."""

import os
from .repository import Repository, Row, require, uid
from .review import revision


def roles(db: Repository, p: str, u: str) -> set[str]:
    return {
        r["role"]
        for r in db.query(
            "select role from role_assignment where scope_id=:p and user_id=:u",
            p=p,
            u=u,
        )
    }


def overview(db: Repository, p: str, u: str) -> Row:
    rights = roles(db, p, u)
    result: Row = {}

    def counts(query: str) -> None:
        result.update(db.one(query, p=p))

    if rights & {"analyst", "operator"}:
        counts("""select max(version_no) filter(where status='published') published,
                 max(version_no) filter(where status='draft') draft_schema,
                 (select count(*) from work_item where project_id=:p and active) works,
                 (select count(*) from project_performer x join performer t on x.performer_id=t.id
                  where x.project_id=:p and x.active and t.active) people
                 from schema_version where project_id=:p""")
    if "operator" in rights:
        pending = """ from document_version v join document d on v.document_id=d.id where d.project_id=:p
        and not exists(select 1 from job j where j.document_version_id=v.id and j.kind='extraction')"""
        counts("select count(*) pending" + pending)
        result["waiting"] = db.query(
            "select v.id,d.title,v.version_no"
            + pending
            + " order by v.created_at desc limit 5",
            p=p,
        )
    if rights & {"operator", "admin"}:
        extra = "" if "admin" in rights else " and kind in ('import','extraction')"
        counts(
            """select count(*) filter(where status in ('queued','running')) processing,
              count(*) filter(where status='failed') failed from job where project_id=:p"""
            + extra
        )
        doc_cols = (
            ""
            if "operator" not in rights
            else """,document_version_id,
                (select d.title from document d join document_version v on d.id=v.document_id
                 where v.id=j.document_version_id and d.project_id=:p) title"""
        )
        result["jobs"] = db.query(
            "select id,kind,status,created_at"
            + doc_cols
            + " from job j where project_id=:p"
            + extra
            + " order by created_at desc limit 5",
            p=p,
        )
    if "expert" in rights:
        cond = """ from draft d join job j on d.job_id=j.id where j.project_id=:p and d.review_status='awaiting_review'"""
        counts("select count(*) waiting_review" + cond)
        result["queue"] = db.query(
            """select d.id,d.entity_key,(select o.title from document_version v join document o on o.id=v.document_id where v.id=j.document_version_id and o.project_id=:p) title"""
            + cond
            + " order by j.created_at,d.id limit 6",
            p=p,
        )
    if rights & {"analyst", "consumer"}:
        counts(
            "select count(*) records,count(distinct period) periods from record where project_id=:p"
        )
        result["recent"] = db.query(
            """select r.id,r.work_item_id,r.performer_id,to_char(r.period,'YYYY-MM') period,
            v.accepted_at accepted,v.values,s.definition from record r
            join lateral (select * from record_version rv where rv.record_id=r.id
                order by rv.version_no desc limit 1) v on true
            join schema_version s on v.schema_version_id=s.id and s.project_id=r.project_id
            where r.project_id=:p order by v.accepted_at desc,r.id limit 5""",
            p=p,
        )
        for item in result["recent"]:
            values = item.pop("values")
            item["preview"] = [
                dict(
                    id=f["field_id"],
                    title=f["title"],
                    unit=f.get("unit"),
                    value=values[f["field_id"]],
                )
                for f in item.pop("definition")["fields"][:3]
            ]
    if "consumer" in rights:
        snapshots = """ from export_snapshot e left join lateral
        (select outcome from delivery_attempt where export_id=e.id order by attempt_no desc limit 1) a on true where e.project_id=:p"""
        counts(
            "select count(*) exports,count(*) filter(where a.outcome='unknown') uncertain, (array_agg(e.id order by e.created_at desc) filter(where a.outcome='unknown'))[1] unknown_id"
            + snapshots
        )
        result["snapshots"] = db.query(
            "select e.id,e.created_at,e.status,a.outcome"
            + snapshots
            + " order by e.created_at desc limit 5",
            p=p,
        )
    if "admin" in rights:
        if os.getenv("RECONCILE") != "1":
            counts("""select count(*) manual_pending from export_snapshot e where project_id=:p and
            (select outcome from delivery_attempt where export_id=e.id order by attempt_no desc limit 1)='unknown'""")
        counts(
            "select count(distinct user_id) members from role_assignment where scope_id=:p"
        )
    return result


def works(db: Repository, p: str, u: str) -> list[Row]:
    rights = roles(db, p, u)
    cols = ""
    if rights & {"analyst", "consumer"}:
        cols += """, (select count(*) from record r where r.project_id=w.project_id and r.work_item_id=w.id) records,
             (select to_char(max(period),'YYYY-MM') from record r where r.project_id=w.project_id and r.work_item_id=w.id) last_period"""
    if rights & {"analyst", "expert"}:
        cols += """, (select count(*) from draft d join job j on d.job_id=j.id where j.project_id=w.project_id
         and d.entity_key->>'work_item_id'=w.id and d.review_status='awaiting_review') waiting"""
    active = " and w.active" if not rights & {"analyst", "expert", "consumer"} else ""
    return db.query(
        "select w.*"
        + cols
        + " from work_item w where w.project_id=:p"
        + active
        + " order by w.active desc,lower(w.name),w.id",
        p=p,
    )


def card(db: Repository, p: str, u: str, i: str) -> Row:
    rights = roles(db, p, u)
    w = db.one("select * from work_item where project_id=:p and id=:i", p=p, i=i)
    require(
        w["active"] or bool(rights & {"analyst", "expert", "consumer"}),
        "Работа недоступна",
        status=404,
    )
    if rights & {"analyst", "expert"}:
        w["drafts"] = db.query(
            """select d.id,d.entity_key->>'period' period,d.entity_key->>'performer_id' performer_id,d.review_status,
        v.id document_version_id,v.version_no document_no,o.title from draft d join job j on j.id=d.job_id
        join document_version v on v.id=j.document_version_id join document o on o.id=v.document_id
        where j.project_id=:p and o.project_id=:p and d.entity_key->>'work_item_id'=:i order by j.created_at desc""",
            p=p,
            i=i,
        )
    if rights & {"analyst", "consumer"}:
        w["results"] = db.query(
            """select r.id,to_char(r.period,'YYYY-MM') period,r.performer_id,v.version_no,v.draft_id,v.id record_version_id,
        f.id document_version_id,f.version_no document_no,o.title from record r join record_version v on r.id=v.record_id
        join document_version f on f.id=v.document_version_id join document o on o.id=f.document_id
        where r.project_id=:p and o.project_id=:p and r.work_item_id=:i order by r.period desc,v.version_no desc""",
            p=p,
            i=i,
        )
        # Only link drafts already visible in this project and work card.
        visible = {d["id"]: d for d in w.get("drafts", [])}
        for version in w["results"]:
            draft = visible.get(version.pop("draft_id"))
            if draft is not None:
                draft.update(record_id=version["id"], version_no=version["version_no"])
    return w


def people(db: Repository, p: str, u: str) -> list[Row]:
    rights = roles(db, p, u)
    cond = "" if "analyst" in rights else " and a.project_id is not null"
    if not rights & {"analyst", "expert", "consumer"}:
        cond += " and a.active and t.active"
    return db.query(
        """select t.id,t.display_name name,a.active and t.active active,t.active available
       from performer t left join project_performer a on a.performer_id=t.id and a.project_id=:p where true"""
        + cond
        + " order by lower(t.display_name),t.id",
        p=p,
    )


def add_work(db: Repository, p: str, u: str, name: str, code: str | None) -> Row:
    # Lock the project before allocating the next code, including manual inserts.
    db.one("select id from project where id=:p for update", p=p)
    if not code:
        n = db.one(
            """select coalesce(max(substring(id from 4)::integer),0)+1 n from work_item
                    where project_id=:p and id ~ '^WP-[0-9]{1,8}$'""",
            p=p,
        )["n"]
        code = f"WP-{n:02}" if n < 100000000 else "WP-" + uid()
    require(
        not db.query(
            "select id from work_item where project_id=:p and id=:i", p=p, i=code
        ),
        "Код занят. Выберите другой или оставьте поле пустым",
        "id",
    )
    db.audit(u, "work.create", code, scope=p, name=name)
    return db.insert("work_item", project_id=p, id=code, name=name, active=True)


def edit_work(
    db: Repository,
    p: str,
    u: str,
    i: str,
    n: int,
    name: str | None,
    active: bool | None,
) -> Row:
    require(
        name is not None or active is not None,
        "Измените название или доступность",
        "name",
    )
    row = db.one(
        "select * from work_item where project_id=:p and id=:i for update", p=p, i=i
    )
    revision(row, n)
    db.audit(u, "work.edit", i, scope=p, name=name, active=active, revision=n + 1)
    return db.one(
        """update work_item set name=coalesce(:name,name),active=coalesce(:active,active),
        revision=revision+1 where project_id=:p and id=:i returning *""",
        name=name,
        active=active,
        p=p,
        i=i,
    )


def enroll(db: Repository, p: str, u: str, name: str | None, code: str | None) -> Row:
    created = name is not None
    if created:
        code = code or "EMP-" + uid()[:8].upper()
        require(
            db.query(
                """insert into performer(id,display_name,active) values(:i,:n,true)
            on conflict do nothing returning id""",
                i=code,
                n=name,
            ),
            "Код занят. Выберите существующего исполнителя или измените код",
            "id",
        )
        db.audit(u, "performer.create", code, scope=p)
    require(
        code
        and db.query(
            "select id from performer where active and id=:i for share", i=code
        ),
        "Выберите действующего исполнителя",
        "id",
    )
    db.query(
        """insert into project_performer values(:p,:i,true) on conflict(project_id,performer_id)
         do update set active=true""",
        p=p,
        i=code,
    )
    db.audit(u, "performer.assign", str(code), project=p, active=True)
    return dict(id=code, created=created, active=True)


def summaries(db: Repository, areas: list[Row]) -> dict[str, str]:
    """Only show a measure the current role may see in that project."""
    result = {}
    for area in areas:
        r = area["roles"]
        if "analyst" in r or "consumer" in r:
            label, source = "записей", "record where project_id=:p"
        elif "expert" in r:
            label, source = (
                "на сверке",
                "draft d join job j on d.job_id=j.id where j.project_id=:p and d.review_status='awaiting_review'",
            )
        elif "operator" in r:
            label, source = "документов", "document where project_id=:p"
        else:
            label, source = "заданий", "job where project_id=:p"
        n = db.one("select count(*) n from " + source, p=area["id"])["n"]
        result[area["id"]] = f"{label} {n}"
    return result
