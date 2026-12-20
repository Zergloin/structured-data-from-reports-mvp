"""Opt-in account for an isolated demonstration. Never upgrade an existing login."""

import os

from server import auth
from server.repository import unit

LOGIN = "admin_analyst"
PROJECT = "PR-024"


def prepare() -> None:
    if os.getenv("MODEL_MODE") != "demo" or os.getenv("SEED_PROFILE") not in {
        "test",
        "demo",
    }:
        raise RuntimeError(
            "Учётная запись предназначена только для демонстрационного набора"
        )
    with unit() as db:
        db.one("select id from project where id=:p and active for update", p=PROJECT)
        if db.query("select id from app_user where login=:login", login=LOGIN):
            print("Логин занят. Пароль и назначения оставлены без изменений.")
            return
        auth.bootstrap_user(
            db,
            LOGIN,
            os.environ["DEMO_PASSWORD"],
            [(PROJECT, "admin"), (PROJECT, "analyst")],
        )
        print("Создана демонстрационная учётная запись", LOGIN, PROJECT)


if __name__ == "__main__":
    prepare()
