"""Two schema generations, one multi-key report. All changes through public API."""

import os
import sys
from tests.scenario import client, request, poll
from tests.sample_data import docx


def run(prepare=False):
    if (os.getenv("ORIGIN"), os.getenv("SEED_PROFILE")) != (
        "https://127.0.0.1:8443",
        "demo",
    ):
        raise RuntimeError("Только для deploy/qa.sh --demo")
    a, o, x, c, admin = map(
        client, ["analyst", "operator", "expert", "consumer", "admin"]
    )
    auth = request(o, "/auth/me")
    assert auth["mode"] == "demo" and auth["analytics"] == "lost"
    versions = request(a, "/schemas")
    first = next(
        v for v in versions if v["version_no"] == 1 and v["status"] == "published"
    )
    second = next(v for v in versions if v["version_no"] == 2)
    original = first["definition"]["fields"]
    fields = [dict(f) for f in original]
    hours = next(f for f in fields if f["field_id"] == "labor_hours")
    hours.update(
        unit="чел.-ч",
        field_version=2,
        description="Фактические трудозатраты команды с учётом повторных проверок.",
    )
    for key, title, datatype, description in [
        (
            "protocol_signed",
            "Протокол подписан",
            "boolean",
            "Отметка о подписании протокола.",
        ),
        (
            "protocol_date",
            "Дата протокола",
            "date",
            "Дата подписания протокола в формате ГГГГ-ММ-ДД.",
        ),
    ]:
        fields.append(
            dict(
                field_id=key,
                title=title,
                description=description,
                datatype=datatype,
                required=False,
                field_version=1,
                minimum=None,
                unit=None,
                precision=None,
            )
        )
    path = "/schemas/" + second["id"]
    if second["status"] == "draft" and second["definition"]["fields"] == original:
        request(a, path, dict(fields=fields), method="PATCH", n=second["revision"])
        second = next(v for v in request(a, "/schemas") if v["version_no"] == 2)
    if second["definition"]["fields"] != fields:
        raise RuntimeError("Схема 2 уже менялась. Сохранены имеющиеся определения.")
    if prepare:
        print("PASS prepared schema", second["status"])
        return
    if second["status"] == "draft":
        request(a, path + "/publish", {}, 201, n=second["revision"], key="flow-publish")
    request(a, path, dict(fields=fields), 409, method="PATCH", n=second["revision"])
    assert next(v for v in request(a, "/schemas") if v["id"] == first["id"]) == first
    title = "Сводный отчёт по испытаниям и миграции.docx"

    def register(text, key, doc=None):
        files = {"file": (title, docx(text)), "period": (None, "2026-09")}
        if doc:
            files["document_id"] = (None, doc)
        return request(o, "/documents", status=201, method="POST", files=files, key=key)

    text = (
        "PR-024 2026-09 WP-31 EMP-31. Завершено 22 задачи. На октябрь запланировано 4 задачи. Затрачено 60 чел.-ч. Протокол подписан 2026-09-30."
        "\nPR-024 2026-09 WP-22 EMP-14. Запланировано 9 задач по проверке архива."
        "\nPR-024 2026-09 WP-17 EMP-07. Выполнено 0 задач. Проверка настроек продолжается."
    )
    old = register(
        "Предварительный сводный отчёт по испытаниям и миграции.", "flow-first"
    )
    doc = register(text, "flow-second", old["document_id"])["document_version_id"]
    flow = "/documents/" + doc + "/flow"
    assert not request(o, "/documents/" + old["document_version_id"] + "/flow")["runs"]
    for user in [admin, c, a]:
        request(user, flow, status=403)
    body = dict(document_version_id=doc, schema_version_id=second["id"])
    j = request(o, "/jobs", body, 202, key="flow-job")
    job = poll(o, "/jobs/" + j["job_id"], lambda j: j["status"] == "succeeded")
    assert job["title"] == title and len(job["result"]["draft_ids"]) == 3
    assert "title" not in request(admin, "/jobs/" + job["id"])
    drafts = [request(x, "/drafts/" + i) for i in job["result"]["draft_ids"]]
    by_work = {d["entity_key"]["work_item_id"]: d for d in drafts}
    assert by_work["WP-17"]["values"]["completed_tasks"] == 0
    d = by_work["WP-31"]
    path = "/drafts/" + d["id"]
    values = dict(
        completed_tasks=22,
        labor_hours=60,
        protocol_signed=True,
        protocol_date="2026-09-30",
    )
    if d["revision"] == 1 and d["review_status"] == "awaiting_review":
        assert (
            d["values"]
            == dict(
                completed_tasks=4,
                labor_hours=None,
                protocol_signed=None,
                protocol_date=None,
            )
            and not d["decisions"]
        )
        fid = d["sources"]["completed_tasks"]["fragment_id"]
        sources = {
            k: dict(fragment_id=fid, quote=q)
            for k, q in zip(
                values,
                ["Завершено 22 задачи", "60 чел.-ч", "Протокол подписан", "2026-09-30"],
            )
        }
        request(
            x,
            path,
            dict(
                entity_key=d["entity_key"],
                values=values,
                sources=sources,
                reason="Отделён план октября от факта за сентябрь. Трудозатраты, подпись и дата внесены экспертом по тексту отчёта.",
            ),
            method="PATCH",
            n=1,
        )
        d = request(x, path)
    assert d["revision"] == 2 and d["values"] == values
    if d["review_status"] == "awaiting_review":
        for k in values:
            if k not in d["decisions"]:
                request(
                    x,
                    path + "/decisions",
                    dict(field_id=k, decision="supported"),
                    201,
                    n=2,
                    key="flow-confirm-" + k,
                )
    result = request(x, path + "/confirm", {}, 201, n=2, key="flow-accept")
    rejected = by_work["WP-22"]
    if rejected["review_status"] == "awaiting_review" and rejected["revision"] == 1:
        request(
            x,
            "/drafts/" + rejected["id"] + "/reject",
            dict(reason="В отчёте приведён только план миграции."),
            n=1,
            key="flow-reject",
        )
    operator = request(o, flow)
    assert "accepted" not in operator and all(
        "entity_key" not in draft for draft in operator["drafts"]
    )
    assert sorted(d["review_status"] for d in operator["drafts"]) == [
        "awaiting_review",
        "confirmed",
        "rejected",
    ]
    assert (
        request(client("report_demo"), flow)["accepted"][0]["id"]
        == result["record_version_id"]
    )
    history = request(c, "/records/" + result["record_id"] + "/versions")
    current = next(v for v in history if v["id"] == result["record_version_id"])
    prior = next(v for v in history if v["version_no"] == 2)
    assert (
        current["accepted_login"] == "expert"
        and current["values"] == values
        and current["proposals"]["completed_tasks"] == [4]
    )
    assert current["edits"][0]["values"]["completed_tasks"] == dict(before=4, after=22)
    assert prior["values"] == dict(completed_tasks=18, labor_hours=54)
    selection = dict(record_version_ids=[prior["id"], current["id"]])
    comparison = {r["field_id"]: r for r in request(c, "/comparisons", selection)}
    assert (
        float(comparison["completed_tasks"]["delta"]) == 4
        and "percent" in comparison["completed_tasks"]
    )
    assert (
        "delta" not in comparison["labor_hours"]
        and "Несопоставимо · версия смысла, единица измерения, определение"
        in comparison["labor_hours"]["status"]
    )
    assert comparison["protocol_date"]["status"] == "Нет определения"
    request(c, "/comparisons", dict(record_version_ids=[v["id"] for v in history]))
    export = request(c, "/exports", selection, 202, key="flow-export")
    ep = "/exports/" + export["export_id"]
    snapshot = poll(c, ep, lambda e: e["status"] == "ready" and not e["busy"])
    assert [r["id"] for r in snapshot["records"]] == selection["record_version_ids"]
    if not snapshot["outcome"]:
        request(c, ep + "/deliveries", {}, 202, key="flow-deliver")
        snapshot = poll(c, ep, lambda e: not e["busy"])
    if snapshot["outcome"] == "unknown":
        request(c, ep + "/deliveries", {}, 409)
        request(c, ep + "/reconcile", {}, 202, key="flow-reconcile")
        snapshot = poll(c, ep, lambda e: not e["busy"])
    assert (
        snapshot["outcome"] == "accepted"
        and len(snapshot["timeline"]) == 2
        and snapshot["attempts"][0]["receipt"]
    )
    print(
        "PASS 3 drafts, 4 types, schema 1 and 2, candidate 4 -> edit 22 -> accepted 22, delivery unknown -> accepted, fixed version IDs, role scopes"
    )


if __name__ == "__main__":
    run("--prepare" in sys.argv)
