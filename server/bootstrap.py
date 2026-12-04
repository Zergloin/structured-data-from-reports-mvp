import os
import re
from .auth import seed
from .repository import unit

with unit() as db:
    for role, var in [("iso_api", "API_PASS"), ("iso_worker", "WORK_PASS")]:
        pw = os.environ[var]
        assert re.fullmatch("[a-f0-9]{24}", pw)
        if not db.query("select 1 from pg_roles where rolname=:r", r=role):
            db.query(f"create role {role} login password '{pw}'")
    db.query("grant select,insert,update on all tables in schema public to iso_api")
    db.query("grant delete on role_assignment to iso_api")
    db.query("grant select,update on ai_request to iso_worker")
    db.query("grant select on role_assignment to iso_worker")
    db.query("grant insert on ai_measure to iso_worker")
    db.query(
        "revoke update on ai_alias,ai_resolution,ai_example,ai_measure from iso_api"
    )
    db.query(
        "grant select on project,work_item,project_performer,performer,document_version,fragment,schema_version,checkpoint,draft,job,job_attempt to iso_worker"
    )
    db.query(
        "grant update on job,job_attempt,project,work_item,project_performer,performer to iso_worker"
    )
    db.query(
        "grant insert,select on job_attempt,checkpoint,draft,audit_event,outbox_event to iso_worker"
    )
    db.query(
        "revoke update on record,record_version,accepted_evidence,document_version,fragment,schema_field,export_item,checkpoint,review_decision,audit_event from iso_api"
    )
    db.query("grant update(id) on record to iso_api")
seed()
