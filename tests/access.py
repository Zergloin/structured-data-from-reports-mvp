import os
from tests.scenario import client, request
import uuid


def main():
    assert os.getenv("SEED_PROFILE") == "test"
    admin = client("admin")
    consumer = client("consumer")
    user = next(x for x in request(admin, "/users") if x["login"] == "consumer")
    assert user["roles"] == ["consumer"], "Only for a fresh demo project"
    url = "/users/" + user["id"] + "/roles"
    try:
        request(admin, url, dict(roles=[]), method="PUT")
        request(consumer, "/records", status=403)
        consumer.headers["X-Project"] = "PR-025"
        request(consumer, "/records")
    finally:
        request(admin, url, dict(roles=["consumer"]), method="PUT")
    consumer.headers["X-Project"] = "PR-024"
    request(consumer, "/records")
    print("PASS project-specific revoke and restore within active sessions")
    req = "/system/" + str(uuid.uuid4()) + "/claim"
    request(consumer, req, {}, 401)
    consumer.headers["Origin"] = "https://example.invalid"
    request(consumer, "/auth/logout", {}, 403)
    consumer.headers.pop("X-CSRF-Token")
    consumer.headers["Origin"] = admin.headers["Origin"]
    request(consumer, "/auth/logout", {}, 403)
    print("PASS service token, Origin and CSRF")
    a = client("analyst")
    base = "/projects/PR-024/work-items"
    data = {"id": "TEST-" + uuid.uuid4().hex[:8], "name": "Тест управления"}
    key = uuid.uuid4().hex
    row = request(a, base, data, 201, key=key)
    assert row == request(a, base, data, 201, key=key)
    request(a, base + "/" + data["id"], {"active": False}, 422, "PATCH")
    request(a, base + "/" + data["id"], {"active": False}, 200, "PATCH", n=1)
    request(a, base + "/" + data["id"], {"active": True}, 409, "PATCH", n=1)
    print("PASS catalog code, replay and revision conflict")
    for service in ("database", "rabbit", "files"):
        assert request(admin, "/integrations/" + service + "/test", {})["ok"]
    print("PASS PostgreSQL, RabbitMQ and Garage probes")


if __name__ == "__main__":
    main()
