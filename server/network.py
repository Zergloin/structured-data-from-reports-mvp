from typing import Any
import asyncio
import httpx
import os
import ssl


def model_endpoint(url: str) -> str:
    base = url.rstrip("/")
    if base.endswith("/chat/completions"):
        return base
    return base + (
        "/chat/completions" if base.endswith("/v1") else "/v1/chat/completions"
    )


def tls(service: str) -> ssl.SSLContext | bool:
    if service == "MODEL":
        if os.getenv("MODEL_VERIFY_TLS") == "0":
            return False
        return ssl.create_default_context(cafile=os.getenv("MODEL_CA_FILE") or None)
    return ssl.create_default_context(
        cafile=os.getenv("CA_FILE") if service == "SYSTEM" else None
    )


async def request(
    service: str,
    path: str = "",
    payload: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    url = os.getenv(service + "_URL", "")
    token = os.getenv(service + "_TOKEN", "")
    if not url.startswith("https://") or not token:
        raise RuntimeError("unavailable")
    if service == "MODEL":
        url = model_endpoint(url)
    async with asyncio.timeout(60):
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(60, connect=10),
            verify=tls(service),
            trust_env=service != "MODEL",
        ) as client:
            return await client.request(
                "GET" if payload is None else "POST",
                url.rstrip("/") + path,
                content=payload,
                headers={
                    "Authorization": "Bearer " + token,
                    "Content-Type": "application/json",
                    **(headers or {}),
                },
            )


def remote(*args: Any, **kwargs: Any) -> httpx.Response:
    return asyncio.run(request(*args, **kwargs))
