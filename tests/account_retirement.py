"""Only synthetic users created by this run, on the two-project QA fixture."""

import os
import secrets

import httpx
from tests.scenario import BASE, client, poll, request, sample, upload


def run():
    if os.getenv("SEED_PROFILE") != "test":
        raise RuntimeError("Only for the isolated QA profile")
    admin, local, op, consumer = map(
        client, ["admin", "admin_analyst", "operator", "consumer"]
    )
    assert request(admin, "/auth/me")["mode"] == "demo"
    login = "qa.expert." + secrets.token_hex(5)
    raw = secrets.token_urlsafe(24)
    data = dict(login=login, roles=["expert"], password=raw)
    user = request(admin, "/users", data, 201)
    path = "/users/" + user["id"]
    primary = "PR-024"
    other = "PR-025"
    confirmation = dict(login=login, scopes=[primary])
    me = request(admin, "/auth/me")
    request(
        admin,
        "/users/" + me["id"],
        dict(login=me["login"], scopes=[primary, other]),
        403,
        "DELETE",
    )
    request(op, path, confirmation, 403, "DELETE")
    request(admin, path, dict(confirmation, login="wrong"), 422, "DELETE")
    admin.headers["X-Project"] = other
    request(admin, path, confirmation, 403, "DELETE")
    request(admin, path + "/roles", dict(roles=["analyst"]), 200, "PUT")
    admin.headers["X-Project"] = primary
    request(admin, path, confirmation, 409, "DELETE")
    confirmation["scopes"].append(other)
    request(local, path, confirmation, 403, "DELETE")
    assert "scopes" not in next(
        u for u in request(local, "/users") if u["id"] == user["id"]
    )
    print(
        "PASS self, wrong login, non-admin, foreign project, stale scope and partial admin denied"
    )

    with httpx.Client(
        base_url=BASE,
        verify=False,
        headers={"Origin": admin.headers["Origin"], "X-Project": primary},
    ) as expert:

        def sign_in(value):
            expert.headers["X-CSRF-Token"] = request(
                expert, "/auth/login", dict(login=login, password=value)
            )["csrf"]

        sign_in(raw)
        updated = secrets.token_urlsafe(24)
        request(expert, "/auth/password", dict(password=updated))
        sign_in(updated)
        schema = next(
            s
            for s in request(op, "/schemas")
            if s["status"] == "published"
            and set(s["definition"]["properties"]) == {"completed_tasks", "labor_hours"}
        )
        doc = upload(
            op,
            sample(
                "PR-024 2026-09 WP-17 EMP-07. Завершено 8 задач. Проверка истории "
                + login
            ),
        )
        j = request(
            op,
            "/jobs",
            dict(
                document_version_id=doc["document_version_id"],
                schema_version_id=schema["id"],
            ),
            202,
        )
        job = poll(op, "/jobs/" + j["job_id"], lambda j: j["status"] == "succeeded")
        draft = "/drafts/" + job["result"]["draft_ids"][0]
        for field, decision in (
            ("completed_tasks", "supported"),
            ("labor_hours", "missing_verified"),
        ):
            request(
                expert,
                draft + "/decisions",
                dict(field_id=field, decision=decision),
                201,
                n=1,
            )
        record = request(expert, draft + "/confirm", {}, 201, n=1)
        versions = "/records/" + record["record_id"] + "/versions"
        before = request(consumer, versions)
        assert before[0]["accepted_login"] == login
        request(admin, path, confirmation, 200, "DELETE")
        request(expert, "/auth/me", status=401)
        request(expert, "/auth/login", dict(login=login, password=updated), 401)
        assert request(consumer, versions) == before
    for p in (primary, other):
        admin.headers["X-Project"] = p
        assert all(u["id"] != user["id"] for u in request(admin, "/users"))
        request(admin, path + "/roles", dict(roles=["expert"]), 404, "PUT")
        request(admin, path + "/active", dict(active=True), 404, "PUT")
        request(admin, path + "/reset-password", dict(password=raw), 404)
    request(admin, path, confirmation, 404, "DELETE")
    request(admin, "/users", data, 409)
    print(
        "PASS deletion in two projects, sessions revoked, credentials, re-grant and login reuse denied, accepted version and attribution unchanged"
    )


if __name__ == "__main__":
    run()
