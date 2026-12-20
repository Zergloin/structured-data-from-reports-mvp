"""Private, project-scoped inference. API prepares allowed context and worker calls LiteLLM."""

from typing import Literal
from pydantic import Field
from .domain import DTO, Id, Code, Note
from .repository import Problem, require, unit, encode
from . import auth, projects, guide, inference, extraction, jobs

VERSION = 2


class Settings(DTO):
    model: str = Field(min_length=1, max_length=160)


class Ask(DTO):
    operation: Literal["help", "report", "schema", "field", "compare", "data"]
    question: Note
    page: str = Field(default="overview", max_length=30)
    job_id: Id | None = None
    document_id: Id | None = None
    draft_id: Id | None = None
    revision: int | None = None
    field_id: Code | None = None
    fragment_id: Id | None = None
    models: list[str] = Field(default_factory=list, max_length=2)
    versions: list[Id] = Field(default_factory=list, max_length=30)
    extended: bool = False
    examples: bool = True


class Help(DTO):
    steps: list[Note] = Field(min_length=1, max_length=5)
    sources: list[int] = Field(max_length=3)


def setting(db, p):
    choices = extraction.models()
    row = db.query("select model from ai_setting where project_id=:p", p=p)
    configured = row[0]["model"] if row else None
    return dict(
        models=choices,
        model=configured or (choices[0] if choices else None),
        configured=configured,
    )


def configure(db, p, u, data):
    require(
        data.model in extraction.models(), "Выберите разрешённый алиас LiteLLM", "model"
    )
    previous = setting(db, p)["model"]
    db.query(
        """insert into ai_setting(project_id,model,author) values(:p,:m,:u)
        on conflict(project_id) do update set model=:m,author=:u,changed_at=now()""",
        p=p,
        m=data.model,
        u=u,
    )
    db.audit(u, "ai.model", p, scope=p, previous_model=previous, model=data.model)
    return setting(db, p)


def prepare(db, p, u, a, rights):
    sections = auth.sections(sorted(rights))
    if a.operation == "help":
        page = a.page if a.page in sections else "overview"
        sources = guide.search(a.question, page)
        data = dict(
            page=page, roles=sorted(rights), sections=sections, articles=sources
        )
        if a.job_id and rights & {"admin", "expert", "operator"}:
            j = db.one(
                """select kind,status,tries,result->>'code' error from job where id=:i and project_id=:p
              and (:admin or kind in ('import','extraction'))""",
                p=p,
                i=a.job_id,
                admin="admin" in rights,
            )
            j["can_retry"] = "admin" in rights and jobs.can_retry(j)
            j.pop("tries")
            j["hint"] = inference.ERRORS.get(j["error"])
            data["job"] = j
            if not any(r["route"] == "admin" for r in sources):
                sources.insert(0, guide.search("задание", "admin")[0])
        return data
    from .proposals import context

    return context(db, p, u, a, rights)


def answer(op, data, model, metrics):
    if op == "help":

        def check(parsed):
            if (
                not parsed["sources"]
                and "admin" not in data.get("roles", [])
                and "учетн" in data.get("question", "").lower().replace("ё", "е")
                and "созда" in data["question"].lower()
            ):
                for index, article in enumerate(data["articles"], 1):
                    if article["route"] == "admin?tab=roles":
                        return dict(
                            steps=[
                                "Создание учётных записей доступно системному администратору проекта. Обратитесь к нему за назначением роли."
                            ],
                            sources=[index],
                            notice="Пояснение по правам из справки. Модель не указала источник.",
                        )
            if not data["articles"]:
                parsed["sources"] = []
            require(
                all(1 <= n <= len(data["articles"]) for n in parsed["sources"]),
                "Источники",
            )
            if not parsed["sources"]:
                return dict(
                    steps=[
                        "В справке нет подтверждения такой возможности. Уточните экран и название действия."
                    ],
                    sources=[],
                )
            return parsed

        return inference.call(
            model,
            "Объясни работу приложения только по articles и контексту. Учитывай доступные sections и roles, не обещай действий. steps — короткие шаги, sources — номера материалов начиная с 1. Если вопрос вне справки, верни sources=[] и сообщи об ограничении. Не пиши ссылки. Если операция недоступна, назови требуемую роль и статью. Если есть job, учитывай его статус и hint. Разрешай повтор только при can_retry=true. Не упоминай технические имена экранов и ролей, используй русские названия.",
            data,
            Help,
            check,
            metrics,
        )
    from .proposals import propose

    return propose(op, data, model, metrics)


