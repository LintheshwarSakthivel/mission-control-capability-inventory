#!/usr/bin/env bash
# Starts the AI Capability Catalogue: database (Docker), backend API and frontend UI.
#
#   ./run.sh            start everything; Ctrl+C stops the API and UI (the database keeps running)
#   ./run.sh --no-seed  start without loading the example and market data
#   ./run.sh stop       stop the database container
#
# Logs: logs/api.log, logs/ui.log, logs/seed.log
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
API_PORT=3000
UI_PORT=5173
LOG_DIR="$ROOT/logs"
DB_CONTAINER=mission2-catalog-db

info() { printf '\033[1m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# Value of KEY in the root .env, or DEFAULT.
env_value() {
  local value
  value=$(grep "^$1=" "$ROOT/.env" 2>/dev/null | cut -d= -f2- || true)
  printf '%s' "${value:-$2}"
}

# Waits up to SECONDS for URL to answer.
wait_for() {
  for _ in $(seq 1 "$2"); do
    curl -s -o /dev/null "$1" && return 0
    sleep 1
  done
  return 1
}

cd "$ROOT"

case "${1:-}" in
  stop) docker compose stop; exit 0 ;;
  --no-seed) SEED=false ;;
  "") SEED=true ;;
  *) fail "Unknown option: $1 (use --no-seed or stop)" ;;
esac

# ---------------------------------------------------------------------
# Prerequisites
# ---------------------------------------------------------------------
command -v docker >/dev/null || fail "Docker is not installed"
docker info >/dev/null 2>&1 || fail "Docker is not running. Start Docker Desktop and try again"
command -v node >/dev/null || fail "Node.js is not installed"
node_major=$(node -p 'process.versions.node.split(".")[0]')
(( node_major >= 22 )) || fail "Node.js 22 or later is needed (found $(node -v))"
for port in $API_PORT $UI_PORT; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "Port $port is already in use. See: lsof -nP -iTCP:$port -sTCP:LISTEN"
  fi
done
mkdir -p "$LOG_DIR"

# ---------------------------------------------------------------------
# 1. Database
# ---------------------------------------------------------------------
if [[ ! -f .env ]]; then
  info "Creating .env with a new database password"
  printf 'POSTGRES_DB=capability_catalog\nPOSTGRES_USER=catalog_admin\nPOSTGRES_PASSWORD=%s\nPOSTGRES_PORT=5432\n' \
    "$(openssl rand -hex 16)" > .env
  chmod 600 .env
fi

info "Starting the database"
docker compose up -d
status=""
for _ in $(seq 1 60); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null || true)
  [[ "$status" == healthy ]] && break
  sleep 2
done
[[ "$status" == healthy ]] || fail "The database did not become healthy. See: docker compose logs postgres"

# ---------------------------------------------------------------------
# 2. Backend
# ---------------------------------------------------------------------
cd "$ROOT/catalog-api"
if [[ ! -d node_modules ]]; then
  info "Installing backend dependencies"
  npm install --no-audit --no-fund
fi
if [[ ! -f .env ]]; then
  info "Creating catalog-api/.env"
  printf 'DATABASE_URL="postgresql://%s:%s@localhost:%s/%s?schema=catalog"\n' \
    "$(env_value POSTGRES_USER catalog_admin)" "$(env_value POSTGRES_PASSWORD '')" \
    "$(env_value POSTGRES_PORT 5432)" "$(env_value POSTGRES_DB capability_catalog)" > .env
  chmod 600 .env
fi
if [[ ! -d generated ]]; then
  info "Generating the Prisma client"
  npx prisma generate > "$LOG_DIR/prisma.log" 2>&1 || fail "prisma generate failed. See logs/prisma.log"
fi
if $SEED; then
  info "Loading example and market data (records that already exist are skipped)"
  : > "$LOG_DIR/seed.log"
  npm run -s seed >> "$LOG_DIR/seed.log" 2>&1 || info "Some examples were not loaded. See logs/seed.log"
  npm run -s seed:market-data >> "$LOG_DIR/seed.log" 2>&1 || info "Some market data was not loaded. See logs/seed.log"
  printf '    %s loaded, %s already present\n' \
    "$(grep -c ': loaded ' "$LOG_DIR/seed.log" || true)" "$(grep -c 'already loaded' "$LOG_DIR/seed.log" || true)"
fi

info "Starting the backend API"
HOST=127.0.0.1 PORT=$API_PORT ./node_modules/.bin/tsx src/server.ts > "$LOG_DIR/api.log" 2>&1 &
API_PID=$!

# ---------------------------------------------------------------------
# 3. Frontend
# ---------------------------------------------------------------------
cd "$ROOT/catalog-ui"
if [[ ! -d node_modules ]]; then
  info "Installing frontend dependencies"
  npm install --no-audit --no-fund
fi

info "Starting the frontend"
./node_modules/.bin/vite > "$LOG_DIR/ui.log" 2>&1 &
UI_PID=$!

stop_apps() {
  trap - EXIT INT TERM
  info "Stopping the API and UI (the database keeps running; './run.sh stop' stops it)"
  kill "$API_PID" "$UI_PID" 2>/dev/null || true
  wait "$API_PID" "$UI_PID" 2>/dev/null || true
}
trap stop_apps EXIT
trap 'stop_apps; exit 0' INT TERM

wait_for "http://127.0.0.1:$API_PORT/health" 30 || fail "The API did not start. See logs/api.log"
wait_for "http://127.0.0.1:$UI_PORT/" 30 || fail "The UI did not start. See logs/ui.log"

cat <<EOF

  Everything is running:
    Frontend   http://127.0.0.1:$UI_PORT
    API        http://127.0.0.1:$API_PORT   (try /health, /capabilities)
    Database   127.0.0.1:$(env_value POSTGRES_PORT 5432)   (container $DB_CONTAINER)

  Logs are in logs/. Press Ctrl+C to stop the API and UI.

EOF

# Run until Ctrl+C, or until the API or UI exits on its own.
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$UI_PID" 2>/dev/null; do
  sleep 1
done
fail "The API or UI stopped unexpectedly. See logs/api.log and logs/ui.log"
