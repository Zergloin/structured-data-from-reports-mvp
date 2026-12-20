from .repository import Repository, Row
from typing import Any
from .repository import require, encode, uid
from .domain import basis, validate, Schema, definition


def allowed(db: Repository, p: str, key: Row) -> bool:
    return key["project_id"] == p and bool(
        db.query(
            """select w.id from work_item w join project_performer a using(project_id)
 join performer t on t.id=a.performer_id join project g on g.id=w.project_id
 where w.project_id=:p and w.id=:w and t.id=:t and w.active and a.active and g.active and t.active for share""",
            p=p,
            w=key["work_item_id"],
            t=key["performer_id"],
        )
    )


def revision(row: Row, n: int) -> None:
    require(
        row["revision"] == n,
        "Редакция изменилась. Сравните с сохранённой версией",
        status=409,
        code="revision_conflict",
    )


def schema_change(
    db: Repository, p: str, u: str, id: str, n: int, data: Schema | None = None
) -> Row:
    row = db.one(
        "select * from schema_version where id=:id and project_id=:p for update",
        id=id,
        p=p,
    )
    require(
        row["status"] == "draft", "Опубликованную схему изменять нельзя", status=409
    )
    revision(row, n)
    if data:
        spec = definition(data)
        db.query(
            "update schema_version set definition=:v,revision=revision+1 where id=:i",
            i=id,
            v=encode(spec),
        )
        db.audit(u, "schema.save", id, revision=n + 1)
        return dict(id=id, revision=n + 1)
    spec = definition(Schema(fields=row["definition"]["fields"]), True)
    for f in spec["fields"]:
        k = f["field_id"]
        prior = db.query(
            """select definition from schema_version where project_id=:p and status='published' and jsonb_exists(definition->'properties',:k) order by version_no desc limit 1""",
            p=p,
            k=k,
        )
        if prior:
            old = next(
                i for i in prior[0]["definition"]["fields"] if i["field_id"] == k
            )
            changed = any(
                old[a] != f[a]
                for a in ("datatype", "unit", "precision", "description", "minimum")
            )
            require(
                f["field_version"] >= old["field_version"] + int(changed),
                "Увеличьте версию смысла показателя",
                k,
            )
        db.insert(
            "schema_field",
            schema_version_id=id,
            **{a: b for a, b in f.items() if a != "minimum"},
        )
    db.query(
        "update schema_version set status='published',published_by=:u,published_at=now() where id=:i",
        u=u,
        i=id,
    )
    nxt = db.insert(
        "schema_version",
        project_id=p,
        schema_id=row["schema_id"],
        version_no=row["version_no"] + 1,
        status="draft",
        definition=spec,
    )
    db.audit(u, "schema.publish", id)
    return dict(schema_version_id=id, next_id=nxt["id"])


BASE = """select d.*,j.config->>'model' model,j.config->>'mode' mode,j.document_version_id,j.schema_version_id,s.definition, v.version_no document_no,o.title
 from draft d join job j on d.job_id=j.id join schema_version s on s.id=j.schema_version_id
 join document_version v on j.document_version_id=v.id join document o on v.document_id=o.id
 where j.project_id=:p and s.project_id=:p and o.project_id=:p and s.status='published'"""


def load(db: Repository, p: str, id: str, lock: bool = False) -> Row:
    row = db.one(
        BASE + " and d.id=:i" + (" for update of d" if lock else ""), p=p, i=id
    )
    if not lock:
        row["fragments"] = db.query(
            "select id,locator,ordinal from fragment where document_version_id=:v order by ordinal",
            v=row["document_version_id"],
        )
    return row


def evidence(db: Repository, d: Row, k: str) -> None:
    src = d["sources"][k]
    if d["values"][k] is None:
        require(src is None, "Для отсутствия снимите ссылку на цитату", k)
        return
    require(
        src
        and db.query(
            "select id from fragment where id=:i and document_version_id=:v and strpos(text,:q)>0",
            i=src["fragment_id"],
            v=d["document_version_id"],
            q=src["quote"],
        ),
        "Выберите фрагмент этой версии и точную цитату",
        k,
    )


