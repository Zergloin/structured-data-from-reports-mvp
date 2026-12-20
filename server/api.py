import os
import hmac
import inspect
import functools
import time
from typing import Literal, Annotated
from fastapi import FastAPI, Request, Response, Header, UploadFile, Form, Query
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from pydantic import AwareDatetime, Field
from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy.exc import SQLAlchemyError
from .repository import unit, require, Problem, digest, uid, encode
from .domain import (
    DTO,
    Schema,
    Edit,
    Decision,
    Reason,
    Selection,
    Comparison,
    Id,
    Code,
    Period,
    compare,
)
from . import documents as reports, history as provenance, queue as review_queue
from . import (
    audit,
    accounts,
    assistance,
    examples,
    matching,
    auth,
    extraction,
    review,
    registry,
    storage,
    jobs,
    job_details,
    projects,
)


class Error(DTO):
    code: str
    message: str
    field_errors: dict
    trace_id: str


app = FastAPI(
    title="Реестр отчётов",
    version="1.0",
    responses={i: {"model": Error} for i in [401, 403, 404, 409, 422, 500, 503]},
)


@app.exception_handler(Problem)
async def problem(r, e):
    return JSONResponse(e.body, status_code=e.status)


@app.exception_handler(RequestValidationError)
async def validation(r, e):
    err = Problem(
        422, "validation", "Проверьте обязательные поля, формат и диапазон значений"
    )
    err.body["field_errors"] = {
        ".".join(map(str, v["loc"])): "Заполните поле в указанном формате"
        for v in e.errors()
    }
    return await problem(r, err)


@app.exception_handler(HTTPException)
async def http(r, e):
    return await problem(
        r, Problem(e.status_code, "http", "Проверьте адрес и метод запроса")
    )


@app.exception_handler(SQLAlchemyError)
@app.exception_handler(BotoCoreError)
@app.exception_handler(ClientError)
async def unavailable(r, e):
    err = Problem(
        503, "dependency", "Не удалось сохранить или получить данные. Повторите позже"
    )
    print(
        err.body["trace_id"],
        type(e).__name__,
        getattr(getattr(e, "orig", None), "sqlstate", ""),
    )
    return await problem(r, err)


def origin(request):
    allowed = os.environ.get("ORIGIN", "https://localhost").removesuffix(":443")
    require(
        request.headers.get("origin") == allowed,
        "Запрос с другого сайта запрещён",
        status=403,
        code="origin",
    )


class Login(DTO):
    login: str
    password: str


class Password(DTO):
    password: str = Field(min_length=12, max_length=256)


@app.post("/auth/login")
def login(request: Request, response: Response, data: Login):
    origin(request)
    return auth.login(data.login, data.password, response)


@app.get("/auth/me")
def me(request: Request):
    with unit() as db:
        a = auth.session(db, request)
        if a["must_change_password"]:
            return dict(
                id=a["id"],
                login=a["login"],
                must_change_password=True,
                csrf=a["csrf"],
                projects=[],
            )
        return dict(
            **a,
            mode=os.getenv("MODEL_MODE", "real"),
            models=extraction.models(),
            summaries=projects.summaries(db, a["projects"]),
            analytics=os.getenv("ANALYTICS_MODE"),
        )


@app.get("/auth/access")
def access(request: Request):
    with unit() as db:
        a = auth.session(db, request, touch=False)
        return {"id": a["id"], "projects": a["projects"]}


@app.post("/auth/logout")
def logout(request: Request, response: Response):
    origin(request)
    with unit() as db:
        a = auth.session(db, request)
        db.query(
            "update auth_session set revoked_at=now() where id=:i", i=a["session_id"]
        )
        response.delete_cookie("iso")
        return {}


@app.post("/auth/password")
def password(request: Request, data: Password):
    origin(request)
    with unit() as db:
        a = auth.session(db, request, touch=False)
        current = db.one(
            "select password_hash from app_user where id=:i for update", i=a["id"]
        )
        auth.session(db, request, touch=False)
        require(
            not auth.matches(data.password, current["password_hash"]),
            "Выберите новый пароль, отличный от прежнего.",
            "password",
        )
        db.query(
            "update app_user set password_hash=:h,must_change_password=false where id=:i",
            i=a["id"],
            h=auth.password(data.password),
        )
        db.query("update auth_session set revoked_at=now() where user_id=:i", i=a["id"])
        db.audit(a["id"], "auth.password", a["id"])
        return {}


