"""Global credentials and project-specific assignments have different scopes."""

import re
from . import auth
from .repository import Repository, Row, require

# List logins for project invitations as before. Credential operations need a
# current membership here and admin assignments in every target scope,
# including historical assignments. The route itself requires an active project.
_DIRECTORY = """
select a.id,a.login,a.active,a.must_change_password,
       case when a.locked_until>now() then a.locked_until end locked_until,
       coalesce(json_agg(r.role order by r.role)
                filter(where r.role is not null),cast('[]' as json)) roles,
       array(select distinct scope_id from role_assignment where user_id=a.id order by scope_id) scopes,
       a.id<>:actor and count(r.role)>0 and not exists(
           select 1 from role_assignment other
           where other.user_id=a.id and not exists(
               select 1 from role_assignment own
               where own.user_id=:actor and own.role='admin'
               and own.scope_id=other.scope_id
           )
       ) can_manage
from app_user a left join role_assignment r on r.user_id=a.id and r.scope_id=:p
"""


def directory(db: Repository, p: str, actor: str) -> list[Row]:
    users = db.query(
        _DIRECTORY + " where a.deleted_at is null group by a.id order by a.login",
        p=p,
        actor=actor,
    )
    for account in users:
        if not account["can_manage"]:
            account.pop("scopes")
        if not account["can_manage"] and account["id"] != actor:
            for field in ("active", "must_change_password", "locked_until"):
                account.pop(field)
    return users


def create(
    db: Repository, p: str, actor: str, login: str, raw: str, roles: list[str]
) -> Row:
    login = login.lower()
    require(
        re.fullmatch(r"[a-zа-яё0-9][a-zа-яё0-9._-]{2,63}", login),
        "Введите от 3 до 64 символов. Начните с буквы или цифры. Допустимы точка, дефис и подчёркивание.",
        "login",
    )
    selected = sorted(set(roles))
    require(selected, "Назначьте хотя бы одну роль в проекте.", "roles")
    created = db.query(
        """insert into app_user(login,password_hash,active,must_change_password)
        values(:login,:hashed,true,true) on conflict(login) do nothing returning id,login""",
        login=login,
        hashed=auth.password(raw),
    )
    require(
        created,
        "Этот логин уже занят или сохранён в истории. Выберите другой логин.",
        "login",
        status=409,
        code="login_taken",
    )
    target = created[0]["id"]
    db.audit(actor, "account.create", target, scope=p)
    for role in selected:
        db.insert("role_assignment", user_id=target, scope_id=p, role=role)
    db.audit(actor, "role.assign", target, scope=p, previous=[], roles=selected)
    return {**created[0], "roles": selected}


def managed_account(db: Repository, p: str, actor: str, target: str) -> Row:
    require(
        actor != target,
        "Вашей учётной записью управляет другой администратор.",
        status=403,
    )
    # Lock both parties in a fixed order, including for concurrent retirements.
    db.query(
        "select id from app_user where id in (:actor,:target) order by id for update",
        actor=actor,
        target=target,
    )
    account = db.one(
        _DIRECTORY + " where a.id=:target and a.deleted_at is null group by a.id",
        p=p,
        actor=actor,
        target=target,
    )
    require(
        account["can_manage"]
        and db.query("select id from app_user where id=:actor and active", actor=actor),
        "Нужны права администратора во всех проектах сотрудника и его назначение в текущем проекте.",
        status=403,
    )
    return account


def remove(
    db: Repository, p: str, actor: str, target: str, login: str, scopes: list[str]
) -> Row:
    account = managed_account(db, p, actor, target)
    require(
        account["login"] == login,
        "Введите логин сотрудника для подтверждения.",
        "login",
    )
    require(
        account["scopes"] == sorted(scopes),
        "Проекты сотрудника изменились. Откройте подтверждение заново.",
        status=409,
        code="scopes_changed",
    )
    removed = db.query(
        "delete from role_assignment where user_id=:target returning scope_id,role",
        target=target,
    )
    for scope in account["scopes"]:
        previous = sorted(r["role"] for r in removed if r["scope_id"] == scope)
        db.audit(actor, "role.assign", target, scope=scope, previous=previous, roles=[])
    db.query(
        "update auth_session set revoked_at=now() where user_id=:target and revoked_at is null",
        target=target,
    )
    # Keep the original UUID and login so past decisions retain their author.
    db.query(
        """update app_user set active=false,deleted_at=now(),password_hash='',
                must_change_password=false,failed_at=null,failures=0,locked_until=null
                where id=:target""",
        target=target,
    )
    db.audit(actor, "account.delete", target, scope=p, scopes=account["scopes"])
    return {"id": target}


def change(
    db: Repository, p: str, actor: str, target: str, action: str, raw: str | None = None
) -> Row:
    account = managed_account(db, p, actor, target)
    if action == "reset":
        require(
            account["active"],
            "Сначала разблокируйте учётную запись.",
            status=409,
        )
        assert raw is not None
        db.query(
            """update app_user set password_hash=:hashed,must_change_password=true,
                    failures=0,failed_at=null,locked_until=null where id=:target""",
            target=target,
            hashed=auth.password(raw),
        )
    elif action == "block":
        require(account["active"], "Учётная запись уже заблокирована.", status=409)
        db.query("update app_user set active=false where id=:target", target=target)
    else:
        require(
            action == "unblock" and (not account["active"] or account["locked_until"]),
            "Учётная запись уже активна.",
            status=409,
        )
        db.query(
            """update app_user set active=true,failures=0,failed_at=null,locked_until=null
                    where id=:target""",
            target=target,
        )
    db.query(
        "update auth_session set revoked_at=now() where user_id=:target and revoked_at is null",
        target=target,
    )
    db.audit(actor, "account." + action, target, scope=p)
    return {"id": target}
