from .repository import Repository, Row
from typing import Any
import os
import io
import zipfile
from functools import lru_cache
import boto3
from botocore.config import Config
from .repository import require, uid, digest, Problem

MAX = 25 * 1024**2


@lru_cache
def client() -> Any:
    return boto3.client(
        "s3",
        region_name="garage",
        endpoint_url=os.environ["S3_URL"],
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=10,
            read_timeout=60,
            retries={"max_attempts": 1},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


def read(key: str) -> bytes:
    return bytes(client().get_object(Bucket="reports", Key=key)["Body"].read())


def put(key: str, data: bytes) -> str:
    client().put_object(Bucket="reports", Key=key, Body=data)
    require(
        digest(read(key)) == digest(data),
        "Ошибка проверки объекта",
        status=503,
        code="artifact",
    )
    return key


def parse(data: bytes, fmt: str) -> list[tuple[Row, str]]:
    from docling.datamodel.document import InputDocument
    from docling.datamodel.base_models import InputFormat
    from docling.backend.msword_backend import MsWordDocumentBackend
    from docling.backend.pypdfium2_backend import PyPdfiumDocumentBackend

    require(
        fmt in ("docx", "pdf") and 0 < len(data) <= MAX,
        "Выберите PDF или DOCX до 25 МиБ",
        "file",
    )
    parts: list[tuple[Row, str]] = []
    try:
        if fmt == "docx":
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                require(
                    sum(i.file_size for i in z.infolist()) <= 100 * 1024**2,
                    "Слишком большой распакованный DOCX",
                    "file",
                )
        pdf = fmt == "pdf"
        doc = InputDocument(
            io.BytesIO(data),
            InputFormat.PDF if pdf else InputFormat.DOCX,
            PyPdfiumDocumentBackend if pdf else MsWordDocumentBackend,
            filename="report." + fmt,
        )
        require(doc.valid, "Не удалось прочитать файл", "file")
        be: Any = doc._backend
        try:
            if pdf:
                require(doc.page_count <= 100, "Допускается до 100 страниц", "file")
                for i in range(doc.page_count):
                    page = be.load_page(i)
                    try:
                        for cell in page.get_text_cells():
                            parts.append(
                                (
                                    dict(
                                        page=i + 1,
                                        bbox=cell.rect.to_bounding_box().model_dump(
                                            mode="json"
                                        ),
                                    ),
                                    cell.text,
                                )
                            )
                    finally:
                        page.unload()
            else:
                tree = be.convert()
                for item, _ in tree.iterate_items():
                    t = getattr(item, "text", None)
                    if hasattr(item, "export_to_markdown") and hasattr(item, "data"):
                        t = item.export_to_markdown(doc=tree)
                    if t:
                        parts.append((dict(path=str(item.self_ref)), t))
                require(
                    sum(len(t) for _, t in parts) <= 500000,
                    "Превышено 500 тысяч символов",
                    "file",
                )
        finally:
            be.unload()
    except (KeyError, ValueError, RuntimeError, zipfile.BadZipFile, OSError) as exc:
        raise Problem(422, "format", "Проверьте содержимое файла", "file") from exc
    result = [
        (dict(loc, offset=i), t[i : i + 1800])
        for loc, t in parts
        for i in range(0, len(t), 1800)
        if t[i : i + 1800].strip()
    ]
    require(result, "В документе нет текстового слоя. OCR отключён", "file")
    return result


def register(
    db: Repository,
    p: str,
    u: str,
    name: str,
    data: bytes,
    month: str,
    doc: str | None = None,
    origin: Row | None = None,
) -> Row:
    require(0 < len(name) <= 300, "Проверьте имя документа", "file")
    fmt = name.rsplit(".", 1)[-1].lower()
    parts = parse(data, fmt)
    if doc:
        db.one(
            "select id from document where id=:i and project_id=:p for update",
            i=doc,
            p=p,
        )
    else:
        doc = db.insert("document", project_id=p, title=name)["id"]
    no = db.one(
        "select count(*)+1 n from document_version where document_id=:i", i=doc
    )["n"]
    vid = uid()
    obj = put("original/" + vid + "." + fmt, data)
    db.insert(
        "document_version",
        id=vid,
        document_id=doc,
        version_no=no,
        object_key=obj,
        checksum=digest(data),
        format=fmt,
        metadata=dict(
            reported_period=month, project_ids=[p], **(origin or {"source": "upload"})
        ),
    )
    for i, (loc, t) in enumerate(parts):
        db.insert("fragment", document_version_id=vid, ordinal=i, text=t, locator=loc)
    db.audit(u, "document.register", vid, source="archive" if origin else "upload")
    return dict(document_version_id=vid, document_id=doc, version_no=no)
