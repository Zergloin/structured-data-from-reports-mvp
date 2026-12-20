"""Read-only authenticated checks, run on the isolated test and demo profiles."""

import os
from tests.scenario import client, request


def run():
    assert os.getenv("SEED_PROFILE") in ("test", "demo")
    a, o, x, c = map(client, ["admin", "operator", "expert", "consumer"])
    assert request(a, "/auth/me")["mode"] == "demo"
    extraction = request(a, "/admin/jobs?kind=extraction&filter=succeeded")["items"][0]
    i = extraction["id"]
    path = "/jobs/" + i
    j = request(a, path)
    assert not j["can_retry"] and "title" not in j and "drafts" not in j
    assert not {"config", "tries", "lease_token", "original"} & j.keys()
    assert set(j["result"]) == {"draft_count", "unresolved_count"}
    assert j["initiator"] and len(j["units"]) == j["done"] == j["total"] > 0
    assert all(t["done"] and t["tries"] for t in j["units"])
    assert (
        j["schema_no"]
        and j["attempts"][-1]["finished_at"]
        and j["attempts"][-1]["started_at"]
    )
    for user in [o, x]:
        detail = request(user, path)
        assert (
            not detail["can_retry"]
            and detail["original"]["version_no"]
            and detail["title"]
        )
        assert {d["id"] for d in detail["drafts"]} == set(detail["result"]["draft_ids"])
        assert "initiator" not in detail
        request(user, path + "/retry", {}, 403)
    request(c, path, status=403)
    events = request(a, "/admin/audit?job_id=" + i)
    assert events["total"] >= 3 and all(e["job_id"] == i for e in events["items"])
    for kind in ("export", "reconcile", "delivery"):
        k = request(a, "/admin/jobs?kind=" + kind)["items"][0]["id"]
        target = "/jobs/" + k
        row = request(a, target)
        assert row["snapshot"]["id"] and not row["can_retry"]
        assert "records" not in row["snapshot"]
        request(o, target, status=404)
        request(x, target, status=404)
    if os.getenv("SEED_PROFILE") == "test":
        a.headers["X-Project"] = "PR-025"
        request(a, path, status=404)
        assert request(a, "/admin/audit?job_id=" + i)["total"] == 0
        print("PASS foreign project denied")
    print(
        "PASS job permissions, progress, attempt times, drafts, scope, snapshot and audit"
    )


if __name__ == "__main__":
    run()
