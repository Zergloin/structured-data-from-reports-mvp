#!/bin/bash
# Existing installation. Apply schema changes only, without seed or credential changes.
set -euo pipefail
cd "$(dirname "$0")/.."
test -s .env
test -s .local/cert.pem
mkdir -p logs
state(){
  docker compose exec -T api python - <deploy/state.py
}
state >logs/navigation-before.log
npm --prefix web run build
docker compose build api web_app
docker compose run --rm --no-deps -T migrate alembic upgrade head
docker compose up -d --no-deps --no-build api worker dispatcher
docker compose up -d --no-deps --no-build --force-recreate web_app
ready=0
for n in {1..45}; do
  if curl --noproxy localhost -fs --cacert .local/cert.pem "https://localhost:${PORT:-$(awk -F= '/^PORT=/{print $2}' .env)}/api/openapi.json" -o logs/navigation-api.json; then
    ready=1
    break
  fi
  sleep 1
done
test "$ready" = 1
state >logs/navigation-after.log
diff -u logs/navigation-before.log logs/navigation-after.log
grep -q '"/overview"' logs/navigation-api.json
cp logs/navigation-api.json docs/openapi.json
echo "PASS installation, domain data and object checksums"
