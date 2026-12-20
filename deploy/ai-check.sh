#!/bin/bash
# Test-only override. Import just model settings, never main database or object store credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
export COMPOSE_PROJECT_NAME=iso-navigation-qa APP_IMAGE=iso-navigation-qa-app:1.0 SEED_PROFILE=test PORT=443
export MODEL_MODE=real ANALYTICS_MODE=lost ANALYTICS_TOKEN='' ANALYTICS_URL='' ARCHIVE_TOKEN='' ARCHIVE_URL=''
while IFS="=" read -r var value; do
 case "$var" in MODEL_NAME|MODEL_CHOICES|MODEL_URL|MODEL_TOKEN|MODEL_VERIFY_TLS|MODEL_CA_FILE|MODEL_CONTEXT|MODEL_OUTPUT|MODEL_PRICES) export "$var"="${value%$'\r'}";; esac
done < .env
export AI_TEST_TOKENIZER="$root/.local/model"
cd .local/qa
test -f compose.override.yaml
docker compose -f compose.yaml -f compose.override.yaml -f ../../deploy/ai-qa.yaml "$@"
