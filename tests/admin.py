"""Authenticated API checks, restricted to the isolated two-project test profile."""

import os
import secrets
from urllib.parse import urlencode

from tests.scenario import client, request


def run():
    assert os.getenv("SEED_PROFILE") == "test"
    a, other, scoped = map(client, ["admin", "operator", "admin_analyst"])
    assert request(a, "/auth/me")["mode"] == "demo"
    scope = "/admin/jobs?"

    def jobs(**params):
        return request(a, scope + urlencode(params))

    request(other, scope, status=403)
    result = jobs(size=10)
    assert result["total"] > 10 and len(result["items"]) == 10
    assert "demo" in result["models"]
    assert not {j["id"] for j in result["items"]}.intersection(
        j["id"] for j in jobs(size=10, page=2)["items"]
    )
    first = jobs(sort="oldest", size=1)["items"][0]
    assert first["created_at"] <= result["items"][0]["created_at"]
    assert jobs(search=first["id"].upper())["items"] == [first]
    assert jobs(search=first["id"][:7].upper())["items"][0]["id"] == first["id"]
    batch = jobs(kind="extraction", filter="succeeded", model="demo")
    assert batch["total"] and all(
        j["kind"] == "extraction"
        and j["status"] == "succeeded"
        and j["mode"] == "demo"
        and "title" not in j
        and "draft_ids" not in j["result"]
        for j in batch["items"]
    )
    assert jobs(model="real:no_such_alias")["total"] == 0
    assert jobs(start=first["created_at"])["total"] == result["total"]
    assert jobs(end=first["created_at"])["total"] == 0
    for status in ("queued", "running", "processing", "failed", "succeeded"):
        assert all(
            j["status"]
            in (["queued", "running"] if status == "processing" else [status])
            for j in jobs(filter=status)["items"]
        )
    for query in (
        "size=101",
        "page=0",
        "sort=bad",
        "search=Q",
        "kind=bad",
        "start=2027-01-01T00:00:00Z&end=2026-01-01T00:00:00Z",
    ):
        request(a, scope + query, status=422)
    print(
        "PASS project job history, filters, date boundaries, sort, pages, search, validation and redaction"
    )

    login = "qa.account." + secrets.token_hex(4)
    raw = secrets.token_urlsafe(24)
    data = dict(login=login, roles=["expert", "consumer"], password=raw)
    request(other, "/users", data, 403)
    for field, value in (
        ("password", "short"),
        ("roles", []),
        ("roles", ["unknown"]),
        ("login", "bad login"),
    ):
        denied = request(a, "/users", {**data, field: value}, 422)
        assert raw not in str(denied)
    row = request(a, "/users", data, 201)
    assert set(row) == {"id", "login", "roles"} and sorted(row["roles"]) == [
        "consumer",
        "expert",
    ]
    request(a, "/users", {**data, "login": login.upper()}, 409)
    path = "/users/" + row["id"]
    me = request(a, "/auth/me")["id"]
    for actor, url in [(a, "/users/" + me), (other, path)]:
        request(actor, url + "/active", {"active": False}, 403, "PUT")
        request(actor, url + "/reset-password", {"password": raw}, 403)
    assert all("password_hash" not in u for u in request(a, "/users"))
    a.headers["X-Project"] = "PR-025"
    assert jobs(search=first["id"])["total"] == 0
    request(a, path + "/active", {"active": False}, 403, "PUT")
    request(a, path + "/roles", {"roles": ["analyst"]}, 200, "PUT")
    assert not next(u for u in request(scoped, "/users") if u["id"] == row["id"])[
        "can_manage"
    ]
    request(scoped, path + "/active", {"active": False}, 403, "PUT")
    request(scoped, path + "/reset-password", {"password": raw}, 403)
    request(a, path + "/roles", {"roles": []}, 200, "PUT")
    a.headers["X-Project"] = "PR-024"
    request(a, path + "/active", {"active": False}, 200, "PUT")
    request(a, path + "/reset-password", {"password": raw}, 409)
    request(a, path + "/roles", {"roles": []}, 200, "PUT")
    print(
        "PASS create, duplicate login, self-management prohibited, permissions across two projects, no credentials in responses"
    )


if __name__ == "__main__":
    run()
