"""Read-only check for the 002 installation. No file contents or names in logs."""

from hashlib import sha256
from server.repository import unit
from server.storage import read

with unit() as db:
    db.query("set transaction isolation level repeatable read, read only")
    for table in (
        "project",
        "work_item",
        "performer",
        "project_performer",
        "role_assignment",
        "document",
        "document_version",
        "fragment",
        "schema_version",
        "schema_field",
        "job",
        "draft",
        "review_decision",
        "record",
        "record_version",
        "accepted_evidence",
        "export_snapshot",
        "export_item",
        "delivery_attempt",
    ):
        row = db.one(f"""select count(*) n, encode(sha256(convert_to(coalesce(string_agg(line,chr(10) order by line),''),'UTF8')),'hex') checksum
             from (select row_to_json(t)::text line from {table} t) rows""")
        print(table, row["n"], row["checksum"])
    for row in db.query("select object_key,checksum from document_version order by id"):
        if sha256(read(row["object_key"])).hexdigest() != row["checksum"]:
            raise ValueError("Повреждён исходный файл")
    print("PASS original files")
    for row in db.query(
        "select object_key from export_snapshot where status='ready' order by id"
    ):
        for ext in (".csv", ".json"):
            print(ext, sha256(read(row["object_key"] + ext)).hexdigest())
