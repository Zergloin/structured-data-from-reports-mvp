"""Exercise both seed profiles with connection-local PostgreSQL tables."""

import os
from contextlib import nullcontext
from unittest.mock import patch

from server import auth
from tests import demo_roles
from server.repository import unit


def check(profile: str) -> None:
    with unit() as db:
        for name in (
            "project",
            "app_user",
            "role_assignment",
            "performer",
            "project_performer",
            "work_item",
            "schema_version",
            "audit_event",
        ):
            db.query(
                f"create temp table {name} (like public.{name} including all) on commit drop"
            )
        # No writes to application tables, including on a later change to seed().
        db.query("set local search_path to pg_temp")
        with (
            patch.object(auth, "unit", return_value=nullcontext(db)),
            patch.dict(os.environ, SEED_PROFILE=profile, DEMO_PASSWORD="synthetic"),
        ):
            auth.seed()
            projects = db.query("select id, name from project where active order by id")
            expected = [
                {
                    "id": "PR-024",
                    "name": "Внедрение корпоративной информационной системы",
                }
            ]
            if profile == "test":
                expected.append({"id": "PR-025", "name": "Поддержка"})
            assert projects == expected
            assert db.query("select project_id from schema_version") == [
                {"project_id": "PR-024"}
            ]
            assert bool(db.query("select from app_user where login='guest'")) == (
                profile == "test"
            )
            assert not db.query("select id from app_user where login='admin_analyst'")
            # Simulate a pre-existing, independently assigned login. An explicit replay
            # must leave even a partially revoked fixture untouched.
            with patch.object(demo_roles, "unit", return_value=nullcontext(db)):
                os.environ["MODEL_MODE"] = "real"
                try:
                    demo_roles.prepare()
                except RuntimeError:
                    pass
                else:
                    raise AssertionError("real profile accepted demo account")
                os.environ["MODEL_MODE"] = "demo"
                demo_roles.prepare()
                user = db.one("select id from app_user where login='admin_analyst'")[
                    "id"
                ]
                grants = "select scope_id,role from role_assignment where user_id=:u order by role"
                assert db.query(grants, u=user) == [
                    {"scope_id": "PR-024", "role": role}
                    for role in ("admin", "analyst")
                ]
                assert (
                    db.one(
                        "select count(*) n from audit_event where action='role.bootstrap' and object_id=:u",
                        u=user,
                    )["n"]
                    == 2
                )
                db.query(
                    "delete from role_assignment where user_id=:u and role='analyst'",
                    u=user,
                )
                demo_roles.prepare()
                assert db.query(grants, u=user) == [
                    {"scope_id": "PR-024", "role": "admin"}
                ]
            db.query("update project set name='Своё название' where id='PR-024'")
            os.environ["SEED_PROFILE"] = "demo" if profile == "test" else "test"
            auth.seed()
            expected[0]["name"] = "Своё название"
            assert db.query("select id, name from project order by id") == expected
        print("PASS", profile, "initial projects and preservation on repeated seed")


if __name__ == "__main__":
    check("demo")
    check("test")
