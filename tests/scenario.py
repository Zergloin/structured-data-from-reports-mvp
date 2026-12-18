import os
import uuid
import io
import time
import concurrent.futures as cf
import httpx
from docx import Document

BASE = "https://web_app/api"


def request(c, path, data=None, status=200, method=None, key=None, n=None, **kw):
    h = {"Idempotency-Key": key or str(uuid.uuid4())}
    if n:
        h["If-Match"] = str(n)
    r = c.request(
        method or ("POST" if data is not None else "GET"),
        path,
        json=data,
        headers=h,
        **kw,
    )
    if r.status_code != status:
        print(path, r.status_code, r.text[:500])
        raise AssertionError(status)
    if status >= 400:
        assert {"field_errors", "code", "message", "trace_id"} <= r.json().keys()
    return (
        r.json()
        if r.headers.get("content-type", "").startswith("application/json")
        else r.content
    )


def client(role):
    c = httpx.Client(
        base_url=BASE,
        verify=False,
        timeout=60,
        headers={
            "Origin": os.environ["ORIGIN"].removesuffix(":443"),
            "X-Project": "PR-024",
        },
    )
    c.headers["X-CSRF-Token"] = request(
        c, "/auth/login", dict(login=role, password=os.environ["DEMO_PASSWORD"])
    )["csrf"]
    return c


def poll(c, path, test):
    for _ in range(90):
        row = request(c, path)
        if test(row):
            return row
        if row.get("status") == "failed":
            raise AssertionError(row.get("result"))
        time.sleep(1)
    raise AssertionError(row.get("status"))


def sample(text=None):
    doc = Document()
    doc.add_paragraph(
        text
        or "В сентябре по проекту PR-024, работа WP-17, исполнитель EMP-07 завершил 12 задач. На октябрь запланировано 4 задачи."
    )
    f = io.BytesIO()
    doc.save(f)
    return f.getvalue()


def upload(c, b, month="2026-09", doc=None):
    return request(
        c,
        "/documents",
        status=201,
        method="POST",
        files={
            "file": ("report.docx", b),
            "period": (None, month),
            **({"document_id": (None, doc)} if doc else {}),
        },
    )


def run():
    assert os.getenv("SEED_PROFILE") == "test", "Use bash deploy/qa.sh suite"
    a, o, x, b, admin = map(
        client, ["analyst", "operator", "expert", "consumer", "admin"]
    )
    assert request(o, "/auth/me")["mode"] == "demo", "Тест требует MODEL_MODE=demo"
    guest = client("guest")
    request(guest, "/records", status=403)
    request(admin, "/records", status=403)
    request(a, "/exports", status=403)
    s = request(a, "/schemas")[0]
    sp = "/schemas/" + s["id"]
    request(a, sp + "/publish", {}, 422)
    request(
        a, sp, {"fields": s["definition"]["fields"] * 26}, 422, "PATCH", n=s["revision"]
    )
    request(a, sp + "/publish", {}, 201, n=s["revision"])
    request(a, sp, {"fields": []}, 409, "PATCH", n=s["revision"])
    print("PASS scope, roles, If-Match, 51+, published")
    before = len(request(o, "/jobs"))
    doc = upload(o, sample())
    second = upload(
        o,
        sample("PR-024 WP-17 EMP-07 завершил 10 задач."),
        "2026-08",
        doc["document_id"],
    )
    assert second["version_no"] == 2 and len(request(o, "/jobs")) == before
    print("PASS DOCX Docling S3 versions, no implicit job")

    def start(v):
        body = dict(
            document_version_id=v["document_version_id"], schema_version_id=s["id"]
        )
        key = uuid.uuid4().hex
        result = request(o, "/jobs", body, 202, key=key)
        assert result == request(o, "/jobs", body, 202, key=key)
        request(o, "/jobs", dict(body, group_size=1), 409, key=key)
        j = poll(
            o, "/jobs/" + result["job_id"], lambda row: row["status"] == "succeeded"
        )
        assert j["done"] == j["total"]
        return "/drafts/" + j["result"]["draft_ids"][0]

    path = start(doc)
    print("PASS Celery outbox, lease, checkpoint")

    def check(path, edit):
        d = request(x, path)
        edit_data = {k: d[k] for k in ("entity_key", "values", "sources")}
        edit_data["reason"] = "Сверка с фактом"
        request(admin, path + "/confirm", {}, 403, n=1)
        request(x, path + "/confirm", {}, 422)
        request(x, path + "/confirm", {}, 422, n=1)
        n = 1
        if edit:
            assert d["values"] == {"labor_hours": None, "completed_tasks": 4}
            edit_data["values"]["completed_tasks"] = 12
            bad = dict(edit_data["entity_key"], project_id="PR-025")
            request(x, path, dict(edit_data, entity_key=bad), 422, "PATCH", n=1)
            request(x, path, edit_data, 200, "PATCH", n=1)
            request(x, path, edit_data, 409, "PATCH", n=1)
            assert request(x, path)["values"]["completed_tasks"] == 12
            n = 2
        for k, decision in [
            ("completed_tasks", "supported"),
            ("labor_hours", "missing_verified"),
        ]:
            request(
                x, path + "/decisions", dict(field_id=k, decision=decision), 201, n=n
            )
        key = uuid.uuid4().hex

        def confirm(_):
            return request(x, path + "/confirm", {}, 201, key=key, n=n)

        with cf.ThreadPoolExecutor(2) as pool:
            r1, r2 = pool.map(confirm, [1, 2])
        assert r1 == r2
        assert (
            request(x, path + "/confirm", {}, 409, n=n)["code"]
            == "draft_already_confirmed"
        )
        request(x, path + "/confirm", {}, 409, key=key, n=n + 1)
        return r1

    r = check(path, True)
    other = check(start(second), False)
    print("PASS 403, 422, 409, PATCH, reopen, missing, concurrent confirm, idempotency")
    ids = dict(record_version_ids=[r["record_version_id"], other["record_version_id"]])
    assert any(f["status"] == "Различаются" for f in request(a, "/comparisons", ids))
    key = uuid.uuid4().hex
    with cf.ThreadPoolExecutor(2) as pool:
        e, f = pool.map(lambda _: request(b, "/exports", ids, 202, key=key), [1, 2])
    assert e == f
    ep = "/exports/" + e["export_id"]
    poll(b, ep, lambda r: r["status"] == "ready")
    raw = request(b, ep + "/file?format=json")
    assert raw["records"][0]["values"]["completed_tasks"] == 12
    check(start(doc), True)
    assert request(b, ep + "/file?format=json") == raw
    assert len(request(b, "/records/" + r["record_id"] + "/versions")) >= 2
    print("PASS history, comparison, parallel fixed export, CSV/JSON")
    request(b, ep + "/deliveries", {}, 202)
    poll(b, ep, lambda r: r["outcome"] == "unknown")
    assert "completed_tasks" in request(b, ep + "/file").decode()
    request(b, "/records")
    token = b.cookies.get("iso")
    request(b, "/auth/logout", {})
    b.cookies.set("iso", token)
    request(b, "/records", status=401)
    b = client("consumer")
    assert request(b, ep)["outcome"] == "unknown"
    request(b, ep + "/deliveries", {}, 409)
    request(b, ep + "/reconcile", {}, 202)
    poll(b, ep, lambda r: r["outcome"] == "accepted")
    print(
        "PASS lost simulation, logout/revoke, unknown after CSV, blocked retry and reconciliation"
    )


if __name__ == "__main__":
    run()
