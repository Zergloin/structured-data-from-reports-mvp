#!/bin/bash
# Non-destructive schema roundtrip on an isolated logical clone.
set -euo pipefail
clone="iso_test_$(openssl rand -hex 6)"
db(){ docker compose exec -T database "$@"; }
db createdb -U postgres "$clone"
trap 'db dropdb -U postgres "$clone"' EXIT
db pg_dump -U postgres --no-privileges iso | db psql -X -q -v ON_ERROR_STOP=1 -U postgres "$clone" >/dev/null
snapshot(){
 db psql -U postgres "$clone" -At -c "select md5(string_agg(item,'|' order by item)) from (
 select row_to_json(v)::text item from record_version v union all select row_to_json(e)::text from accepted_evidence e union all select row_to_json(r)::text from record r union all select row_to_json(i)::text from export_item i union all select row_to_json(d)::text from document_version d) t"
}
before=$(snapshot)
echo "Before $before"
docker compose run --rm --no-deps -e CLONE="$clone" migrate sh -ec 'export DATABASE_URL="${DATABASE_URL%/*}/$CLONE"; alembic upgrade head; alembic current; alembic downgrade 001; alembic current; alembic upgrade head; alembic current'
after=$(snapshot)
echo "After $after"
test -n "$before" && test "$before" = "$after"
