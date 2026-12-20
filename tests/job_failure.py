"""Inject one failure via the queue service inside the isolated two-project QA only."""

import os
from server import jobs
from server.repository import unit

if __name__ == "__main__":
    assert (
        os.getenv("MODEL_MODE") == "demo"
        and os.getenv("JOB_TEST") == "iso-navigation-qa"
    )
    with unit() as db:
        db.one("select id from project where id='PR-025'")
        src = db.one("""select * from job where kind='extraction' and project_id='PR-024'
          and config->>'mode'='demo' and status='succeeded' order by created_at desc limit 1""")
        j = jobs.enqueue(
            db,
            "PR-024",
            src["created_by"],
            "extraction",
            src["config"],
            document_version_id=src["document_version_id"],
            schema_version_id=src["schema_version_id"],
            parent_job_id=src["id"],
        )
        claim = jobs.claim(db, j["job_id"], True)
        assert claim
        jobs.finish(db, claim, {}, "model_busy")
        print(j["job_id"])
