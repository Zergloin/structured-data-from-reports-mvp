#!/bin/bash
set -eu
docker compose run --rm --no-deps -v "$PWD/tests:/app/tests:ro" api python -m tests.test_contracts
