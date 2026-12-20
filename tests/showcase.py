"""Reproducible walkthrough for the isolated interactive site only."""

import os

from tests import sample_data
from tests.scenario import client, request, poll


def run():
    if (os.getenv("SEED_PROFILE"), os.getenv("ORIGIN")) != (
        "demo",
        "https://127.0.0.1:8443",
    ):
        raise RuntimeError("Используйте deploy/qa.sh --demo")
    a, o, x, c = map(client, ("analyst", "operator", "expert", "consumer"))
    config = request(o, "/auth/me")
    if config["mode"] != "demo" or config["analytics"] != "lost":
        raise RuntimeError("Нужна имитация модели и доставки")
    last = sample_data.run()
    poll(o, "/jobs/" + last, lambda j: j["status"] == "succeeded")
    for path, code, name in [
        ("work-items", "WP-31", "Приёмочные испытания"),
        ("performers", "EMP-31", "Отдел контроля качества"),
    ]:
        request(
            a,
            "/projects/PR-024/" + path,
            dict(id=code, name=name),
            201,
            key="show-" + code,
        )
    schema = next(s["id"] for s in request(a, "/schemas") if s["version_no"] == 1)
    selection = []
    for key, title, month, work, person, tasks, hours, action in [
        (
            "access",
            "Настройка прав доступа",
            "2026-07",
            "WP-17",
            "EMP-07",
            13,
            36,
            "export",
        ),
        (
            "hold",
            "Ожидание тестового стенда",
            "2026-08",
            "WP-31",
            "EMP-31",
            0,
            0,
            "export",
        ),
        (
            "pilot",
            "Первый цикл испытаний",
            "2026-09",
            "WP-31",
            "EMP-31",
            16,
            48,
            "accept",
        ),
        (
            "final",
            "Итоги испытаний с учётом повторных проверок",
            "2026-09",
            "WP-31",
            "EMP-31",
            18,
            54,
            "export",
        ),
        (
            "plan",
            "План испытаний на ноябрь",
            "2026-11",
            "WP-31",
            "EMP-31",
            10,
            30,
            "reject",
        ),
        (
            "repeat",
            "Регрессионное тестирование",
            "2026-10",
            "WP-31",
            "EMP-31",
            14,
            42,
            "review",
        ),
    ]:
        key = "show-" + key
        facts = [f"{tasks} задач", f"{hours} ч"]
        verb = "Планируется выполнить" if action == "reject" else "Выполнено"
        text = (
            f"{title}. Проект PR-024, период {month}. Работа {work}, исполнитель {person}. "
            f"{verb} {facts[0]}. Трудозатраты за месяц — {facts[1]}."
        )
        doc = request(
            o,
            "/documents",
            status=201,
            method="POST",
            key=key,
            files={
                "file": (title + ".docx", sample_data.docx(text)),
                "period": (None, month),
            },
        )
        job = request(
            o,
            "/jobs",
            dict(
                document_version_id=doc["document_version_id"], schema_version_id=schema
            ),
            202,
            key=key,
        )
        done = poll(o, "/jobs/" + job["job_id"], lambda j: j["status"] == "succeeded")
        path = "/drafts/" + done["result"]["draft_ids"][0]
        d = request(x, path)
        if action == "reject":
            if d["review_status"] == "awaiting_review" and d["revision"] == 1:
                request(
                    x,
                    path + "/reject",
                    dict(reason="Указан план вместо фактических результатов"),
                    n=1,
                    key=key,
                )
            continue
        values = dict(completed_tasks=tasks, labor_hours=hours)
        fragment = d["sources"]["completed_tasks"]["fragment_id"]
        sources = {
            k: dict(fragment_id=fragment, quote=q) for k, q in zip(values, facts)
        }
        if d["revision"] == 1 and d["review_status"] == "awaiting_review":
            assert d["values"]["completed_tasks"] == tasks and not d["decisions"]
            request(
                x,
                path,
                dict(
                    entity_key=d["entity_key"],
                    values=values,
                    sources=sources,
                    reason="Сверены трудозатраты и точные цитаты отчёта",
                ),
                method="PATCH",
                n=1,
            )
            d = request(x, path)
        if d["revision"] != 2 or d["values"] != values or d["sources"] != sources:
            raise RuntimeError(
                "Демонстрационный черновик изменён, остановка без перезаписи"
            )
        for field in values:
            if action == "review" and field == "labor_hours":
                break
            if d["review_status"] == "awaiting_review" and field not in d["decisions"]:
                request(
                    x,
                    path + "/decisions",
                    dict(field_id=field, decision="supported"),
                    201,
                    n=2,
                    key=key + field,
                )
        if action != "review":
            version = request(x, path + "/confirm", {}, 201, key=key, n=2)
            if action == "export":
                selection.append(version["record_version_id"])
    export = request(
        c, "/exports", dict(record_version_ids=selection), 202, key="show-export"
    )
    path = "/exports/" + export["export_id"]
    snapshot = poll(c, path, lambda e: e["status"] == "ready" and not e["busy"])
    if not snapshot["outcome"]:
        request(c, path + "/deliveries", {}, 202, key="show-delivery")
        snapshot = poll(c, path, lambda e: not e["busy"])
    assert len(snapshot["attempts"]) == 1
    print(
        "PASS showcase",
        len(request(c, "/records")),
        "records, delivery",
        snapshot["outcome"],
    )


if __name__ == "__main__":
    run()
