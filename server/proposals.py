"""Build bounded contexts with server-checked IDs. Model proposals never perform writes."""

import re
from pydantic import Field
from .domain import DTO, Indicator, Schema, definition, validate, Value, Note
from . import review, inference, examples
from .repository import require


class Suggested(Indicator):
    unit: str | None
    precision: int | None
    minimum: float | None


class Design(DTO):
    fields: list[Suggested] = Field(max_length=50)
    questions: list[Note] = Field(max_length=4)


class Advice(DTO):
    value: Value
    source: int | None
    quote: str | None
    explanation: Note


class Reading(DTO):
    text: Note
    sources: list[int] = Field(max_length=5)
    quotes: list[Note] = Field(max_length=5)


def original(db, p, i):
    return db.one(
        """select v.id,d.title,v.version_no,v.checksum,v.metadata->>'reported_period' period
                 from document_version v join document d on d.id=v.document_id
                 where v.id=:i and d.project_id=:p""",
        i=i,
        p=p,
    )


def fragments(db, v, question, anchor=None, expanded=True):
    rows = db.query(
        "select id,ordinal,text from fragment where document_version_id=:v order by ordinal",
        v=v,
    )
    words = set(re.findall(r"[а-яa-z0-9]{3,}", question.lower()))

    def score(f):
        return len(set(re.findall(r"[а-яa-z0-9]{3,}", f["text"].lower())) & words)

    order = sorted(rows, key=score, reverse=True)
    if anchor:
        point = next((x for x in rows if x["id"] == anchor), None)
        require(point, "Выберите фрагмент этой версии")
        near = [f for f in rows if abs(f["ordinal"] - point["ordinal"]) == 1]
        order = [point] + (near + order if expanded else [])
    result = {}
    budget = 14000
    for f in order:
        if f["id"] in result:
            continue
        if budget < 100 or len(result) >= 10:
            break
        text = f["text"][: min(6000, budget)]
        result[f["id"]] = dict(
            id=f["id"], source=len(result) + 1, ordinal=f["ordinal"], text=text
        )
        budget -= len(text)
    require(result, "Нет читаемых фрагментов")
    return list(result.values())


def context(db, p, u, a, rights):
    op = a.operation
    if op == "schema":
        require("analyst" in rights, "Нужна роль аналитика", status=403)
        s = db.one(
            "select id,revision,definition from schema_version where project_id=:p and status='draft' order by version_no desc limit 1",
            p=p,
        )
        data = dict(
            schema_id=s["id"], revision=s["revision"], current=s["definition"]["fields"]
        )
        if a.document_id:
            require(
                rights & {"operator", "expert"}, "Нет доступа к оригиналу", status=403
            )
            data.update(
                document=original(db, p, a.document_id),
                fragments=fragments(db, a.document_id, a.question),
            )
        # Include the last published semantics even for fields removed from the draft.
        data["published"] = [
            r["field"]
            for r in db.query(
                """
          select distinct on (f->>'field_id') f as field from schema_version s
          cross join lateral jsonb_array_elements(s.definition->'fields') f
          where project_id=:p and status='published' order by f->>'field_id',version_no desc""",
                p=p,
            )
        ]
        return data
    if op == "report":
        require(
            rights & {"operator", "expert"} and a.document_id,
            "Нет доступа к оригиналу",
            status=403,
        )
        data = dict(document=original(db, p, a.document_id))
        anchor = None
        if a.draft_id:
            require("expert" in rights, "Нужна роль эксперта", status=403)
            d = review.load(db, p, a.draft_id)
            require(d["document_version_id"] == a.document_id, "Проверьте версию")
            data["entity_key"] = d["entity_key"]
            if a.field_id:
                data["field"] = field(d, a.field_id)
                anchor = (d["sources"].get(a.field_id) or {}).get("fragment_id")
        data["fragments"] = fragments(db, a.document_id, a.question, anchor)
        return data
    if op == "data":
        from .questions import prepare

        return prepare(db, p, a, rights)
    require("expert" in rights, "Нужна роль эксперта", status=403)
    require(a.draft_id and a.field_id, "Выберите черновик и показатель")
    d = review.load(db, p, a.draft_id)
    review.revision(d, a.revision)
    require(
        d["review_status"] == "awaiting_review", "Проверка уже завершена", status=409
    )
    f = field(d, a.field_id)
    doc = original(db, p, d["document_version_id"])
    anchor = a.fragment_id or (d["sources"].get(a.field_id) or {}).get("fragment_id")
    data = dict(
        document=doc,
        field=f,
        draft_id=d["id"],
        schema_id=d["schema_version_id"],
        revision=d["revision"],
        entity_key=d["entity_key"],
        current_value=d["values"][a.field_id],
        examples=examples.choose(db, p, [f], doc["checksum"]) if a.examples else [],
        fragments=fragments(
            db,
            doc["id"],
            a.question + " " + f["title"],
            anchor,
            a.extended or op == "compare",
        ),
    )
    return data


def field(d, k):
    f = next((f for f in d["definition"]["fields"] if f["field_id"] == k), None)
    require(f, "Показателя нет в выбранной версии схемы")
    return f


