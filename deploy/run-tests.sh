#!/bin/bash
set -euo pipefail
[[ ${SEED_PROFILE:-} == test && ${COMPOSE_PROJECT_NAME:-} == iso-navigation-qa ]] || { echo "Используйте bash deploy/qa.sh suite"; exit 1; }
bash deploy/check.sh project-profiles docker compose run --rm --no-deps api python -m tests.project_profiles
bash deploy/check.sh api docker compose run --rm --no-deps verify
bash deploy/check.sh access docker compose run --rm --no-deps verify python -m tests.access
bash deploy/check.sh contracts bash deploy/contracts.sh
bash deploy/check.sh redelivery docker compose run --rm --no-deps -v "$PWD/tests:/app/tests:ro" api python -m tests.redelivery
bash deploy/check.sh restart bash deploy/restart-test.sh
bash deploy/check.sh browser docker compose run --rm --no-deps browser
bash deploy/check.sh navigation docker compose run --rm --no-deps verify python -m tests.navigation
bash deploy/check.sh ui docker compose run --rm --no-deps browser node navigation.cjs
bash deploy/check.sh demo-roles docker compose run --rm --no-deps migrate python -m tests.demo_roles
bash deploy/check.sh roles docker compose run --rm --no-deps browser node roles.cjs
