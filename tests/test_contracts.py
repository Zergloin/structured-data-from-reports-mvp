"""Run after scenario on an isolated demo installation."""

import io
import csv
import os
import unittest
from unittest.mock import patch
import httpx
from sqlalchemy.exc import ProgrammingError
from server import domain, review, registry, storage, jobs, extraction, integration
from server.repository import Problem, unit, uid
from tests.scenario import sample


class Rollback(Exception):
    pass


def pdf(text):
    stream = f"BT /F1 14 Tf 50 700 Td ({text}) Tj ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    result = "%PDF-1.4\n"
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(result))
        result += f"{i} 0 obj\n{obj}\nendobj\n"
    pos = len(result)
    result += (
        "xref\n0 6\n0000000000 65535 f \n"
        + "".join(f"{o:010d} 00000 n \n" for o in offsets)
        + f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{pos}\n%%EOF"
    )
    return result.encode()


class Pure(unittest.TestCase):
    def test_docling_pdf_docx_no_ocr(self):
        parts = storage.parse(pdf("Text layer"), "pdf")
        self.assertIn("Text", parts[0][1])
        self.assertEqual(parts[0][0]["page"], 1)
        self.assertRaises(Problem, storage.parse, pdf(""), "pdf")
        self.assertRaises(Problem, storage.parse, b"bad", "docx")
        self.assertRaises(Problem, storage.parse, b" " * (storage.MAX + 1), "docx")
        self.assertIn("PR-024", storage.parse(sample(), "docx")[0][1])

    def test_csv(self):
        cols = [
            "record_id",
            "id",
            "version_no",
            "schema_version_id",
            "document_version_id",
            "project_id",
            "period",
            "work_item_id",
            "performer_id",
            "accepted_by",
            "accepted_at",
        ]
        row = {k: "x" for k in cols}
        row["values"] = {"a": "  =1+1", "b": 'тест;"\nцитата', "c": -4, "d": "@test"}
        raw = registry.csv_bytes(dict(export_id="x", records=[row]))
        result = list(csv.reader(io.StringIO(raw.decode("utf-8-sig")), delimiter=";"))
        self.assertEqual(result[1][-4:], ["'  =1+1", 'тест;"\nцитата', "-4", "'@test"])

    def test_schema_value_and_comparison(self):
        f = dict(
            field_id="n",
            field_version=1,
            title="Часы",
            description="За месяц",
            datatype="number",
            unit="ч",
            precision=2,
            required=True,
        )
        spec = domain.definition(domain.Schema(fields=[f]), True)
        self.assertRaises(Problem, domain.definition, domain.Schema(fields=[f, f]))
        self.assertRaises(
            Problem, domain.definition, domain.Schema(fields=[dict(f, unit="")]), True
        )
        for v in [True, None, "12", 0.001]:
            self.assertRaises(Problem, domain.validate, spec, {"n": v}, True)
        domain.validate(spec, {"n": None})
        domain.validate(spec, {"n": 0}, True)
        self.assertRaises(Problem, domain.validate, spec, {"n": 2, "x": 3})
        rows = [dict(definition=spec, values={"n": v}) for v in (1, 1.05)]
        self.assertEqual(domain.compare(rows, 0)[0]["status"], "Различаются")
        self.assertEqual(domain.compare(rows, 0.1)[0]["status"], "Совпадают")
        rows[1]["definition"] = dict(fields=[dict(f, field_version=2)])
        self.assertIn("версия", domain.compare(rows, 0.1)[0]["status"])

    def test_model_choices_and_transport(self):
        from server.network import model_endpoint, tls
        import ssl

        with patch.dict(
            os.environ,
            MODEL_NAME="q1",
            MODEL_MODE="real",
            MODEL_CHOICES="q1, q2, ",
            MODEL_VERIFY_TLS="0",
        ):
            self.assertEqual(extraction.models(), ["q1", "q2"])
            self.assertIs(tls("MODEL"), False)
            self.assertEqual(tls("ARCHIVE").verify_mode, ssl.CERT_REQUIRED)
        for url in [
            "https://model",
            "https://model/v1/",
            "https://model/v1/chat/completions",
        ]:
            self.assertEqual(model_endpoint(url), "https://model/v1/chat/completions")

    def test_model_sources(self):
        one, two = uid(), uid()
        fields = [
            dict(
                field_id="n",
                field_version=2,
                title="Число",
                description="Число",
                unit="шт",
                precision=0,
                datatype="integer",
                required=True,
            )
        ]
        spec = domain.definition(domain.Schema(fields=fields), True)
        part = dict(
            fragments=[dict(id=one, text="А"), dict(id=two, text="Б")], fields=fields
        )
        item = dict(source=2, field_id="n", value=0, quote="Б")
        raw = extraction.unpack(item, part)
        with patch.object(extraction.Model, "extract", return_value=[raw]):
            self.assertEqual(
                extraction.batch(extraction.Model({}), part, spec)[0]["evidence"][
                    "fragment_id"
                ],
                two,
            )
            raw["evidence"]["quote"] = "А"
            self.assertRaises(
                Problem, extraction.batch, extraction.Model({}), part, spec
            )
        for source in (True, 0, -1, 3):
            self.assertRaises(
                Problem, extraction.unpack, dict(item, source=source), part
            )
        with (
            patch.dict(
                os.environ, MODEL_TOKEN="test", MODEL_URL="https://invalid.local"
            ),
            patch("server.extraction.count_tokens", return_value=99),
            patch("server.extraction.remote") as call,
        ):
            cfg = dict(prompt_version=2, model="q", output=1, reserve=1, context=100)
            self.assertRaises(Problem, extraction.Model(cfg).extract, part)
            call.assert_not_called()

    def test_unavailable_model(self):
        with patch.dict(os.environ, MODEL_TOKEN=""):
            self.assertRaises(Problem, extraction.Model({}).extract, {})

    def test_external_contracts(self):
        cfg = dict(
            mode="real",
            hash="abc",
            external_id="D",
            external_version="1",
            model="gpt-4o-mini",
            output=10,
            reserve=100,
            context=128000,
        )
        receipt = dict(
            payload_hash="abc",
            export_id="e",
            outcome="accepted",
            external_operation_id="r",
            received_at="2026-05-01T10:00:00Z",
        )
        cases = {
            "delivery": receipt,
            "import": {},
            "model": {"choices": [{"message": {"content": '{"candidates":[]}'}}]},
        }
        for kind, body in cases.items():
            for mode in ("ok", "403", "timeout", "bad"):
                with (
                    self.subTest(kind=kind, mode=mode),
                    patch.dict(
                        os.environ,
                        MODEL_URL="https://invalid.local",
                        MODEL_TOKEN="demo",
                    ),
                    patch("tiktoken.encoding_for_model") as tok,
                    patch.object(
                        extraction if kind == "model" else integration, "remote"
                    ) as remote,
                ):
                    tok.return_value.encode_ordinary.return_value = [1]
                    if mode == "timeout":
                        remote.side_effect = TimeoutError
                    else:
                        remote.return_value = httpx.Response(
                            403 if mode == "403" else 200,
                            request=httpx.Request("GET", "https://invalid.local"),
                            headers={}
                            if mode == "bad"
                            else {"x-version": "1", "x-filename": "a.docx"},
                            json={} if mode == "bad" else body,
                        )

                    def execute():
                        if kind == "model":
                            return extraction.Model(cfg).extract({})
                        return integration.exchange(
                            dict(kind=kind, config=cfg, export_id="e", payload="{}")
                        )

                    if mode == "ok":
                        self.assertIsNotNone(execute())
                    else:
                        self.assertRaises(
                            (KeyError, TimeoutError, httpx.HTTPStatusError), execute
                        )


