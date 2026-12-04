from typing import Any, Callable, Iterator, cast

import json
import os
import uuid
import atexit
import hashlib
from contextlib import contextmanager
from fastapi.encoders import jsonable_encoder


from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

Row = dict[str, Any]
engine = create_engine(
    os.environ["DATABASE_URL"], pool_pre_ping=True, hide_parameters=True
)
atexit.register(engine.dispose)


def uid() -> str:
    return str(uuid.uuid4())


def encode(v: object) -> str:
    return json.dumps(
        v, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    )


def digest(v: object) -> str:
    return hashlib.sha256(v if isinstance(v, bytes) else encode(v).encode()).hexdigest()


class Problem(Exception):
    def __init__(
        self, status: int, code: str, message: str, field: str | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.body = dict(
            code=code,
            message=message,
            field_errors={field: message} if field else {},
            trace_id=uid(),
        )


def require(
    ok: object,
    msg: str = "Проверьте значение",
    field: str | None = None,
    status: int = 422,
    code: str = "invalid",
) -> None:
    if not ok:
        raise Problem(status, code, msg, field)


class Repository:
    def __init__(self, conn: Any = None) -> None:
        self.conn = conn

    def query(self, sql: str, **params: Any) -> list[Row]:
        res = self.conn.execute(text(sql), params)
        return (
            cast(list[Row], jsonable_encoder([dict(r) for r in res.mappings()]))
            if res.returns_rows
            else []
        )

    def one(self, sql: str, **params: Any) -> Row:
        rows = self.query(sql, **params)
        if not rows:
            raise Problem(404, "not_found", "Объект не найден в проекте")
        return rows[0]

    def insert(self, table: str, **values: Any) -> Row:
        cols = ",".join('"' + c + '"' for c in values)
        args = ",".join(":" + c for c in values)
        return self.one(
            f"insert into {table} ({cols}) values ({args}) returning *",
            **{
                k: encode(v) if isinstance(v, (dict, list)) else v
                for k, v in values.items()
            },
        )

    def audit(
        self, actor: str | None, action: str, obj: str, outcome: str = "ok", **data: Any
    ) -> None:
        self.insert(
            "audit_event",
            actor_id=actor,
            object_type=action.split(".")[0],
            object_id=str(obj),
            action=action,
            changes=dict(outcome=outcome, **data),
        )

    def command(
        self, user: str, path: str, key: str, payload: Row, fn: Callable[[], Row]
    ) -> Row:
        require(
            key and 0 < len(key) <= 128, "Укажите Idempotency-Key", "Idempotency-Key"
        )
        args = dict(a=user, p=path, k=key)
        h = digest(payload)
        self.query(
            "insert into operation_key(actor_id,operation,key,request_hash) values(:a,:p,:k,:h) on conflict do nothing",
            h=h,
            **args,
        )
        where = " where actor_id=:a and operation=:p and key=:k"
        row = self.one("select * from operation_key" + where + " for update", **args)
        require(
            row["request_hash"] == h,
            "Ключ уже использован для других данных",
            status=409,
            code="idempotency_conflict",
        )
        if row["response"] is not None:
            return cast(Row, row["response"])
        result = fn()
        ref = next(
            (
                v
                for k, v in result.items()
                if k.endswith("id")
                and isinstance(v, str)
                and len(v) == 36
                and valid_uuid(v)
            ),
            None,
        )
        self.query(
            "update operation_key set response=:r,result_ref=:ref" + where,
            r=encode(result),
            ref=ref,
            **args,
        )
        return result


def valid_uuid(s: str) -> bool:
    try:
        uuid.UUID(s)
        return True
    except ValueError:
        return False


@contextmanager
def unit() -> Iterator[Repository]:
    try:
        with engine.begin() as conn:
            yield Repository(conn)
    except IntegrityError as e:
        raise Problem(
            409, "constraint", "Объект уже существует или связан с другими данными"
        ) from e
