#!/bin/bash
set -euo pipefail
state(){ docker compose run --rm --no-deps verify python -m tests.persistence; }
before=$(state)
echo "Before $before"
docker compose restart database files rabbit api worker dispatcher integration web_app
docker compose up -d --wait --no-build
for _ in {1..15}; do
 if after=$(state); then
  echo "After $after"
  test "$after" = "$before"
  exit 0
 fi
 sleep 2
done
exit 1
