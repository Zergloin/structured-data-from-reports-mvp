"""Read-only API integration checks against the isolated QA or showcase profile."""

import os
from datetime import datetime, timedelta
from urllib.parse import urlencode

from tests.scenario import client, request


def journal(admin, **params):
    return request(admin, "/admin/audit?" + urlencode(params))


def run():
    demo = os.getenv("SEED_PROFILE") == "demo"
    assert os.getenv("SEED_PROFILE") == "test" or (
        demo and os.getenv("ORIGIN") == "https://127.0.0.1:8443"
    )
    admin, operator, expert = map(client, ["admin", "operator", "expert"])
    assert request(admin, "/auth/me")["mode"] == "demo"
    for user in [operator, expert, client("consumer"), client("analyst")]:
        request(user, "/admin/audit", status=403)
    result = journal(admin, size=5)
    assert len(result["items"]) == 5 and result["total"] > 5
    assert "auth.login" not in result["actions"]
    assert not {e["id"] for e in result["items"]}.intersection(
        e["id"] for e in journal(admin, size=5, page=2)["items"]
    )
    access = journal(admin, employee="operator", action="role.bootstrap")
    assert access["total"] and all(
        e["subject"] == "operator" and e["action"] == "role.bootstrap"
        for e in access["items"]
    )
    event = result["items"][0]
    start = datetime.fromisoformat(event["created_at"])
    end = start + timedelta(seconds=1)
    assert event in journal(admin, start=start, end=end)["items"]
    assert event not in journal(admin, end=start)["items"]
    request(admin, "/admin/audit?" + urlencode(dict(start=end, end=start)), status=422)
    request(admin, "/admin/audit?size=101", status=422)
    allowed = {
        "id",
        "created_at",
        "actor",
        "subject",
        "action",
        "object_type",
        "object_id",
        "outcome",
        "kind",
        "attempt",
        "revision",
        "format",
        "previous",
        "roles",
        "initial_role",
        "job_id",
    }
    ids = set()
    for page in range(1, (result["total"] + 99) // 100 + 1):
        for e in journal(admin, size=100, page=page)["items"]:
            assert set(e) <= allowed
            assert e["id"] not in ids
            ids.add(e["id"])
    assert len(ids) == result["total"]
    print(
        "PASS audit authorization, projection, pagination, subject, dates and validation"
    )
    if not demo:
        admin.headers["X-Project"] = "PR-025"
        other = journal(admin, size=100)
        assert other["total"] and not ids.intersection(e["id"] for e in other["items"])
        scoped = client("admin_analyst")
        journal(scoped)
        scoped.headers["X-Project"] = "PR-025"
        request(scoped, "/admin/audit", status=403)
        print("PASS cross-project isolation")
        return
    demo_user = client("report_demo")
    docs = request(demo_user, "/documents")
    versions = {
        d["version_no"]: "/documents/" + d["id"] + "/flow"
        for d in docs
        if d["title"] == "Сводный отчёт по испытаниям и миграции.docx"
    }
    older = request(demo_user, versions[1])
    assert [e["action"] for e in older["events"]] == ["document.register"]
    assert older["exports"] == []
    path = versions[2]
    request(admin, path, status=403)
    flow = request(demo_user, path)
    timeline = flow["events"]
    fields = [e["field_title"] for e in timeline if e["action"] == "draft.decisions"]
    assert len(set(fields)) > 1
    times = [datetime.fromisoformat(e["created_at"]) for e in timeline]
    assert times == sorted(times)
    assert {d["review_status"] for d in flow["drafts"]} == {
        "awaiting_review",
        "confirmed",
        "rejected",
    }
    assert len(flow["accepted"]) == 1 and flow["accepted"][0]["version_no"] == 3
    versions = [flow["accepted"][0]["id"]]
    assert flow["exports"][0]["versions"] == versions
    assert (
        next(e for e in timeline if e["action"] == "export.create")["versions"]
        == versions
    )
    assert [e["outcome"] for e in timeline if e["action"] == "delivery.result"][:2] == [
        "unknown",
        "accepted",
    ]
    for user in (operator, expert):
        subset = request(user, path)
        assert "exports" not in subset and "accepted" not in subset
        for e in subset["events"]:
            assert not {"export_id", "version_no", "versions"} & e.keys()
            if user is operator:
                assert not {"actor", "decision", "revision", "field_title"} & e.keys()
    print(
        "PASS separate originals, decisions, exact snapshot selection, delivery, redaction"
    )


if __name__ == "__main__":
    run()
