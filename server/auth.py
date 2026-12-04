from .repository import Repository, Row
from fastapi import Request, Response
import os
import secrets
import hmac
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from cryptography.exceptions import InvalidKey
from .repository import Problem, require, digest, unit, uid
from .domain import Indicator, Schema, definition

ROLES = ("operator", "analyst", "expert", "consumer", "admin")


# Sections represent tasks. Reading a schema for extraction does not grant editing.
CATALOG = "analyst operator expert consumer"
SECTIONS = {
    "overview": " ".join(ROLES),
    "works": CATALOG,
    "people": CATALOG,
    "schema": "analyst",
    "documents": "operator",
    "review": "expert",
    "records": "analyst consumer",
    "exports": "consumer",
    "admin": "admin",
}


def sections(roles: list[str]) -> list[str]:
    return [
        name
        for name, allowed in SECTIONS.items()
        if set(roles).intersection(allowed.split())
    ]


def password(raw: str) -> str:
    return Argon2id(
        salt=os.urandom(16), length=32, iterations=3, lanes=2, memory_cost=65536
    ).derive_phc_encoded(raw.encode())


def matches(raw: str, encoded: str) -> bool:
    try:
        Argon2id.verify_phc_encoded(raw.encode(), encoded)
        return True
    except InvalidKey:
        return False


def csrf(token: str) -> str:
    return digest(["csrf", token])


def login(name: str, raw: str, response: Response) -> Row:
    with unit() as db:
        rows = db.query(
            "select *,locked_until>now() locked from app_user where login=:l and deleted_at is null for update",
            l=name.lower(),
        )
        a = rows[0] if rows else None
        if a and a["active"] and not a["locked"]:
            if not matches(raw, a["password_hash"]):
                db.query(
                    """update app_user set failures=case when failed_at>now()-interval '15 min' then failures+1 else 1 end,
     failed_at=now(),locked_until=case when failures>=4 and failed_at>now()-interval '15 min' then now()+interval '15 min' end where id=:u""",
                    u=a["id"],
                )
            else:
                token = secrets.token_urlsafe(40)
                db.query(
                    "update app_user set failures=0,locked_until=null where id=:u",
                    u=a["id"],
                )
                db.query(
                    "insert into auth_session(user_id,token_hash,expires_at) values(:u,:h,now()+interval '8 hours')",
                    u=a["id"],
                    h=digest(token.encode()),
                )
                response.set_cookie(
                    "iso",
                    token,
                    secure=True,
                    httponly=True,
                    samesite="lax",
                    max_age=28800,
                )
                db.audit(a["id"], "auth.login", a["id"])
                return dict(csrf=csrf(token))
        else:
            password(raw)
        if a:
            db.audit(a["id"], "auth.login", a["id"], "denied")
    raise Problem(401, "login", "Проверьте логин и пароль или повторите через 15 минут")


def session(db: Repository, r: Request, *, touch: bool = True) -> Row:
    t = r.cookies.get("iso", "")
    fields = "a.id,a.login,a.must_change_password,s.id session_id"
    valid = """s.user_id=a.id and a.active and a.deleted_at is null and s.token_hash=:h and s.revoked_at is null
        and s.expires_at>now() and s.last_seen_at>now()-interval '30 min'"""
    # Polling for changes must not extend an idle session.
    query = (
        f"update auth_session s set last_seen_at=now() from app_user a where {valid} returning {fields}"
        if touch
        else f"select {fields} from auth_session s, app_user a where {valid}"
    )
    rows = db.query(query, h=digest(t.encode()))
    require(rows, "Войдите в систему", status=401, code="session")
    if r.method != "GET":
        require(
            hmac.compare_digest(csrf(t), r.headers.get("x-csrf-token", "")),
            "Обновите страницу для проверки запроса",
            status=403,
            code="csrf",
        )
    a = rows[0]
    require(
        not a["must_change_password"]
        or r.url.path in ("/auth/password", "/auth/logout", "/auth/me"),
        "Смените временный пароль",
        status=403,
    )
    a["projects"] = db.query(
        """select p.id,p.name,json_agg(role order by role) roles from role_assignment join project p on p.id=scope_id where user_id=:u and p.active group by p.id order by p.id""",
        u=a["id"],
    )
    for project in a["projects"]:
        project["sections"] = sections(project["roles"])
    return dict(**a, csrf=csrf(t))


def bootstrap_user(
    db: Repository, login: str, raw: str, assignments: list[tuple[str, str]]
) -> None:
    """Create a new installation account and its audited grants atomically."""
    user = db.insert(
        "app_user",
        login=login,
        password_hash=password(raw),
        active=True,
        must_change_password=login == "guest",
    )
    for scope, role in assignments:
        db.insert("role_assignment", user_id=user["id"], role=role, scope_id=scope)
        db.audit(None, "role.bootstrap", user["id"], role=role, scope=scope)


def seed() -> None:
    with unit() as db:
        if db.query("select id from app_user limit 1"):
            return
        raw = os.environ["DEMO_PASSWORD"]
        db.insert(
            "performer", id="EMP-07", display_name="Группа внедрения", active=True
        )
        test = os.getenv("SEED_PROFILE") == "test"
        areas = {"PR-024": "Внедрение корпоративной информационной системы"}
        if test:
            areas["PR-025"] = "Поддержка"
        for p, name in areas.items():
            db.insert("project", id=p, name=name, active=True)
            db.insert(
                "work_item",
                id="WP-17",
                project_id=p,
                name="Настройка модулей",
                active=True,
            )
            db.insert(
                "project_performer", project_id=p, performer_id="EMP-07", active=True
            )
            if test and p == "PR-025":
                continue
            db.insert(
                "schema_version",
                project_id=p,
                schema_id=uid(),
                version_no=1,
                status="draft",
                definition=definition(
                    Schema(
                        fields=[
                            Indicator(
                                field_id="completed_tasks",
                                field_version=1,
                                title="Завершённые задачи",
                                description="Количество задач за месяц",
                                datatype="integer",
                                unit="задача",
                                precision=0,
                                required=True,
                                minimum=0,
                            ),
                            Indicator(
                                field_id="labor_hours",
                                field_version=1,
                                title="Трудозатраты",
                                description="Затраченное время за месяц",
                                datatype="number",
                                unit="час",
                                precision=2,
                                required=False,
                                minimum=0,
                            ),
                        ]
                    )
                ),
            )
        for role in (*ROLES, "guest") if test else ROLES:
            assignments = (
                [("PR-025", "consumer")]
                if role == "guest"
                else [(p, role) for p in areas]
            )
            bootstrap_user(db, role, raw, assignments)


if __name__ == "__main__":
    seed()
