"""Small repeatable evaluation with real responses. Run inside isolated QA worker only."""

import os
import sys
import json
import time
from unittest.mock import patch
from server import extraction as ex, matching
from server.repository import uid

CASES = [
    (
        "codes",
        "За январь 2027 г. по работе WP-AI1 исполнитель EMP-AI1 выполнил 11 задач. На февраль запланировано 5 задач.",
        11,
    ),
    (
        "names",
        "Работа «Ввод склада в эксплуатацию». Исполнитель «Группа роботизации». За январь 2027 г. выполнено 0 задач. В план включены ещё 6 задач.",
        0,
    ),
    (
        "alias",
        "Складской этап — Группа роботизации. Отчётный месяц январь 2027. По плану 10 задач, фактически закрыто 7 задач.",
        7,
    ),
]


def run():
    assert os.getenv("JOB_TEST") == "iso-navigation-qa"
    sample = json.load(sys.stdin)
    assert sample["sample"]["value"] == 19
    spec = sample["sample"]["field"]
    fields = [spec]
    from server.domain import Schema, definition

    model = ex.models()[0]
    assert model in ex.QWEN
    print(
        "model",
        model,
        "3 synthetic cases, 1 target each; approved reference",
        sample["id"],
        flush=True,
    )
    for name, text, n in CASES:
        assert sample["sample"]["quote"] not in text
        for variant in ["v2", "v3", "v3_examples"]:
            new = variant != "v2"
            cfg = dict(
                prompt_version=3 if new else 2,
                model=model,
                tokenizer=ex.QWEN_SHA,
                context=32768,
                output=4096,
                reserve=512,
            )
            part = dict(
                project_id="PR-024",
                period="2027-01",
                fields=fields,
                fragments=[dict(id=uid(), text=text)],
            )
            if new:
                part["directory"] = matching.shortlist(
                    [
                        dict(
                            kind="work",
                            id="WP-AI1",
                            name="Ввод склада в эксплуатацию",
                            aliases=["Складской этап"],
                        ),
                        dict(kind="person", id="EMP-AI1", name="Группа роботизации"),
                    ],
                    text,
                )
                part["examples"] = [sample] if variant == "v3_examples" else []
            port = ex.Model(cfg)
            remote = ex.remote

            def measured(*args, **kw):
                port.metrics["calls"] = 1
                r = remote(*args, **kw)
                port.metrics.update(r.json().get("usage") or {})
                return r

            start = time.monotonic()
            error = None
            try:
                with patch.object(ex, "remote", side_effect=measured):
                    rows = ex.batch(port, part, definition(Schema(fields=fields)))
            except Exception as e:
                rows = []
                error = type(e).__name__
            target = dict(
                project_id="PR-024",
                work_item_id="WP-AI1",
                performer_id="EMP-AI1",
                period="2027-01",
            )

            def marks(c):
                return [
                    int(c["value"] == n),
                    int(c["entity_key"] == target),
                    int(str(n) + " задач" in c["evidence"]["quote"]),
                ]

            scores = max([marks(c) for c in rows], default=[0, 0, 0])
            print(
                json.dumps(
                    dict(
                        case=name,
                        variant=variant,
                        ms=round(1000 * (time.monotonic() - start)),
                        calls=port.metrics.get("calls", 0),
                        tokens=port.metrics.get("total_tokens"),
                        value=scores[0],
                        key=scores[1],
                        quote=scores[2],
                        complete=int(all(scores)),
                        corrections=3 - sum(scores) + max(0, len(rows) - 1),
                        error=error,
                    )
                ),
                flush=True,
            )


if __name__ == "__main__":
    run()