def check_design(data, proposal):
    if proposal["questions"]:
        return dict(questions=proposal["questions"], fields=[])
    prior = {f["field_id"]: f for f in data["current"]}
    for f in proposal["fields"]:
        require(
            not re.search(
                r"\b(план\w*|прогноз\w*|ожидаем\w*|целев\w*)\b", f["title"], re.I
            ),
            "Только факты",
        )
        text = re.sub(
            r"\b(?:план\w*|прогноз\w*)[^.!?;]{0,60}?(?:не (?:учит\w*|включ\w*|брать)|исключ\w*)",
            "",
            f["description"].lower(),
        )
        text = re.sub(
            r"\b(?:без|кроме|исключ\w*|не (?:учит\w*|включ\w*|счит\w*|извлек\w*|брать))[^.!?;]*",
            "",
            text,
        )
        if re.search(
            r"\b(?:план\w*|прогноз\w*|ожидаем\w*|целев\w*|запланир\w*)\b", text
        ):
            return dict(
                questions=[
                    "Извлечение поддерживает только факты. Укажите выполненную работу и отчётный период, исключите плановые показатели."
                ],
                fields=[],
            )
        for old in [
            prior.get(f["field_id"]),
            next(
                (
                    t
                    for t in data.get("published", [])
                    if t["field_id"] == f["field_id"]
                ),
                None,
            ),
        ]:
            if not old:
                continue
            changed = any(
                old[k] != f[k]
                for k in ("description", "minimum", "precision", "datatype", "unit")
            )
            f["field_version"] = max(
                old["field_version"] + int(changed), f["field_version"]
            )
    definition(Schema(fields=proposal["fields"]), True)
    return proposal


def cite(data, source, quote):
    require(
        type(source) is int
        and 1 <= source <= len(data["fragments"])
        and quote
        and quote.strip()
        and quote in data["fragments"][source - 1]["text"],
        "Цитата не найдена",
        code="citation",
    )
    f = data["fragments"][source - 1]
    return dict(fragment_id=f["id"], quote=quote, ordinal=f["ordinal"])


def check_field(data, reply):
    f = data["field"]
    if reply["value"] is not None:
        validate(
            definition(Schema(fields=[f]), True), {f["field_id"]: reply["value"]}, True
        )
        require(
            reply["source"] and reply["quote"], "Не указано основание", code="citation"
        )
    if reply.get("quote") or reply.get("source"):
        reply["basis"] = cite(data, reply["source"], reply["quote"])
    return reply


def propose(op, data, model, metrics):
    if op == "schema":
        return inference.call(
            model,
            "Помоги аналитику спроектировать поля только фактов. Если спрашивают планы или прогнозы, объясни ограничение в questions, fields пустой. При неоднозначности периода (за месяц или накопительно) либо единицы времени (сумма человеко-часов или длительность) сначала задай точные вопросы. Иначе questions пустой. Предлагай только запрошенные поля, переиспользуй коды из current. field_id латиницей snake_case, field_version от 1, title на русском, description задаёт смысл, отчётный период и исключает планы. У чисел обязательны unit и precision (для целого 0). Для нечисловых unit,minimum,precision равны null. Число полей 1–50.",
            {k: v for k, v in data.items() if k != "published"},
            Design,
            lambda x: check_design(data, x),
            metrics,
        )
    if op == "report":

        def check(x):
            require(len(x["sources"]) == len(x["quotes"]), "Источники")
            if not x["sources"]:
                return dict(
                    text="В переданном контексте нет подтверждения. Уточните вопрос или показатель.",
                    sources=[],
                )
            return dict(
                text=x["text"],
                sources=[
                    dict(
                        title="Фрагмент " + str(cite(data, n, q)["ordinal"] + 1),
                        quote=q,
                    )
                    for n, q in zip(x["sources"], x["quotes"])
                ],
            )

        return inference.call(
            model,
            "Ответь по fragments только с дословными цитатами quotes и параллельным списком номеров source от 1 в sources. Различай план и факт. Если сведений нет, оба списка пусты.",
            data,
            Reading,
            check,
            metrics,
        )
    if op == "data":
        from .questions import plan

        return plan(data, model, metrics)
    return inference.call(
        model,
        "Ты помогаешь эксперту сверить ОДИН фактический показатель field для entity_key за указанный месяц. Не путай планы и факт. Используй только fragments. Верни value строго по datatype, source от 1, quote — непрерывная дословная цитата с фактом, explanation — краткое обоснование. Если факта нет или он неоднозначен, верни value=null и пояснение. Примеры не являются источниками.",
        data,
        Advice,
        lambda x: check_field(data, x),
        metrics,
    )


def project(db, p, r, res):
    c = r["context"]
    op = r["operation"]
    if op == "data":
        from .questions import respond

        return respond(db, p, r, res)
    if op in ("field", "compare"):
        d = review.load(db, p, c["draft_id"])
        res["stale"] = (
            d["revision"] != c["revision"]
            or d["review_status"] != "awaiting_review"
            or d["schema_version_id"] != c["schema_id"]
            or d["document_version_id"] != c["document"]["id"]
        )
        res["origin"] = dict(
            draft_id=d["id"],
            revision=c["revision"],
            schema_id=c["schema_id"],
            document_id=c["document"]["id"],
            field_id=c["field"]["field_id"],
            entity_key=c["entity_key"],
            fragments=[x["id"] for x in c["fragments"]],
            examples=[x["id"] for x in c.get("examples", [])],
        )
    if op == "schema":
        res["stale"] = not db.query(
            "select id from schema_version where id=:i and revision=:n and status='draft' and project_id=:p",
            i=c["schema_id"],
            n=c["revision"],
            p=p,
        )
