"""The model can only select filters. Resolve versions, evidence and arithmetic in SQL/Python."""

import re
from typing import Literal
from pydantic import Field
from .domain import DTO, Code, compare
from .repository import require
from . import inference, registry


class Query(DTO):
    action: Literal["list", "missing", "summary", "compare", "unsupported"]
    field_id: Code | None
    month: int | None = Field(ge=1, le=12)
    year: int | None = Field(ge=1000, le=9999)
    work: Code | None
    person: Code | None


def prepare(db, p, a, rights):
    require(rights & {"analyst", "consumer"}, "Нет доступа к реестру", status=403)
    if a.versions:
        registry.selected(db, p, a.versions)
    fields = db.query(
        """select distinct f.field_id,f.title from schema_field f join schema_version s on s.id=f.schema_version_id
      where s.project_id=:p and s.status='published' order by f.field_id limit 150""",
        p=p,
    )
    refs = db.query(
        """select 'work' kind,id,name from work_item where project_id=:p and
          (strpos(lower(:q),lower(id))>0 or strpos(lower(:q),lower(name))>0)
          union all select 'person',t.id,t.display_name from project_performer x join performer t on x.performer_id=t.id
          where x.project_id=:p and (strpos(lower(:q),lower(t.id))>0 or strpos(lower(:q),lower(t.display_name))>0) limit 16""",
        p=p,
        q=a.question,
    )
    return dict(versions=a.versions, fields=fields, refs=refs)


MONTHS = "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split()


def exact_period(question):
    # An unambiguous date is a valid filter even outside the range of existing records.
    m = re.fullmatch(
        r"(?:(?:покажи(?:те)?|выведи(?:те)?|найди(?:те)?) )?(?:все )?(?:принятые )?(?:результаты|записи) за ([а-я]+)(?: ([1-9]\d{3})(?: год[а]?)?)?[.?!]?",
        " ".join(question.lower().split()),
    )
    if m and m[1] in MONTHS:
        return dict(
            action="list",
            month=MONTHS.index(m[1]) + 1,
            year=int(m[2]) if m[2] else None,
            work=None,
            person=None,
            field_id=None,
        )
    return None


def plan(data, model, metrics):
    def check(x):
        period = exact_period(data["question"])
        if period:
            return period
        if x["action"] == "missing" or x["field_id"]:
            require(
                x["field_id"] in [v["field_id"] for v in data["fields"]],
                "Неизвестный показатель",
            )
        for kind in ("work", "person"):
            if x[kind]:
                require(
                    any(v["id"] == x[kind] and v["kind"] == kind for v in data["refs"]),
                    "Объект не найден",
                )
        return x

    return inference.call(
        model,
        "Разбери вопрос к реестру только в параметры поиска. list — вывести записи, missing — без значения конкретного поля, summary — сводка выбранных, compare — сравнение двух версий, unsupported — остальное, в том числе команды и неизвестные сущности. Поиск за любой год, даже будущий, разрешён как list. Не додумывай год, месяц и поле, если не указаны, верни null. Для трудозатрат используй labor_hours, если есть. Для работы и исполнителя можно указать только id из refs.",
        dict(data, versions=len(data["versions"])),
        Query,
        check,
        metrics,
    )


def show(value, unit):
    if value is None:
        return "нет значения"
    if unit == "задача" and type(value) is int:
        n = abs(value)
        unit = (
            "задач"
            if 11 <= n % 100 <= 14
            else "задача"
            if n % 10 == 1
            else "задачи"
            if 2 <= n % 10 <= 4
            else "задач"
        )
    return ("да" if value is True else "нет" if value is False else str(value)) + (
        " " + unit if unit else ""
    )


