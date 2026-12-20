import os
from celery import Celery

app = Celery("iso", broker=os.environ["BROKER_URL"])
app.conf.update(
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    broker_transport_options={"confirm_publish": True},
    task_ignore_result=True,
    task_serializer="json",
    accept_content=["json"],
)


@app.task(name="extraction")
def extraction(job_id):
    from .extraction import run

    run(job_id)


@app.task(name="integration")
def integration(job_id):
    from .integration import run

    run(job_id)


@app.task(name="assist", soft_time_limit=260, time_limit=275)
def assist(id):
    from .assistance import run

    run(id)