def create(db, p, u, a):
    rights = projects.roles(db, p, u)
    data = prepare(db, p, u, a, rights)
    data["question"] = a.question
    op = a.operation
    choices = extraction.models()
    models = (
        [setting(db, p)["model"]]
        if op in ("help", "report", "data")
        else a.models or choices[:1]
    )
    require(
        len(models) == (2 if op == "compare" else 1)
        and len(set(models)) == len(models)
        and all(m in choices for m in models),
        "Нет доступной модели. Проверьте перечень LiteLLM в подключениях.",
        "models",
    )
    db.one("select id from app_user where id=:u for update", u=u)
    count = db.one(
        """select count(*) n from ai_request where owner_id=:u and finished_at is null
        and created_at>now()-interval '5 minutes'""",
        u=u,
    )["n"]
    require(count < 3, "Дождитесь завершения предыдущих обращений", status=429)
    row = db.insert(
        "ai_request",
        owner_id=u,
        project_id=p,
        operation=op,
        roles=sorted(rights),
        models=models,
        context=data,
        instruction=VERSION,
    )
    db.audit(u, "ai.request", row["id"], scope=p, operation=op, models=models)
    return dict(id=row["id"])


def dispatch_requests(db, app):
    db.query("""update ai_request set status='failed',finished_at=now()
      where finished_at is null and created_at<now()-interval '5 minutes'""")
    for row in db.query("""select id from ai_request where dispatched_at is null and status='queued'
            order by created_at limit 4 for update skip locked"""):
        app.send_task("assist", args=[row["id"]], queue="extraction", retry=False)
        db.query("update ai_request set dispatched_at=now() where id=:i", i=row["id"])


def run(i):
    with unit() as db:
        rows = db.query(
            """update ai_request set status='running',started_at=now()
              where id=:i and status='queued' returning *""",
            i=i,
        )
        if not rows:
            return
        r = rows[0]
    outputs = []
    for model in r["models"]:
        metrics = {}
        out = dict(model=model, metrics=metrics)
        try:
            with unit() as db:
                require(
                    sorted(projects.roles(db, r["project_id"], r["owner_id"]))
                    == r["roles"],
                    "Права",
                    code="access",
                )
            require(
                model in extraction.models(), "Модель отключена", code="unavailable"
            )
            out["answer"] = answer(r["operation"], r["context"], model, metrics)
        except Exception as exc:
            code = exc.body["code"] if isinstance(exc, Problem) else "internal"
            out.update(
                error=code,
                message=inference.ERRORS.get(code, inference.ERRORS["internal"]),
            )
        outputs.append(out)
    with unit() as db:
        status = "succeeded" if any("answer" in x for x in outputs) else "failed"
        if db.query(
            """update ai_request set finished_at=now(),result=:v,status=:s
            where id=:i and status='running' returning id""",
            v=encode(outputs),
            s=status,
            i=i,
        ):
            db.audit(
                r["owner_id"],
                "ai.finish",
                i,
                "ok" if status == "succeeded" else "error",
                scope=r["project_id"],
                operation=r["operation"],
            )


def result(db, p, u, i):
    r = db.one(
        "select * from ai_request where id=:i and owner_id=:u and project_id=:p",
        i=i,
        u=u,
        p=p,
    )
    rights = projects.roles(db, p, u)
    require(
        sorted(rights) == r["roles"], "Права изменились. Повторите запрос.", status=403
    )
    data = r["context"]
    res = {
        k: r[k]
        for k in (
            "id",
            "operation",
            "instruction",
            "models",
            "created_at",
            "status",
            "result",
        )
    }
    res["question"] = data["question"]
    if r["operation"] == "help":
        for x in r["result"] or []:
            if "answer" not in x:
                continue
            if "job" in data:
                x["answer"]["text"] = guide.job_status(data["job"])
            sources = []
            for n in x["answer"]["sources"]:
                article = data["articles"][n - 1].copy()
                if article["route"].split("?")[0] not in auth.sections(list(rights)):
                    article.pop("route")
                sources.append(article)
            x["answer"]["sources"] = sources
    else:
        from .proposals import project

        project(db, p, r, res)
    return res
