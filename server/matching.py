"""Names are proposals. Match against the frozen, active project directory only."""

from .repository import Row, Repository
from difflib import SequenceMatcher
from typing import Literal
import re
from pydantic import Field
from .domain import DTO, Code, EntityKey
from .repository import require, encode
from .review import allowed

KINDS = {"work": "work_item_id", "person": "performer_id"}


class Alias(DTO):
    kind: Literal["work", "person"]
    spelling: str = Field(min_length=2, max_length=150)
    target: Code


class Resolution(DTO):
    positions: list[int] = Field(min_length=1, max_length=100)
    entity_key: EntityKey


def norm(s: str) -> str:
    return " ".join(re.findall(r"[a-zа-я0-9]+", s.lower().replace("ё", "е")))


def directory(db: Repository, p: str) -> list[Row]:
    rows = db.query(
        """select 'work' kind,id,name from work_item where active and project_id=:p
        union all select 'person',t.id,t.display_name from performer t join project_performer x on t.id=x.performer_id
        where t.active and x.active and x.project_id=:p order by 1,2""",
        p=p,
    )
    index = {(r["kind"], r["id"]): r for r in rows}
    for r in db.query(
        """select distinct on(kind,normalized) kind,target,spelling from ai_alias
       where project_id=:p order by kind,normalized,created_at desc""",
        p=p,
    ):
        target = index.get((r["kind"], r["target"]))
        if target:
            target.setdefault("aliases", []).append(r["spelling"])
    return rows


def save_alias(db: Repository, p: str, u: str, a: Alias) -> Row:
    key = norm(a.spelling)
    require(
        key
        and any(t["id"] == a.target and t["kind"] == a.kind for t in directory(db, p)),
        "Выберите действующий объект проекта",
    )
    row = db.insert(
        "ai_alias", project_id=p, author=u, normalized=key, **a.model_dump()
    )
    db.audit(u, "ai.alias", row["id"], scope=p)
    return row


def score(a: str, b: str) -> float:
    if not a or not b:
        return 0
    if a == b:
        return 1
    if min(len(a), len(b)) >= 5 and (
        " " + a + " " in " " + b + " " or " " + b + " " in " " + a + " "
    ):
        return 0.9
    return SequenceMatcher(None, a, b).ratio()


def shortlist(rows: list[Row], text: str) -> dict[str, list[Row]]:
    text = norm(text)
    tokens = set(text.split())
    result = {}
    for kind in KINDS:
        rank: list[tuple[int, Row]] = []
        for row in rows:
            if row["kind"] != kind:
                continue

            def weight(v: str) -> int:
                s = norm(v)
                if " " + s + " " in " " + text + " ":
                    return 100 + min(50, len(s))
                return len(set(s.split()) & tokens)

            aliases = sorted(
                (v for v in row.get("aliases", []) if weight(v)),
                key=weight,
                reverse=True,
            )[:3]
            n = max(map(weight, [row["name"], row["id"], *aliases]))
            if n:
                rank.append((n, dict(id=row["id"], name=row["name"], aliases=aliases)))
        rank.sort(key=lambda t: -t[0])
        chosen = [v for _, v in rank[:12]]
        for obj in chosen:
            obj["close"] = any(
                other["kind"] == kind
                and other["id"] != obj["id"]
                and score(norm(other["name"]), norm(obj["name"])) >= 0.84
                for other in rows
            )
        result[kind] = chosen
    return result


def match(rows: list[Row], spelling: str | None, text: str) -> Row:
    mentioned = spelling and re.search(
        r"(?<![\w-])" + re.escape(spelling) + r"(?![\w-])", text
    )
    key = norm(spelling) if spelling and mentioned else ""
    if not spelling or not key:
        return dict(mention=None, target=None, options=[], state="missing")
    code = [r for r in rows if r["id"].lower() == spelling.lower()]
    exact = [
        r
        for r in rows
        if norm(r["name"]) == key or any(norm(a) == key for a in r["aliases"])
    ]
    options = code or [
        r for r in rows if r in exact or score(norm(r["name"]), key) >= 0.84
    ]
    target = (
        code[0]
        if code
        else exact[0]
        if len(exact) == len(options) == 1 and not exact[0].get("close")
        else None
    )
    return dict(
        mention=spelling,
        target=target and target["id"],
        options=[dict(id=r["id"], name=r["name"]) for r in options],
        state="matched" if target else "ambiguous" if options else "unknown",
    )


def bind(c: Row, unit: Row, mentions: Row) -> Row:
    fragments = unit.get("fragments") or [
        dict(id=unit["fragment_id"], text=unit["text"])
    ]
    c["matching"] = {}
    for kind, k in KINDS.items():
        rows = unit["directory"][kind]
        val = mentions.get(kind)
        quote = c["evidence"]["quote"]
        if not val:
            values = [
                a
                for r in rows
                for a in (r["id"], r["name"], *r["aliases"])
                if re.search(r"(?<!\w)" + re.escape(a) + r"(?!\w)", quote, re.I)
            ]
            if len(values) == 1:
                val = next(
                    m.group()
                    for m in [re.search(re.escape(values[0]), quote, re.I)]
                    if m
                )
        hits = [f for f in fragments if val and val in f["text"]]
        source = next(
            (f for f in hits if f["id"] == c["evidence"]["fragment_id"]),
            hits[0] if hits else None,
        )
        m = match(rows, val, source["text"] if source else "")
        if source and val:
            ix = source["text"].find(val)
            m.update(
                fragment_id=source["id"],
                context=source["text"][max(ix - 60, 0) : ix + len(val) + 60],
            )
        c["matching"][kind] = m
        c["entity_key"][k] = m["target"]
    return c


def resolve(db: Repository, p: str, u: str, i: str, a: Resolution) -> Row:
    from .extraction import assemble

    j = db.one(
        """select j.*,s.definition from job j join schema_version s on s.id=j.schema_version_id
      where j.id=:i and j.project_id=:p and s.project_id=:p and j.kind='extraction' and j.status='succeeded' for update of j""",
        p=p,
        i=i,
    )
    key = a.entity_key.model_dump()
    require(
        allowed(db, p, key),
        "Выберите действующую работу и исполнителя текущего проекта",
    )
    raw = j["result"]["unresolved"]
    require(
        len(set(a.positions)) == len(a.positions)
        and all(0 <= n < len(raw) for n in a.positions),
        "Уточните выбор",
    )
    require(
        not db.query(
            "select from draft where job_id=:i and entity_key=cast(:k as jsonb)",
            i=i,
            k=encode(key),
        ),
        "Такой черновик уже существует. Откройте его и внесите уточнение вручную.",
        status=409,
    )
    candidates = [
        dict(raw[n], original_key=raw[n]["entity_key"], entity_key=key)
        for n in a.positions
    ]
    require(
        not db.query(
            "select from ai_resolution where job_id=:i and position=any(:positions)",
            i=i,
            positions=a.positions,
        ),
        "Часть упоминаний уже разобрана. Обновите карточку задания.",
        status=409,
    )
    draft = assemble(db, j, candidates, j["definition"])["draft_ids"][0]
    for n in a.positions:
        db.insert("ai_resolution", job_id=i, author=u, position=n, draft_id=draft)
    db.audit(u, "ai.resolve", draft, scope=p, job_id=i, positions=a.positions)
    return dict(id=draft)