def endpoint(method, path, roles, status=200, match=False, create=False):
    """Every project route runs access checks and the command in the same Unit of Work."""

    def register(fn):
        @functools.wraps(fn)
        def handle(request, project, **args):
            if method != "GET":
                origin(request)
            with unit() as db:
                a = auth.session(db, request)
                u = a["id"]
                granted = next(
                    (x["roles"] for x in a["projects"] if x["id"] == project), []
                )
                require(
                    set(granted).intersection(roles.split()),
                    "Нет полномочий в этом проекте",
                    status=403,
                    code="forbidden",
                )
                if "project_id" in args:
                    require(
                        args["project_id"] == project, "Проверьте проект", status=403
                    )
                if "file" in args:
                    f = args.pop("file")
                    args.update(file=(f.filename, f.file.read(storage.MAX + 1)))
                key = args.pop("key", None)

                def execute():
                    return fn(db, project, u, **args)

                if not create:
                    return execute()
                payload = {
                    k: (
                        v.model_dump()
                        if isinstance(v, DTO)
                        else [v[0], digest(v[1])]
                        if k == "file"
                        else v
                    )
                    for k, v in args.items()
                }
                if path == "/jobs" and args["data"].examples:
                    # Preserve the digest of requests from clients predating examples.
                    payload["data"].pop("examples")
                return db.command(
                    u, project + ":" + request.url.path, key, payload, execute
                )

        P = inspect.Parameter
        params = [
            P("request", P.KEYWORD_ONLY, annotation=Request),
            P(
                "project",
                P.KEYWORD_ONLY,
                annotation=Code,
                default=Header(alias="X-Project"),
            ),
        ]
        for param in list(inspect.signature(fn).parameters.values())[3:]:
            if param.name == "n" and match:
                param = param.replace(
                    annotation=int, default=Header(alias="If-Match", ge=1)
                )
            params.append(param.replace(kind=P.KEYWORD_ONLY))
        if create:
            params.append(
                P(
                    "key",
                    P.KEYWORD_ONLY,
                    annotation=str,
                    default=Header(
                        alias="Idempotency-Key", min_length=1, max_length=128
                    ),
                )
            )
        handle.__signature__ = inspect.Signature(params)
        app.add_api_route(path, handle, methods=[method], status_code=status)
        return handle

    return register


@endpoint("GET", "/schemas", "analyst operator expert")
def schemas(db, p, u):
    return db.query(
        "select * from schema_version where project_id=:p order by version_no desc", p=p
    )


@endpoint("PATCH", "/schemas/{id}", "analyst", match=True)
def save_schema(db, p, u, id: Id, n, data: Schema):
    return review.schema_change(db, p, u, id, n, data)


@endpoint("POST", "/schemas/{id}/publish", auth.SECTIONS["schema"], 201, True, True)
def publish(db, p, u, id: Id, n):
    return review.schema_change(db, p, u, id, n)


@endpoint("GET", "/documents", "operator expert")
def documents(db, p, u):
    return reports.versions(db, p)


@endpoint("GET", "/documents/{id}/flow", "operator expert")
def document_flow(db, p, u, id: Id):
    return reports.flow(db, p, u, id)


@endpoint("POST", "/documents", auth.SECTIONS["documents"], 201, create=True)
def upload(
    db,
    p,
    u,
    file: UploadFile,
    period: Annotated[Period, Form()],
    document_id: Annotated[Id | None, Form()] = None,
):
    return storage.register(db, p, u, *file, period, document_id)


