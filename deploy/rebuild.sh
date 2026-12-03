#!/bin/bash
set -eu
bash deploy/check.sh locked-build docker compose build api
bash deploy/check.sh upgrade bash deploy/upgrade-test.sh
bash deploy/check.sh migrate docker compose run --rm --no-deps migrate
bash deploy/check.sh runtime docker compose up -d --no-build api integration dispatcher worker
bash deploy/check.sh proxy docker compose up -d --build --no-deps web_app