def change(
    db: Repository, p: str, u: str, id: str, n: int, action: str, data: Any = None
) -> Row:
    d = load(db, p, id, True)
    require(
        d["review_status"] != "confirmed",
        "Запись уже принята",
        status=409,
        code="draft_already_confirmed",
    )
    require(d["review_status"] == "awaiting_review", "Проверка завершена", status=409)
    revision(d, n)
    decisions = d["decisions"]
    spec = d["definition"]
    if action == "reject":
        db.query("update draft set review_status='rejected' where id=:i", i=id)
        db.audit(u, "draft.reject", id, reason=data.reason)
        return dict(id=id)
    if action == "save":
        previous = d.copy()  # save replaces values, sources and key wholesale
        old = {k: basis(d, k) for k in d["values"]}
        d.update(data.model_dump(exclude={"reason"}))
        require(
            d["sources"].keys() == d["values"].keys(),
            "Согласуйте источники со значениями",
            "sources",
        )
    require(
        allowed(db, p, d["entity_key"]),
        "Проверьте проект, работу и назначение исполнителя",
        "entity_key",
    )
    validate(spec, d["values"], action == "confirm")
    if action == "save":
        for k in d["values"]:
            evidence(db, d, k)
            if old[k] != basis(d, k):
                decisions.pop(k, None)
        db.query(
            'update draft set entity_key=:k,"values"=:v,sources=:s,revision=revision+1,decisions=:r where id=:i',
            i=id,
            k=encode(d["entity_key"]),
            v=encode(d["values"]),
            s=encode(d["sources"]),
            r=encode(decisions),
        )
        db.audit(
            u,
            "draft.save",
            id,
            reason=data.reason,
            revision=n + 1,
            changed=[k for k in old if old[k] != basis(d, k)],
            values={
                k: {"before": previous["values"][k], "after": v}
                for k, v in d["values"].items()
                if previous["values"][k] != v
            },
            sources_changed=[
                k for k in old if previous["sources"][k] != d["sources"][k]
            ],
            key_changed=previous["entity_key"] != d["entity_key"],
        )
        return dict(id=id, revision=n + 1)
    if action == "decisions":
        k = data.field_id
        require(k in d["values"], "Выберите поле схемы", "field_id")
        evidence(db, d, k)
        missing = d["values"][k] is None
        if data.decision != "unsupported":
            require(
                not missing or k not in spec["required"],
                "Заполните обязательное поле",
                k,
            )
            require(
                data.decision == ("missing_verified" if missing else "supported"),
                "Выберите соответствующее решение",
                k,
            )
            require(
                not missing or not any(c["field_id"] == k for c in d["candidates"]),
                "Сначала разрешите конфликт кандидатов",
                k,
            )
        r = db.insert(
            "review_decision",
            draft_id=id,
            revision=n,
            field_id=k,
            basis_hash=basis(d, k),
            decision=data.decision,
            actor_id=u,
        )
        decisions[k] = r
        db.query("update draft set decisions=:r where id=:i", i=id, r=encode(decisions))
        db.audit(
            u, "draft.decisions", id, field=k, decision=data.decision, review_id=r["id"]
        )
        return dict(id=r["id"])
    for k, v in d["values"].items():
        evidence(db, d, k)
        r = decisions.get(k)
        require(
            r
            and r["basis_hash"] == basis(d, k)
            and r["decision"] == ("missing_verified" if v is None else "supported"),
            "Сверьте текущее основание каждого поля",
            k,
        )
    key = d["entity_key"]
    args = dict(
        p=p, m=key["period"] + "-01", w=key["work_item_id"], a=key["performer_id"]
    )
    db.query(
        "insert into record(project_id,period,work_item_id,performer_id) values(:p,:m,:w,:a) on conflict do nothing",
        **args,
    )
    rid = db.one(
        "select id from record where project_id=:p and period=:m and work_item_id=:w and performer_id=:a for update",
        **args,
    )["id"]
    no = db.one(
        "select coalesce(max(version_no),0)+1 n from record_version where record_id=:r",
        r=rid,
    )["n"]
    vid = uid()
    db.insert(
        "record_version",
        id=vid,
        record_id=rid,
        version_no=no,
        schema_version_id=d["schema_version_id"],
        document_version_id=d["document_version_id"],
        values=d["values"],
        accepted_by=u,
        draft_id=id,
        draft_revision=n,
    )
    for f in spec["fields"]:
        k = f["field_id"]
        src = d["sources"][k]
        db.insert(
            "accepted_evidence",
            record_version_id=vid,
            schema_version_id=d["schema_version_id"],
            field_id=k,
            field_version=f["field_version"],
            review_id=decisions[k]["id"],
            evidence_status="supported" if src else "missing",
            **(src or {}),
        )
    db.query("update draft set review_status='confirmed' where id=:i", i=id)
    db.audit(u, "record.confirm", vid, draft_id=id, revision=n)
    return dict(record_version_id=vid, record_id=rid, version_no=no)