class DB(unittest.TestCase):
    def setUp(self):
        with unit() as db:
            self.base = db.one(
                """select * from job where kind='extraction' and config->>'mode'='demo' and status='succeeded' and jsonb_array_length(result->'draft_ids')>0 order by created_at desc limit 1"""
            )
            self.actor = db.one("select id from app_user where login='expert'")["id"]

    def spawn(self, db):
        j = self.base
        i = db.insert(
            "job",
            kind="extraction",
            status="queued",
            attempt_no=0,
            **{
                k: j[k]
                for k in (
                    "project_id",
                    "schema_version_id",
                    "document_version_id",
                    "config",
                    "created_by",
                )
            },
        )["id"]
        return jobs.claim(db, i, True)

    def test_limit_and_manual_reconcile(self):
        with self.assertRaises(Rollback), unit() as db:
            j = self.spawn(db)
            db.query(
                "update job set tries=cast(:t as jsonb) where id=:i",
                i=j["id"],
                t='{"0":3}',
            )
            # No repeat after the third unit attempt.
            jobs.finish(db, j, {}, "limit")
            self.assertRaises(
                Problem, jobs.retry, db, j["project_id"], self.actor, j["id"]
            )
            row = db.one(
                "select * from export_snapshot where status='ready' order by created_at desc limit 1"
            )
            e = row["id"]
            db.insert(
                "delivery_attempt",
                export_id=e,
                attempt_no=100,
                outcome="unknown",
                job_id=j["id"],
            )
            self.assertRaises(
                Problem,
                registry.deliver,
                db,
                row["project_id"],
                self.actor,
                e,
                "delivery",
            )
            admin = db.one("select id from app_user where login='admin'")["id"]
            from server.api import Manual

            with patch.dict(os.environ, RECONCILE="0"):
                self.assertRaises(
                    Problem,
                    registry.deliver,
                    db,
                    row["project_id"],
                    admin,
                    e,
                    "reconcile",
                )
                registry.deliver(
                    db,
                    row["project_id"],
                    admin,
                    e,
                    "manual",
                    Manual(reason="Получатель проверил журнал", outcome="rejected"),
                )
                retry = registry.deliver(
                    db, row["project_id"], self.actor, e, "delivery"
                )
                self.assertIn("job_id", retry)
            raise Rollback

    def test_lease_checkpoint_and_recovery(self):
        with unit() as db:
            j = self.spawn(db)
            raw = db.one(
                "select candidates from checkpoint where job_id=:i order by unit_id",
                i=self.base["id"],
            )["candidates"]
        i = j["id"]
        token = j["lease_token"]
        cp = extraction.Checkpoints(j)
        self.assertTrue(jobs.heartbeat(i, token))
        self.assertIsNone(cp.load("0"))
        cp.save("0", raw)
        with unit() as db:
            db.query(
                "update job set lease_until=now()-interval '1 second' where id=:i", i=i
            )
            jobs.recover(db)
            new = jobs.claim(db, i, True)
        self.assertFalse(jobs.heartbeat(i, token))
        self.assertRaises(Problem, cp.save, "1", raw)
        self.assertEqual(extraction.Checkpoints(new).load("0"), raw)
        with patch.object(storage, "put", side_effect=Problem(503, "artifact", "test")):
            self.assertRaises(Problem, extraction.pipeline, new)
        with unit() as db:
            self.assertFalse(db.query("select * from draft where job_id=:i", i=i))
            jobs.finish(db, new, {}, "artifact", retry=False)
        with unit() as db:
            jobs.retry(db, j["project_id"], self.actor, i)
            last = jobs.claim(db, i, True)
        extraction.pipeline(last)
        for _ in range(10):
            extraction.run(i)
        with unit() as db:
            self.assertEqual(
                db.one("select status from job where id=:i", i=i)["status"], "succeeded"
            )
            self.assertEqual(
                db.one("select count(*) n from draft where job_id=:i", i=i)["n"], 1
            )

    def test_immutable(self):
        for table in (
            "record_version",
            "accepted_evidence",
            "document_version",
            "export_item",
            "schema_version",
        ):
            with self.assertRaises((ProgrammingError, Problem)), unit() as db:
                db.query("delete from " + table + " where false")
                if table == "schema_version":
                    db.query(
                        "update schema_version set status='draft' where status='published'"
                    )

    def test_split_conflict_source_key_and_atomic_rollback(self):
        p = self.base["project_id"]
        u = self.actor
        with unit() as db:
            old = db.one("select count(*) n from record_version")["n"]
        with self.assertRaises(Rollback), unit() as db:
            j = self.spawn(db)
            f = db.one(
                "select * from fragment where document_version_id=:v order by ordinal",
                v=j["document_version_id"],
            )
            spec = db.one(
                "select definition from schema_version where id=:s",
                s=j["schema_version_id"],
            )["definition"]
            text = f["text"]
            part = dict(
                project_id=p,
                period="2026-09",
                fields=spec["fields"],
                fragment_id=f["id"],
                text=text,
            )
            c = extraction.batch(extraction.Demo(), part, spec)[0]
            wrong = dict(c, evidence=dict(c["evidence"], quote="НЕСУЩЕСТВУЮЩАЯ ЦИТАТА"))
            with patch.object(extraction.Demo, "extract", return_value=[wrong]):
                self.assertRaises(
                    Problem, extraction.batch, extraction.Demo(), part, spec
                )
            second = dict(c, entity_key=dict(c["entity_key"], period="2026-07"))
            conflict = dict(second, value=71)
            result = extraction.assemble(
                db, j, [c, second, conflict, dict(c, entity_key={})], spec
            )
            self.assertEqual(len(result["unresolved"]), 1)
            i, b = result["draft_ids"]
            self.assertIsNone(review.load(db, p, b)["values"]["completed_tasks"])

            def decide(k, v, n):
                return review.change(
                    db, p, u, i, n, "decisions", domain.Decision(field_id=k, decision=v)
                )

            def approve(n):
                decide("labor_hours", "missing_verified", n)
                decide("completed_tasks", "supported", n)

            approve(1)
            d = review.load(db, p, i)
            data = dict(
                entity_key=d["entity_key"],
                values=d["values"],
                sources=d["sources"],
                reason="test",
            )
            for n, k in enumerate(["sources", "values", "entity_key"], 1):
                if k == "sources":
                    data[k]["completed_tasks"]["quote"] = text[:5]
                if k == "values":
                    data[k]["completed_tasks"] = 0
                if k == "entity_key":
                    data[k]["period"] = "2025-03"
                review.change(db, p, u, i, n, "save", domain.Edit(**data))
                self.assertRaises(Problem, review.change, db, p, u, i, n + 1, "confirm")
                approve(n + 1)
            with patch.object(db, "audit", side_effect=Rollback):
                db.command(
                    u,
                    "confirm",
                    uid(),
                    {},
                    lambda: review.change(db, p, u, i, 4, "confirm"),
                )
        with unit() as db:
            self.assertEqual(db.one("select count(*) n from record_version")["n"], old)
            self.assertFalse(
                db.query(
                    "select 1 from record r where not exists(select 1 from record_version v where v.record_id=r.id)"
                )
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
