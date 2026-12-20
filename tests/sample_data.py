"""Opt-in synthetic data for a demo installation, never calls a real model."""

from io import BytesIO
from zipfile import ZipFile
from tests.scenario import client, request, poll, sample


def docx(text):
    # Stable archive timestamps keep document hashes identical on retries.
    buf = BytesIO()
    with ZipFile(BytesIO(sample(text))) as src, ZipFile(buf, "w") as dst:
        for info in src.infolist():
            info.date_time = (2026, 1, 1, 0, 0, 0)
            dst.writestr(info, src.read(info.filename))
    return buf.getvalue()


def run():
    a, o, x = map(client, ("analyst", "operator", "expert"))
    if request(o, "/auth/me")["mode"] != "demo":
        raise RuntimeError("Набор загружается только в демонстрационный профиль")
    base = "/projects/PR-024/"
    for code, name in [
        ("WP-21", "Обучение сотрудников"),
        ("WP-22", "Перенос данных"),
        ("WP-SUPPORT", "Сопровождение системы"),
    ]:
        request(
            a, base + "work-items", dict(id=code, name=name), 201, key="sample-" + code
        )
    for code, name in [("EMP-12", "Команда обучения"), ("EMP-14", "Группа миграции")]:
        request(
            a, base + "performers", dict(id=code, name=name), 201, key="sample-" + code
        )
    versions = request(a, "/schemas")
    s = next((v for v in versions if v["version_no"] == 1), None)
    assert s and set(s["definition"]["properties"]) == {
        "completed_tasks",
        "labor_hours",
    }
    if s["status"] == "draft":
        request(
            a,
            "/schemas/" + s["id"] + "/publish",
            {},
            201,
            n=s["revision"],
            key="sample-schema",
        )
    for n, (title, month, work, person, count) in enumerate(
        [
            ("Занятия в учебном центре", "2026-07", "WP-21", "EMP-12", 8),
            ("Обучение второй группы", "2026-08", "WP-21", "EMP-12", 11),
            ("Актуализация справочников", "2026-09", "WP-22", "EMP-14", 15),
            ("Перенос архива", "2026-10", "WP-22", "EMP-14", 7),
            ("Настройка доступа", "2026-10", "WP-17", "EMP-07", 6),
        ]
    ):
        key = "sample-" + str(n)
        content = docx(
            f"PR-024 {month} работа {work}, исполнитель {person} завершил {count} задач."
        )
        d = request(
            o,
            "/documents",
            status=201,
            method="POST",
            key=key,
            files={"file": (title + ".docx", content), "period": (None, month)},
        )
        print(title, d["document_version_id"])
        if n == 4:
            continue
        j = request(
            o,
            "/jobs",
            dict(
                document_version_id=d["document_version_id"], schema_version_id=s["id"]
            ),
            202,
            key=key,
        )
        if n == 3:
            print("Задание передано обработчику", j["job_id"])
            submitted = j["job_id"]
            continue
        row = poll(o, "/jobs/" + j["job_id"], lambda j: j["status"] == "succeeded")
        path = "/drafts/" + row["result"]["draft_ids"][0]
        if n == 2:
            continue
        draft = request(x, path)
        if draft["review_status"] != "awaiting_review":
            continue
        assert draft["revision"] == 1 and draft["values"]["completed_tasks"] == count
        for field, decision in [
            ("completed_tasks", "supported"),
            ("labor_hours", "missing_verified"),
        ]:
            request(
                x,
                path + "/decisions",
                dict(field_id=field, decision=decision),
                201,
                n=1,
                key=key + field,
            )
        request(x, path + "/confirm", {}, 201, key=key, n=1)
    print("PASS synthetic demo data")
    return submitted


if __name__ == "__main__":
    run()
