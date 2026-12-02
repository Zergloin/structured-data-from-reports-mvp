"""Integration tests for the isolated two-project installation."""

import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from tests.scenario import client, request, poll
from tests.sample_data import run as seed


def run():
    assert os.getenv("SEED_PROFILE") == "test"
    a, o, x, c, admin = map(
        client, ["analyst", "operator", "expert", "consumer", "admin"]
    )
    assert request(a, "/auth/me")["mode"] == "demo"
    poll(o, "/jobs/" + seed(), lambda j: j["status"] == "succeeded")
    base = "/projects/PR-024/work-items"
    before = [
        request(o, "/documents"),
        request(a, "/overview"),
        request(a, base),
        request(a, "/performers"),
    ]
    seed()
    assert before == [
        request(o, "/documents"),
        request(a, "/overview"),
        request(a, base),
        request(a, "/performers"),
    ]
    print("PASS sample replay")
    for user in [a, o, x, c, admin]:
        overview = request(user, "/overview")
        assert ("records" in overview) == (user in (a, c))
        assert ("members" in overview) == (user is admin)
        assert ("queue" in overview) == (user is x)
        assert ("snapshots" in overview) == (user is c)
    assert request(o, "/overview")["pending"] >= 1
    assert request(a, "/overview")["records"] == len(request(a, "/records"))
    assert request(x, "/overview")["waiting_review"] == sum(
        d["review_status"] == "awaiting_review" for d in request(x, "/drafts")
    )
    print("PASS role scoped overview")
    request(admin, base, status=403)
    request(o, base, {"name": "Нельзя"}, 403)
    request(o, "/projects/PR-024/performers", {"name": "Нельзя"}, 403)
    request(o, "/projects/PR-025/work-items", status=403)
    request(c, base + "/WP-21", {"name": "Нельзя"}, 403, "PATCH", n=1)
    assert all(v["active"] for v in request(o, "/performers"))
    assert "drafts" not in request(c, base + "/WP-21")
    assert "results" not in request(o, base + "/WP-21")
    expert_card = request(x, base + "/WP-21")
    assert "results" not in expert_card
    assert all("record_id" not in d for d in expert_card["drafts"])
    print("PASS catalog rights")
    for args in (
        {"name": " "},
        {"id": "123", "name": "Работа"},
        {"id": "WP-17", "name": "Повтор"},
    ):
        assert request(a, base, args, 422)["field_errors"]
    keys = [str(uuid4()) for _ in range(5)]

    def create(k):
        return request(a, base, {"name": "Контроль конкурентного создания"}, 201, key=k)

    with ThreadPoolExecutor(5) as pool:
        ids = [v["id"] for v in pool.map(create, keys + keys)]
    assert len(set(ids)) == 5 and ids[:5] == ids[5:]
    request(a, base, {"name": "Изменено"}, 409, key=keys[0])
    path = base + "/" + ids[0]
    request(a, path, {"name": "Уточнение"}, 200, "PATCH", n=1)
    request(a, path, {"name": "Конфликт"}, 409, "PATCH", n=1)
    assert request(a, path)["name"] == "Уточнение"
    for w in request(a, base):
        if (
            w["name"] in ("Контроль конкурентного создания", "Уточнение")
            and w["active"]
        ):
            request(
                a,
                base + "/" + w["id"],
                {"active": False},
                200,
                "PATCH",
                n=w["revision"],
            )
    print("PASS concurrent codes, validation, replay, If-Match")
    card = request(a, base + "/WP-21")
    assert len(card["results"]) >= 2 and len(card["drafts"]) >= 2
    assert all("draft_id" not in v for v in card["results"])
    assert {
        (d["record_id"], d["version_no"])
        for d in card["drafts"]
        if d["review_status"] == "confirmed"
    } == {(v["id"], v["version_no"]) for v in card["results"]}
    print("PASS work card links only when both sections are visible")
    r = card["revision"]
    request(
        a,
        base + "/WP-21",
        dict(active=False, name="Обучение команд"),
        200,
        "PATCH",
        n=r,
    )
    assert not any(w["id"] == "WP-21" for w in request(o, base))
    assert request(c, base + "/WP-21")["results"] == card["results"]
    assert request(c, "/records?work=WP-21&performer=EMP-12")
    request(
        a, base + "/WP-21", dict(active=True, name=card["name"]), 200, "PATCH", n=r + 1
    )
    assert request(a, base + "/WP-21")["results"] == card["results"]
    a.headers["X-Project"] = "PR-025"
    assert not request(a, "/records")
    request(a, "/projects/PR-025/work-items/WP-21", status=404)
    assert (
        next(t for t in request(a, "/performers") if t["id"] == "EMP-12")["active"]
        is None
    )
    print("PASS history and independent access in second project")


if __name__ == "__main__":
    run()
