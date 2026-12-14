"""Approved, project-scoped few-shot context. Never train or mutate source data."""

from .repository import Row, Repository
from .repository import digest, require, encode
from .domain import DTO, Code, Note, basis
from . import review


class Approval(DTO):
    field_id: Code
    reason: Note


def signature(f: Row) -> str:
    return digest(
        [
            f[k]
            for k in (
                "field_id",
                "field_version",
                "datatype",
                "unit",
                "precision",
                "minimum",
                "description",
                "required",
            )
        ]
    )


def approve(db: Repository, p: str, u: str, i: str, n: int, a: Approval) -> Row:
    d = review.load(db, p, i, True)
    review.revision(d, n)
    k = a.field_id
    decision = d["decisions"].get(k, {})
    require(
        d["review_status"] != "rejected"
        and decision.get("decision") == "supported"
        and decision["basis_hash"] == basis(d, k),
        "Сначала сохраните и подтвердите значение и его основание",
    )
    f = next(f for f in d["definition"]["fields"] if f["field_id"] == k)
    doc = db.one(
        "select checksum from document_version where id=:i", i=d["document_version_id"]
    )
    src = d["sources"][k]
    review.evidence(db, d, k)
    sample = dict(
        field=f,
        quote=src["quote"],
        value=d["values"][k],
        reason=a.reason,
        fragment_id=src["fragment_id"],
    )
    require(
        len(encode(sample)) <= 3600,
        "Пример слишком длинный. Выберите более короткое основание.",
    )
    row = db.insert(
        "ai_example",
        project_id=p,
        author=u,
        draft_id=i,
        revision=n,
        field_id=k,
        signature=signature(f),
        checksum=doc["checksum"],
        sample=sample,
    )
    db.audit(u, "ai.example", row["id"], scope=p, revision=n)
    return dict(id=row["id"])


def choose(db: Repository, p: str, fields: list[Row], checksum: str) -> list[Row]:
    keys = [signature(f) for f in fields]
    return db.query(
        """select id,sample from ai_example where project_id=:p and checksum<>:c
        and signature=any(:keys) order by created_at desc,id limit 2""",
        p=p,
        c=checksum,
        keys=keys,
    )
