"""Integration has no SQL client, storage credentials or model credentials."""

from typing import Any, cast

import base64
import json
import httpx
from .network import remote

Row = dict[str, Any]


def system(id: str, path: str, body: Row) -> Row:
    return cast(
        Row,
        remote("SYSTEM", f"/{id}/{path}", json.dumps(body, ensure_ascii=False).encode())
        .raise_for_status()
        .json(),
    )


def exchange(j: Row) -> Row:
    cfg = j["config"]
    e = j["export_id"]
    if j["kind"] == "import":
        response = remote(
            "ARCHIVE", f"/{cfg['external_id']}/{cfg['external_version']}"
        ).raise_for_status()
        if response.headers["x-version"] != cfg["external_version"]:
            raise ValueError("version")
        return dict(
            filename=response.headers["x-filename"],
            file=base64.b64encode(response.content).decode(),
        )
    if j["kind"] == "export":
        return dict(payload={"export_id": e, "records": j["records"]})
    mode = cfg["mode"]
    if mode != "real":
        outcome = (
            "accepted"
            if mode == "success" or j["kind"] == "reconcile"
            else "rejected"
            if mode == "reject"
            else "unknown"
        )
        return dict(
            outcome=outcome,
            receipt={"demo": True, "payload_hash": cfg["hash"]}
            if outcome == "accepted"
            else None,
        )
    path = "/" + e if j["kind"] == "reconcile" else ""
    res = remote(
        "ANALYTICS",
        path,
        j["payload"].encode() if not path else None,
        {"Idempotency-Key": e},
    )
    receipt = res.raise_for_status().json()
    if (
        receipt["payload_hash"] != cfg["hash"]
        or receipt["export_id"] != e
        or receipt["outcome"] not in ["accepted", "rejected"]
    ):
        raise ValueError("receipt")
    return dict(
        outcome=receipt["outcome"],
        receipt={
            k: receipt[k]
            for k in ("external_operation_id", "received_at", "payload_hash")
        },
    )


def run(id: str) -> None:
    j = system(id, "claim", {})
    if not j:
        return
    try:
        data = exchange(j)
    except (
        RuntimeError,
        ValueError,
        TypeError,
        KeyError,
        httpx.HTTPError,
        TimeoutError,
        OSError,
    ) as exc:
        data = (
            {"outcome": "unknown"}
            if j["kind"] in ("delivery", "reconcile")
            else {"error": type(exc).__name__}
        )
    system(id, "complete", dict(lease_token=j["lease_token"], **data))
