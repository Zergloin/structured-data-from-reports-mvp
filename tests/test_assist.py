import os
import unittest
from unittest.mock import patch
import httpx
from server import assistance, guide, inference
from server.repository import Problem


class Provider(unittest.TestCase):
    def setUp(self):
        self.data = {"articles": guide.search("Как загрузить отчёт?", "documents")}
        self.assertEqual(self.data["articles"][0]["route"], "documents")

    def reply(self, text, status=200):
        return httpx.Response(
            status,
            request=httpx.Request("POST", "https://example.invalid"),
            json={"choices": [{"message": {"content": text}}]},
        )

    def ask(self, responses):
        with (
            patch.dict(
                os.environ, MODEL_TOKEN="test", MODEL_URL="https://example.invalid"
            ),
            patch("server.extraction.count_tokens", return_value=10),
            patch.object(inference, "remote", side_effect=responses),
        ):
            self.metrics = {}
            return assistance.answer("help", self.data, "test", self.metrics)

    def test_provider(self):
        ok = self.reply('{"steps":["ответ"],"sources":[1]}')
        self.assertEqual(self.ask([self.reply("", 400), ok])["sources"], [1])
        self.assertEqual(self.metrics["mode"], "json_object")
        for res, code in [
            ([self.reply("bad")] * 2, "format"),
            ([TimeoutError()], "timeout"),
            ([self.reply('{"steps":["ok"],"sources":[123]}')], "schema"),
        ]:
            with self.assertRaises(Problem) as e:
                self.ask(res)
            self.assertEqual(e.exception.body["code"], code)
            self.assertLessEqual(self.metrics["calls"], 2)
        with patch.dict(os.environ, MODEL_TOKEN=""), self.assertRaises(Problem):
            assistance.answer("help", self.data, "test", {})


class Matching(unittest.TestCase):
    def test_scoped(self):
        from server.matching import shortlist, match

        rows = [
            dict(kind="work", id=str(i), name=n)
            for i, n in enumerate(
                ["Разработка ПО", "Разработка ПО", "Разработка БД", "Испытания"]
            )
        ]
        options = shortlist(rows, "Разработка ПО Испытания")["work"]
        self.assertIsNone(match(options, "Разработка ПО", "Разработка ПО")["target"])
        self.assertIsNone(match(options, "3", "35")["target"])
        self.assertIsNone(match(options, "Чужая", "Чужая")["target"])
        self.assertEqual(match(options, "Испытания", "Испытания")["target"], "3")
        self.assertIsNone(match(options, "Испытания", "Чужая")["target"])


class Proposals(unittest.TestCase):
    def test_proposals(self):
        from server.proposals import check_field, check_design

        f = dict(
            field_id="tasks",
            field_version=1,
            title="Задачи",
            description="За месяц",
            unit="шт",
            precision=0,
            required=True,
            minimum=0,
            datatype="integer",
        )
        data = dict(
            field=f,
            fragments=[dict(id="doc", ordinal=0, text="Выполнено 19 задач. План 8.")],
            current=[f],
        )
        self.assertRaises(
            Problem, check_field, data, dict(value=8, source=1, quote="Выполнено 8")
        )
        self.assertRaises(
            Problem, check_field, data, dict(value="19", source=1, quote="19")
        )
        self.assertEqual(
            check_field(data, dict(value=19, source=1, quote="Выполнено 19 задач."))[
                "basis"
            ]["quote"],
            "Выполнено 19 задач.",
        )
        self.assertRaises(
            Problem, check_design, data, dict(fields=[dict(f, unit=None)], questions=[])
        )
        self.assertFalse(
            check_design(
                data,
                dict(fields=[dict(f, description="Прогноз за месяц")], questions=[]),
            )["fields"]
        )
        self.assertTrue(
            check_design(
                data,
                dict(
                    fields=[
                        dict(f, description="Выполнено за месяц. Планы не учитывать.")
                    ],
                    questions=[],
                ),
            )["fields"]
        )
        self.assertEqual(
            check_design(
                data, dict(fields=[dict(f, description="Новый смысл")], questions=[])
            )["fields"][0]["field_version"],
            2,
        )


class Examples(unittest.TestCase):
    def test_scope_and_semantics(self):
        from server.examples import signature

        f = dict(
            field_id="t",
            field_version=1,
            datatype="integer",
            precision=0,
            minimum=0,
            unit="ч",
            description="Время",
            required=False,
        )
        for k, v in dict(
            field_version=2, unit="мин", description="За год", datatype="number"
        ).items():
            self.assertNotEqual(signature(f), signature(dict(f, **{k: v})))


class Questions(unittest.TestCase):
    def test_explicit_dates(self):
        from server.questions import exact_period

        expected = exact_period("Покажи принятые результаты за ноябрь 2098 года")
        self.assertEqual(
            (expected["action"], expected["month"], expected["year"]),
            ("list", 11, 2098),
        )
        self.assertIsNone(exact_period("Покажи записи за ноябрь без трудозатрат"))
        self.assertIsNone(exact_period("Покажи записи за март и удали их"))