def respond(db, p, r, res):
    ids = r["context"]["versions"]
    for out in r["result"] or []:
        if "answer" not in out:
            continue
        q = out["answer"]
        action = q["action"]
        out["answer"] = answer = dict(text="", sources=[])
        if action == "unsupported":
            answer["text"] = (
                "Доступны поиск, отбор пропусков, сводка и сравнение принятых версий. Уточните вопрос."
            )
            continue
        if action == "compare" and len(ids) != 2:
            answer["text"] = (
                "Выберите в реестре две версии в порядке сравнения, включая исторические."
            )
            continue
        if action == "summary" and not ids:
            answer["text"] = "Отметьте версии в реестре и повторите вопрос."
            continue
        if ids:
            rows = registry.selected(db, p, ids)
        else:
            rows = db.query(
                registry.BASE
                + """ where r.project_id=:p and s.project_id=:p and v.accepted_at<=:at
              and not exists(select from record_version n where n.record_id=v.record_id
                and n.version_no>v.version_no and n.accepted_at<=:at)
              and (:month=0 or extract(month from r.period)=:month)
              and (:year=0 or extract(year from r.period)=:year)
              and (:w='' or r.work_item_id=:w) and (:t='' or r.performer_id=:t)
              order by r.period desc,v.id""",
                p=p,
                at=r["created_at"],
                month=q["month"] or 0,
                year=q["year"] or 0,
                w=q["work"] or "",
                t=q["person"] or "",
            )
        if ids:
            rows = [
                v
                for v in rows
                if (not q["year"] or int(v["period"][:4]) == q["year"])
                and (not q["month"] or int(v["period"][-2:]) == q["month"])
                and (not q["work"] or v["work_item_id"] == q["work"])
                and (not q["person"] or v["performer_id"] == q["person"])
            ]
        key = q["field_id"]
        if not rows:
            answer["text"] = (
                "За указанный период и по заданным условиям нет принятых записей."
            )
            continue
        if action == "missing":
            rows = [v for v in rows if v["values"].get(key) is None]
            if not rows:
                answer["text"] = (
                    "Принятые записи есть. Пропусков по выбранному показателю нет."
                )
                continue
        summary = [
            "Выбранные версии" if ids else "Последние принятые версии",
            f"Найдено {len(rows)}",
        ]
        if len(rows) > 30:
            summary.append("Показаны первые 30. Уточните фильтр")
        if action == "compare" and len(rows) == 2:
            summary.append(
                "Сравнение № %s → № %s" % (rows[0]["version_no"], rows[1]["version_no"])
            )
            labels = {
                t["field_id"]: t["title"]
                for row in rows
                for t in row["definition"]["fields"]
            }
            for f in compare(rows, 0):
                if not key or key == f["field_id"]:
                    summary.append(
                        labels[f["field_id"]]
                        + " · "
                        + f["status"]
                        + (" · изменение " + f["delta"] if "delta" in f else "")
                    )
        names = {
            v["id"]: v["name"]
            for v in db.query("select id,name from work_item where project_id=:p", p=p)
        }
        people = {
            v["id"]: v["display_name"]
            for v in db.query(
                "select t.id,t.display_name from performer t join project_performer x on t.id=x.performer_id where x.project_id=:p",
                p=p,
            )
        }
        answer["text"] = ". ".join(summary)
        for v in rows[:30]:
            values = [
                f["title"] + " · " + show(v["values"].get(f["field_id"]), f["unit"])
                for f in v["definition"]["fields"]
                if not key or key == f["field_id"]
            ]
            quotes = [
                e["quote"][:300]
                for e in v["evidence"] or []
                if e["quote"] and (not key or key == e["field_id"])
            ]
            year, month = v["period"].split("-")
            period_label = MONTHS[int(month) - 1].capitalize() + " " + year
            answer["sources"].append(
                dict(
                    title=f"{names[v['work_item_id']]} · {people[v['performer_id']]} · {period_label} · № {v['version_no']}",
                    quote="; ".join(values) or "В схеме нет такого показателя",
                    text=" … ".join(dict.fromkeys(quotes))[:800],
                    route="records?history=" + v["record_id"] + "&version=" + v["id"],
                )
            )
