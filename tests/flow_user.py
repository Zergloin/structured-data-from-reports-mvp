"""Opt-in walkthrough account. Never change an existing user or assignment."""

import os
from server.auth import bootstrap_user
from server.repository import unit

if __name__ == "__main__":
    if (os.getenv("MODEL_MODE"), os.getenv("SEED_PROFILE"), os.getenv("FLOW_DEMO")) != (
        "demo",
        "demo",
        "iso-roles-demo",
    ):
        raise RuntimeError("Только для изолированного демонстрационного стенда")
    with unit() as db:
        db.one("select id from project where id='PR-024' and active for update")
        if not db.query("select id from app_user where login='report_demo'"):
            bootstrap_user(
                db,
                "report_demo",
                os.environ["DEMO_PASSWORD"],
                [("PR-024", r) for r in ("operator", "expert", "analyst", "consumer")],
            )
            print("Created report_demo in PR-024")