@endpoint("GET", "/documents/{id}/file", "operator expert")
def original(db, p, u, id: Id):
    row = db.one(
        "select v.* from document_version v join document d on d.id=v.document_id where d.project_id=:p and v.id=:i",
        p=p,
        i=id,
    )
    return Response(
        storage.read(row["object_key"]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{id}.{row["format"]}"'},
    )


@endpoint("GET", "/documents/{id}/fragments/{fid}", "expert")
def fragment(db, p, u, id: Id, fid: Id):
    return db.one(
        "select f.* from fragment f join document_version v on f.document_version_id=v.id join document d on d.id=v.document_id where f.id=:f and v.id=:v and d.project_id=:p",
        p=p,
        v=id,
        f=fid,
    )


class Start(DTO):
    document_version_id: Id
    schema_version_id: Id
    parent_job_id: Id | None = None
    examples: bool = True
    group_size: int = Field(default=0, ge=0, le=50)
    model: str | None = Field(default=None, min_length=1, max_length=160)


class Import(DTO):
    external_id: Code
    external_version: Annotated[str, Field(pattern="^[a-zA-Z0-9_-]{1,64}$")]
    period: Period


@endpoint("POST", "/jobs", "operator expert", 202, create=True)
def start(db, p, u, data: Start):
    if not data.parent_job_id:
        require(
            db.query(
                "select 1 from role_assignment where user_id=:u and role='operator' and scope_id=:p",
                u=u,
                p=p,
            ),
            "Выберите родительское задание",
            status=403,
        )
    return extraction.start(db, p, u, data)


@endpoint("POST", "/imports", "operator", 202, create=True)
def archive(db, p, u, data: Import):
    return jobs.enqueue(db, p, u, "import", data.model_dump())


# Import jobs obtain the version reference only when registration succeeds.
JOB_DOCUMENT = """coalesce(j.document_version_id,case when j.kind='import' and j.status='succeeded'
    then cast(j.result->>'document_version_id' as uuid) end)"""
JOB = f"""select (select d.title from document d join document_version v on d.id=v.document_id
 where v.id={JOB_DOCUMENT} and d.project_id=j.project_id) title,j.id,j.kind,j.tries,j.config->>'model' model,j.config->>'mode' mode,j.created_at,j.attempt_no,{JOB_DOCUMENT} document_version_id,j.schema_version_id,j.status,j.trace_id,j.result,j.parent_job_id,
 (select count(*) from checkpoint where job_id=j.id) done,jsonb_array_length(j.config->'plan') total,
 (select json_agg(a order by a.attempt_no) from job_attempt a where a.job_id=j.id) attempts from job j where project_id=:p"""


def job_view(row, rights):
    row["can_retry"] = "admin" in rights and jobs.can_retry(row)
    row.pop("tries")
    if row["kind"] == "extraction" and row["result"]:
        row["result"].pop("artifact", None)
    if not rights.intersection({"operator", "expert"}):
        row.pop("title", None)
    # The operations dashboard needs counts, not source quotations or draft IDs.
    if (
        row["kind"] == "extraction"
        and row["status"] == "succeeded"
        and not rights.intersection({"operator", "expert"})
    ):
        result = row["result"]
        row["result"] = {
            "draft_count": len(result["draft_ids"]),
            "unresolved_count": len(result["unresolved"]),
        }
    return row


@endpoint("GET", "/jobs", "admin operator expert")
def job_list(
    db,
    p,
    u,
    filter: Literal["", "processing", "failed"] = "",
    job: Id | None = None,
    document: Id | None = None,
):
    cond = {
        "": "",
        "processing": " and j.status in ('queued','running')",
        "failed": " and j.status='failed'",
    }[filter]
    rights = projects.roles(db, p, u)
    if "admin" not in rights:
        cond += " and j.kind in ('extraction','import')"
    if job:
        cond += " and j.id=:i"
    if document:
        cond += f" and {JOB_DOCUMENT}=:doc"
    rows = db.query(
        JOB + cond + " order by created_at desc limit 100", p=p, i=job, doc=document
    )
    return [job_view(row, rights) for row in rows]


@endpoint("GET", "/admin/audit", "admin")
def audit_log(
    db,
    p,
    u,
    employee: str = Query("", max_length=64),
    action: str = Query("", max_length=64),
    job_id: Id | None = None,
    start: AwareDatetime | None = None,
    end: AwareDatetime | None = None,
    page: int = Query(1, ge=1, le=100000000),
    size: int = Query(20, ge=1, le=100),
):
    return audit.journal(db, p, employee, action, start, end, page, size, job_id)


@endpoint("GET", "/admin/jobs", "admin")
def admin_jobs(
    db,
    p,
    u,
    filter: Literal["", "processing", "queued", "running", "failed", "succeeded"] = "",
    kind: Literal["", "extraction", "import", "export", "delivery", "reconcile"] = "",
    search: str = Query("", max_length=36, pattern="^[a-fA-F0-9-]*$"),
    model: str = Query("", max_length=166),
    start: AwareDatetime | None = None,
    end: AwareDatetime | None = None,
    sort: Literal["newest", "oldest"] = "newest",
    page: int = Query(1, ge=1, le=100000000),
    size: int = Query(20, ge=1, le=100),
):
    require(
        not start or not end or start < end, "Проверьте начало и конец периода.", "end"
    )
    conditions = []
    params = dict(
        p=p,
        status=filter,
        kind=kind,
        search=search.lower().replace("-", ""),
        model=model,
        start=start,
        end=end,
    )
    if filter == "processing":
        conditions.append("j.status in ('queued','running')")
    elif filter:
        conditions.append("j.status=:status")
    if kind:
        conditions.append("j.kind=:kind")
    if search:
        require(params["search"], "Укажите часть идентификатора задания.", "search")
        conditions.append("strpos(replace(cast(j.id as text),'-',''),:search)>0")
    if start:
        conditions.append("j.created_at>=:start")
    if end:
        conditions.append("j.created_at<:end")
    # Keep historical model aliases selectable even after a configuration change.
    model_key = """case when j.config->>'mode'='demo' then 'demo'
              else 'real:' || (j.config->>'model') end"""
    if model:
        conditions.append(f"j.kind='extraction' and ({model_key})=:model")
    models = db.query(
        f"""select distinct {model_key} as key from job j
                      where j.project_id=:p and j.kind='extraction' order by key""",
        p=p,
    )
    cond = "".join(" and " + item for item in conditions)
    total = db.one(
        "select count(*) n from job j where j.project_id=:p" + cond, **params
    )["n"]
    order = "asc" if sort == "oldest" else "desc"
    rows = db.query(
        JOB
        + cond
        + f" order by j.created_at {order},j.id {order} limit :limit offset :offset",
        **params,
        limit=size,
        offset=(page - 1) * size,
    )
    rights = projects.roles(db, p, u)
    return dict(
        items=[job_view(row, rights) for row in rows],
        total=total,
        models=[row["key"] for row in models if row["key"]],
    )


@endpoint("GET", "/jobs/{id}", "admin operator expert")
def job(db, p, u, id: Id):
    rights = projects.roles(db, p, u)
    cond = "" if "admin" in rights else " and j.kind in ('extraction','import')"
    row = job_view(db.one(JOB + " and j.id=:i" + cond, p=p, i=id), rights)
    return job_details.details(db, p, row, rights)


@endpoint("POST", "/jobs/{id}/retry", "admin", 202, create=True)
def retry(db, p, u, id: Id):
    return jobs.retry(db, p, u, id)


@endpoint("GET", "/drafts", auth.SECTIONS["review"])
def drafts(db, p, u):
    return review_queue.drafts(db, p, u)


@endpoint("GET", "/drafts/{id}", "expert")
def draft(db, p, u, id: Id):
    return review.load(db, p, id)


@endpoint("PATCH", "/drafts/{id}", "expert", match=True)
def save(db, p, u, id: Id, n, data: Edit):
    return review.change(db, p, u, id, n, "save", data)


@endpoint("POST", "/drafts/{id}/decisions", "expert", 201, True, True)
def decide(db, p, u, id: Id, n, data: Decision):
    return review.change(db, p, u, id, n, "decisions", data)


@endpoint("POST", "/drafts/{id}/reject", "expert", 200, True, True)
def reject(db, p, u, id: Id, n, data: Reason):
    return review.change(db, p, u, id, n, "reject", data)


@endpoint("POST", "/drafts/{id}/confirm", auth.SECTIONS["review"], 201, True, True)
def confirm(db, p, u, id: Id, n):
    return review.change(db, p, u, id, n, "confirm")


@endpoint("GET", "/records", auth.SECTIONS["records"])
def records(
    db,
    p,
    u,
    period: Period | None = None,
    work: Code | None = None,
    performer: Code | None = None,
    offset: int = Query(0, ge=0),
):
    filters = {
        "r.period": period + "-01" if period else None,
        "r.work_item_id": work,
        "r.performer_id": performer,
    }
    params = {k.split(".")[1]: v for k, v in filters.items() if v}
    where = "".join(" and r." + k + "=:" + k for k in params)
    return db.query(
        registry.BASE
        + " where r.project_id=:p"
        + where
        + " and v.version_no=(select max(x.version_no) from record_version x where x.record_id=r.id) order by r.period desc,r.id limit 50 offset :n",
        p=p,
        n=offset,
        **params,
    )


@endpoint("GET", "/records/{id}/versions", auth.SECTIONS["records"])
def history(db, p, u, id: Id):
    return provenance.versions(db, p, u, id)


@endpoint("POST", "/comparisons", auth.SECTIONS["records"])
def comparison(db, p, u, data: Comparison):
    require(len(data.record_version_ids) >= 2, "Выберите минимум две версии")
    return compare(registry.selected(db, p, data.record_version_ids), data.tolerance)


@endpoint("POST", "/exports", auth.SECTIONS["exports"], 202, create=True)
def export(db, p, u, data: Selection):
    return registry.snapshot(db, p, u, data.record_version_ids)


@endpoint("GET", "/exports", auth.SECTIONS["exports"])
def exports(db, p, u):
    return db.query(
        "select id,status,created_at from export_snapshot where project_id=:p order by created_at desc",
        p=p,
    )


@endpoint("GET", "/exports/{id}", "consumer")
def snapshot(db, p, u, id: Id):
    row = registry.info(db, p, id)
    row["timeline"] = registry.timeline(db, p, u, id)
    row["records"] = registry.selected(db, p, row["selection"]["record_version_ids"])
    return row


@endpoint("GET", "/exports/{id}/file", "consumer")
def download(db, p, u, id: Id, format: Literal["csv", "json"] = "csv"):
    row = registry.info(db, p, id)
    require(row["status"] == "ready", "Файл ещё не готов", status=409)
    raw = storage.read(row["object_key"] + "." + format)
    db.audit(u, "export.download", id, format=format)
    return Response(
        raw,
        media_type="text/csv" if format == "csv" else "application/json",
        headers={"Content-Disposition": f'attachment; filename="{id}.{format}"'},
    )


@endpoint("POST", "/exports/{id}/deliveries", "consumer", 202, create=True)
def delivery(db, p, u, id: Id):
    return registry.deliver(db, p, u, id, "delivery")


@endpoint("POST", "/exports/{id}/reconcile", "consumer", 202, create=True)
def reconcile(db, p, u, id: Id):
    return registry.deliver(db, p, u, id, "reconcile")


@endpoint("GET", "/delivery-tasks", "admin")
def delivery_tasks(db, p, u):
    return registry.delivery_tasks(db, p, u)


class Manual(Reason):
    attempt_no: int | None = Field(default=None, ge=1)
    outcome: Literal["accepted", "rejected"]


@endpoint("POST", "/exports/{id}/manual", "admin", create=True)
def reconcile_manual(db, p, u, id: Id, data: Manual):
    return registry.deliver(db, p, u, id, "manual", data)


class Result(DTO):
    lease_token: Id
    outcome: Literal["unknown", "accepted", "rejected"] | None = None
    receipt: dict | None = None
    payload: dict | None = None
    error: Code | None = None
    filename: str = ""
    file: str = ""


def service(r):
    token = os.environ.get("SYSTEM_TOKEN", "")
    require(
        token
        and hmac.compare_digest(r.headers.get("authorization", ""), "Bearer " + token),
        "Требуется сервисный токен",
        status=401,
    )


@app.post("/system/{id}/claim")
def claim(request: Request, id: Id):
    service(request)
    with unit() as db:
        return registry.claim(db, id)


@app.post("/system/{id}/complete")
def complete(request: Request, id: Id, data: Result):
    service(request)
    with unit() as db:
        row = db.one("select kind from job where id=:i", i=id)
        require(row["kind"] != "extraction", "Не разрешено", status=403)
        return registry.complete(db, id, data)


class Entry(DTO):
    id: Code
    name: str = Field(min_length=1, max_length=200)


class WorkCreate(DTO):
    name: str = Field(min_length=1, max_length=200)
    id: Code | None = None


class WorkChange(DTO):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    active: bool | None = None


class Enrollment(DTO):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    id: Code | None = None


@endpoint("GET", "/overview", auth.SECTIONS["overview"])
def overview(db, p, u):
    return projects.overview(db, p, u)


@endpoint("POST", "/schemas", "analyst", 201, create=True)
def first_schema(db, p, u):
    db.one("select id from project where id=:p for update", p=p)
    require(
        not db.query("select id from schema_version where project_id=:p", p=p),
        "Схема уже существует. Обновите страницу",
        status=409,
    )
    row = db.insert(
        "schema_version",
        project_id=p,
        schema_id=uid(),
        version_no=1,
        status="draft",
        definition=review.definition(Schema(fields=[])),
    )
    db.audit(u, "schema.create", row["id"], scope=p)
    return row


@endpoint("GET", "/projects/{project_id}/work-items", auth.SECTIONS["works"])
def works(db, p, u, project_id: Code):
    return projects.works(db, p, u)


@endpoint("GET", "/projects/{project_id}/work-items/{id}", auth.SECTIONS["works"])
def work_detail(db, p, u, project_id: Code, id: Code):
    return projects.card(db, p, u, id)


@endpoint("POST", "/projects/{project_id}/work-items", "analyst", 201, create=True)
def add_work(db, p, u, project_id: Code, data: WorkCreate):
    return projects.add_work(db, p, u, data.name, data.id)


@endpoint("GET", "/performers", auth.SECTIONS["people"])
def people(db, p, u):
    return projects.people(db, p, u)


@endpoint("POST", "/projects/{project_id}/performers", "analyst", 201, create=True)
def enroll(db, p, u, project_id: Code, data: Enrollment):
    return projects.enroll(db, p, u, data.name, data.id)


@endpoint("POST", "/performers", "analyst", 201, create=True)
def add_person(db, p, u, data: Entry):
    db.audit(u, "performer.create", data.id, scope=p)
    return db.insert("performer", id=data.id, display_name=data.name, active=True)


class Active(DTO):
    active: bool


@endpoint("PUT", "/projects/{project_id}/performers/{id}", "analyst")
def assign(db, p, u, project_id: Code, id: Code, data: Active):
    require(
        db.query(
            "select id from performer where id=:i and (active or not :a) for share",
            i=id,
            a=data.active,
        ),
        "Исполнитель недоступен",
        "id",
    )
    db.audit(u, "performer.assign", id, project=p, active=data.active)
    return db.one(
        "insert into project_performer values(:p,:i,:a) on conflict(project_id,performer_id) do update set active=excluded.active returning *",
        p=p,
        i=id,
        a=data.active,
    )


@endpoint("GET", "/users", auth.SECTIONS["admin"])
def users(db, p, u):
    return accounts.directory(db, p, u)


Role = Literal["operator", "expert", "analyst", "consumer", "admin"]


class NewAccount(Password):
    login: str
    roles: list[Role]


# Never cache a credential command or its payload in operation_key.
@endpoint("POST", "/users", "admin", 201)
def create_account(db, p, u, data: NewAccount):
    return accounts.create(db, p, u, data.login, data.password, data.roles)


@endpoint("POST", "/users/{id}/reset-password", "admin")
def reset_password(db, p, u, id: Id, data: Password):
    return accounts.change(db, p, u, id, "reset", data.password)


class RemoveAccount(DTO):
    login: str
    scopes: list[Code]


@endpoint("DELETE", "/users/{id}", "admin")
def remove_account(db, p, u, id: Id, data: RemoveAccount):
    return accounts.remove(db, p, u, id, data.login, data.scopes)


class AccountState(DTO):
    active: bool


@endpoint("PUT", "/users/{id}/active", "admin")
def change_active(db, p, u, id: Id, data: AccountState):
    return accounts.change(db, p, u, id, "unblock" if data.active else "block")


class Roles(DTO):
    roles: list[Role]
    previous: list[Role] | None = None


@endpoint("PUT", "/users/{id}/roles", auth.SECTIONS["admin"])
def roles(db, p, u, id: Id, data: Roles):
    require(u != id, "Ваши роли может изменить другой системный администратор")
    db.one(
        "select id from app_user where id=:i and deleted_at is null for update", i=id
    )
    previous = sorted(
        r["role"]
        for r in db.query(
            "select role from role_assignment where user_id=:i and scope_id=:p",
            i=id,
            p=p,
        )
    )
    require(
        data.previous is None or sorted(set(data.previous)) == previous,
        "Назначения уже изменились. Проверьте актуальные роли.",
        status=409,
        code="roles_changed",
    )
    selected = sorted(set(data.roles))
    for role in set(previous) - set(selected):
        db.query(
            "delete from role_assignment where user_id=:i and scope_id=:p and role=:r",
            i=id,
            p=p,
            r=role,
        )
    for role in set(selected) - set(previous):
        db.insert("role_assignment", user_id=id, role=role, scope_id=p)
    db.audit(u, "role.assign", id, scope=p, previous=previous, roles=selected)
    return {"roles": selected}


@endpoint("POST", "/integrations/{id}/test", "admin")
def probe(db, p, u, id: Literal["database", "files", "rabbit"]):
    start = time.monotonic()
    if id == "database":
        db.one("select 1")
    elif id == "files":
        storage.client().head_bucket(Bucket="reports")
    else:
        from .tasks import app as celery

        with celery.connection_for_read() as conn:
            conn.ensure_connection(max_retries=0)
    db.audit(u, "integration.test", id, scope=p)
    return dict(ms=round((time.monotonic() - start) * 1000), ok=True)


@endpoint("PATCH", "/projects/{project_id}/work-items/{id}", "analyst", match=True)
def toggle_work(db, p, u, project_id: Code, id: Code, data: WorkChange, n):
    return projects.edit_work(db, p, u, id, n, data.name, data.active)


@app.exception_handler(Exception)
async def unexpected(request, error):
    err = Problem(
        500, "internal", "Ошибка обработки. Сообщите код обращения администратору"
    )
    print(err.body["trace_id"], type(error).__name__)
    return await problem(request, err)


@endpoint("GET", "/assistant/model", "admin")
def ai_settings(db, p, u):
    return assistance.setting(db, p)


@endpoint("PUT", "/assistant/model", "admin")
def ai_configure(db, p, u, data: assistance.Settings):
    return assistance.configure(db, p, u, data)


@endpoint("POST", "/assistant", auth.SECTIONS["overview"], 202, create=True)
def ask(db, p, u, data: assistance.Ask):
    return assistance.create(db, p, u, data)


@endpoint("GET", "/assistant/{id}", auth.SECTIONS["overview"])
def answer(db, p, u, id: Id):
    return assistance.result(db, p, u, id)


@endpoint("GET", "/aliases", "analyst")
def aliases(db, p, u):
    return db.query(
        """select a.id,a.kind,a.spelling,a.target,a.created_at,t.login from ai_alias a
      join app_user t on t.id=a.author where a.project_id=:p order by a.created_at desc""",
        p=p,
    )


@endpoint("POST", "/aliases", "analyst", 201, create=True)
def alias(db, p, u, data: matching.Alias):
    return matching.save_alias(db, p, u, data)


@endpoint("GET", "/unresolved", "expert")
def unresolved(db, p, u):
    return db.query(
        """select j.id,d.title,v.version_no,j.created_at,jsonb_array_length(j.result->'unresolved')-
        (select count(*) from ai_resolution x where x.job_id=j.id) missing
        from job j join document_version v on j.document_version_id=v.id join document d on v.document_id=d.id
        where j.project_id=:p and d.project_id=:p and j.kind='extraction' and j.status='succeeded'
        and jsonb_array_length(j.result->'unresolved')>(select count(*) from ai_resolution where job_id=j.id)
        order by j.created_at desc""",
        p=p,
    )


@endpoint("POST", "/jobs/{id}/resolve", "expert", 201, create=True)
def resolve(db, p, u, id: Id, data: matching.Resolution):
    return matching.resolve(db, p, u, id, data)


@endpoint("POST", "/drafts/{id}/examples", "expert", 201, match=True, create=True)
def approve_example(db, p, u, id: Id, n, data: examples.Approval):
    return examples.approve(db, p, u, id, n, data)


@endpoint("GET", "/drafts/{id}/suggestions", "expert")
def suggestions(db, p, u, id: Id):
    review.load(db, p, id)
    return db.query(
        """select id,operation,created_at,context->'field'->>'field_id' field_id,
      context->'field'->>'title' title, context->>'revision' revision, context->>'question' question
      from ai_request where project_id=:p and owner_id=:u and operation in ('field','compare')
      and context->>'draft_id'=:i and roles=cast(:r as jsonb)
      order by created_at desc limit 25""",
        p=p,
        u=u,
        i=id,
        r=encode(sorted(projects.roles(db, p, u))),
    )
