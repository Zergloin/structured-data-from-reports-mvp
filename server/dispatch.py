from time import sleep
from .repository import unit
from .jobs import recover
from .tasks import app


def dispatch():
    with unit() as db:
        recover(db)
        from .assistance import dispatch_requests

        dispatch_requests(db, app)
        events = db.query(
            "select * from outbox_event where published_at is null limit 32 for update skip locked"
        )
        for event in events:
            app.send_task(
                event["route"],
                args=[event["job_id"]],
                queue=event["route"],
                retry=False,
            )
            db.query(
                "update outbox_event set published_at=now() where id=:i", i=event["id"]
            )


if __name__ == "__main__":
    while True:
        dispatch()
        sleep(1)
