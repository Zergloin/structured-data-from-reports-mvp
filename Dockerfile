FROM python:3.12-slim@sha256:dddfd7e07f9d15aeeca61529320492139d21cac7f0070c00609243e51e4e0016 AS base
WORKDIR /app
COPY requirements.lock .
RUN pip install --retries 4 --no-cache-dir -r requirements.lock
# Только локальное чтение JSON, без клиента Hugging Face Hub.
RUN pip install --retries 4 --no-cache-dir --no-deps tokenizers==0.22.2
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
FROM base
COPY server server
COPY migrations migrations
COPY alembic.ini .
COPY tests tests
CMD ["uvicorn","server.api:app","--host","0.0.0.0","--no-access-log"]
