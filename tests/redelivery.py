"""Generate duplicate outbox events on a demo stand. Only dispatcher sends to RabbitMQ."""

import time
from server import jobs
from server.repository import unit, encode
from server.tasks import app

with unit() as db:
    base = db.one(
        """select * from job where kind='extraction' and status='succeeded' and jsonb_array_length(result->'draft_ids')=1 and config->>'mode'='demo' order by created_at desc limit 1"""
    )
    ids = []
    for _ in range(20):
        i = jobs.enqueue(
            db,
            base["project_id"],
            base["created_by"],
            "extraction",
            base["config"],
            schema_version_id=base["schema_version_id"],
            document_version_id=base["document_version_id"],
        )["job_id"]
        ids.append(i)
        for n in range(1, 11):
            db.insert("outbox_event", job_id=i, generation=n, route="extraction")
print("20 extraction jobs, 10 duplicate outbox events per job")
where = " in (select cast(value as uuid) from jsonb_array_elements_text(cast(:ids as jsonb)))"
for _ in range(120):
    with unit() as db:
        published = db.one(
            "select count(*) n from outbox_event where published_at is not null and job_id"
            + where,
            ids=encode(ids),
        )["n"]
        done = db.one(
            "select count(*) n from job where status='succeeded' and id" + where,
            ids=encode(ids),
        )["n"]
    if published == 220 and done == 20:
        with app.connection_for_read() as conn:
            if (
                not conn.channel()
                .queue_declare(queue="extraction", passive=True)
                .message_count
            ):
                break
    time.sleep(1)
else:
    raise AssertionError((published, done))
time.sleep(2)
with unit() as db:
    for table in ("draft", "job_attempt"):
        rows = db.query(
            "select job_id,count(*) n from "
            + table
            + " where job_id"
            + where
            + " group by job_id",
            ids=encode(ids),
        )
        assert len(rows) == 20 and all(r["n"] == 1 for r in rows)
    print("PASS 220 published, queue drained, 20 succeeded, 20 drafts, 20 attempts")
