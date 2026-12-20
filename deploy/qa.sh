#!/bin/bash
# Keep the test project, images, networks, volumes and credentials separate.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
qa="$root/.local/qa"
export COMPOSE_PROJECT_NAME=iso-navigation-qa APP_IMAGE=iso-navigation-qa-app:1.0 SEED_PROFILE=test
export MODEL_MODE=demo ANALYTICS_MODE=lost MODEL_TOKEN='' MODEL_URL='' ANALYTICS_TOKEN='' ANALYTICS_URL='' ARCHIVE_TOKEN='' ARCHIVE_URL='' PORT=443
# Separate data, credentials, cookie host and port for the interactive demo.
if [[ ${1:-} == --demo ]]; then
  shift
  qa="$root/.local/roles-demo"
  export COMPOSE_PROJECT_NAME=iso-roles-demo APP_IMAGE=iso-roles-demo-app:1.0 SEED_PROFILE=demo PORT=8443
fi
mkdir -p "$qa"/{deploy,web,docs/screens}
unset COMPOSE_FILE COMPOSE_ENV_FILES
if [[ ${1:-} == init ]]; then
  cp -r Dockerfile .dockerignore .env.example alembic.ini requirements.lock migrations server tests deploy compose.yaml "$qa/"
  cp -r web/{dist,Dockerfile.static,*.cjs} "$qa/web/"
  if [[ $SEED_PROFILE == demo ]]; then
    cat > "$qa/compose.override.yaml" <<END
services:
  api:
    environment:
      ORIGIN: https://127.0.0.1:$PORT
  verify:
    environment:
      ORIGIN: https://127.0.0.1:$PORT
END
  else
    cat > "$qa/compose.override.yaml" <<END
services:
  web_app:
    ports: !reset []
  browser:
    volumes:
      - "$root/web:/work:ro"
END
  fi
  cd "$qa"
  PREBUILT_WEB=1 bash deploy/init.sh
  docker compose exec -T api python - <<'PYTHON'
import socket,time
for _ in range(60):
    try:
        socket.create_connection(("localhost",8000),1).close()
        break
    except OSError:
        time.sleep(1)
else:
    raise SystemExit("API not ready")
PYTHON
  if [[ $SEED_PROFILE == demo ]]; then
    docker compose run --rm --no-deps migrate python -m tests.demo_roles
    echo "Демонстрация ролей на https://127.0.0.1:$PORT"
  fi
  exit
fi
cd "$qa"
test -f compose.override.yaml
if [[ ${1:-} == screens ]]; then
  mkdir -p "$root/docs/screens/navigation"
  cp docs/screens/*.png "$root/docs/screens/navigation/"
elif [[ ${1:-} == suite ]]; then
  bash deploy/run-tests.sh
else
  docker compose "$@"
fi
