#!/bin/bash
set -euo pipefail
bash deploy/configure.sh
if grep -q "^MODEL_MODE=real" .env && grep -q "^MODEL_.*qwen" .env; then bash deploy/qwen.sh; fi
while IFS="=" read -r var value; do case "$var" in API_KEY|API_SECRET|WORK_KEY|WORK_SECRET) export "$var=$value" ;; esac; done < .env
docker compose up -d --wait database files rabbit
garage(){ docker compose exec -T files /garage "$@"; }
nodeid=$(garage status | awk '/HEALTHY NODES/{a=1} a && /^[a-f0-9]+ /{print $1;exit}')
if ! garage bucket list >/dev/null 2>&1 || garage status |grep -q 'NO ROLE'; then
 garage layout assign -z local -c 10G "$nodeid"
 garage layout apply --version 1
fi
garage bucket info reports >/dev/null 2>&1 || garage bucket create reports
for name in API WORK; do
 key=${name}_KEY
 secret=${name}_SECRET
 garage key info "${!key}" >/dev/null 2>&1 || garage key import --yes -n "$name" "${!key}" "${!secret}" >/dev/null
 garage bucket allow --read --write reports --key "${!key}" >/dev/null
done
if [[ ${PREBUILT_WEB:-0} != 1 ]]; then (cd web && npm ci --no-fund --no-audit && npm run build); fi
docker compose build api
docker compose run --rm --no-deps migrate
if [ "${INIT_ONLY:-}" != 1 ]; then
 docker compose build web_app
 docker compose up -d --no-build
 docker compose restart web_app
fi
