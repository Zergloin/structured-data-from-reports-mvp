"""Check that acceptance is atomic on the isolated test database."""

import unittest
from unittest.mock import patch
from server import domain, review, jobs, extraction
from server.repository import Problem, unit, uid


class Rollback(Exception):
    pass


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
