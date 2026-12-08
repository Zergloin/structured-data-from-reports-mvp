"""One real LiteLLM request for synthetic DOCX. No external delivery."""

from io import BytesIO
import sys
import time
from docx import Document
from tests.scenario import client, request, poll


def run(model=None):
    operator, expert, consumer = map(client, ("operator", "expert", "consumer"))
    me = request(operator, "/auth/me")
    assert me["mode"] == "real" and me["models"]
    alias = model or me["models"][0]
    assert alias in me["models"]
    print("real LiteLLM", alias, "synthetic input")
    schema = next(
        s
        for s in request(operator, "/schemas")
        if s["status"] == "published"
        and set(s["definition"]["properties"]) == {"completed_tasks", "labor_hours"}
    )
    doc = Document()
    lines = [
        "Ноябрь 2026 года. Проект PR-024, работа WP-17, исполнитель EMP-07.",
        "За отчётный месяц фактически завершено 17 задач.",
        "Трудозатраты составили 32,5 часа.",
        "На декабрь запланировано 9 задач и 20 часов работы.",
    ]
    for text in lines:
        doc.add_paragraph(text)
    buf = BytesIO()
    doc.save(buf)
    v = request(
        operator,
        "/documents",
        status=201,
        method="POST",
        files={
            "file": ("Проверка LiteLLM.docx", buf.getvalue()),
            "period": (None, "2026-11"),
        },
    )
    body = dict(
        document_version_id=v["document_version_id"], schema_version_id=schema["id"]
    )
    request(operator, "/jobs", dict(body, model="not-allowed"), 422)
    if model:
        body["model"] = model
    started = time.monotonic()
    j = request(operator, "/jobs", body, 202)
    print("job", j["job_id"])
    row = poll(operator, "/jobs/" + j["job_id"], lambda r: r["status"] == "succeeded")
    print(
        "seconds",
        round(time.monotonic() - started, 1),
        "units",
        row["done"],
        row["total"],
    )
    assert (
        row["model"] == alias
        and row["mode"] == "real"
        and row["done"] == row["total"] == 1
    )
    assert not row["result"]["unresolved"] and len(row["result"]["draft_ids"]) == 1
    path = "/drafts/" + row["result"]["draft_ids"][0]
    draft = request(expert, path)
    print(path, draft["values"])
    assert draft["values"] == dict(completed_tasks=17, labor_hours=32.5)
    assert draft["entity_key"] == dict(
        project_id="PR-024",
        period="2026-11",
        work_item_id="WP-17",
        performer_id="EMP-07",
    )
    assert draft["model"] == alias and draft["review_status"] == "awaiting_review"
    for field, n in (("completed_tasks", 1), ("labor_hours", 2)):
        src = draft["sources"][field]
        fragment = request(
            expert,
            "/documents/"
            + v["document_version_id"]
            + "/fragments/"
            + src["fragment_id"],
        )
        assert src["quote"] in fragment["text"] == lines[n]
        print("PASS", field, src["quote"])
    if model:
        print("PASS explicit model, draft left for manual review")
        return
    for field in draft["values"]:
        request(
            expert,
            path + "/decisions",
            dict(field_id=field, decision="supported"),
            201,
            n=1,
        )
    result = request(expert, path + "/confirm", {}, 201, n=1)
    snapshot = request(
        consumer,
        "/exports",
        dict(record_version_ids=[result["record_version_id"]]),
        202,
    )
    ep = "/exports/" + snapshot["export_id"]
    poll(consumer, ep, lambda r: r["status"] == "ready")
    record = request(consumer, ep + "/file?format=json")["records"][0]
    assert record["values"] == draft["values"]
    assert "32.5" in request(consumer, ep + "/file").decode("utf-8-sig")
    print("PASS default model, decisions, registry, JSON and CSV", ep)


if __name__ == "__main__":
    run(*sys.argv[1:])
