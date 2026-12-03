#!/bin/bash
set -eu
umask 077
mkdir -p .local/model
if [ ! -s .env ]; then
 cp .env.example .env
 for name in DB_PASS WORK_PASS API_PASS MQ_PASS SYSTEM_TOKEN DEMO_PASSWORD; do echo "$name=$(openssl rand -hex 12)" >> .env; done
 for name in API WORK; do
  echo "${name}_KEY=GK$(openssl rand -hex 12)" >> .env
  echo "${name}_SECRET=$(openssl rand -hex 32)" >> .env
 done
fi
if [ ! -s .local/cert.pem ]; then
 openssl req -x509 -nodes -days 365 -newkey rsa:2048 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,DNS:web_app,IP:127.0.0.1' -keyout .local/key.pem -out .local/cert.pem 2>/dev/null
fi
if [ ! -s .local/garage.toml ]; then
 cat > .local/garage.toml <<CONFIG
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1
rpc_bind_addr = "[::]:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "$(openssl rand -hex 32)"
[s3_api]
s3_region = "garage"
api_bind_addr = "[::]:3900"
CONFIG
fi
