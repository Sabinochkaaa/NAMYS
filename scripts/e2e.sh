#!/usr/bin/env bash
# Полный E2E на чистой базе: миграции → синтетические данные → сервер → Playwright.
set -euo pipefail
cd "$(dirname "$0")/.."
DB_URL="${E2E_DATABASE_URL:?укажите E2E_DATABASE_URL (пустая тестовая база)}"
PORT="${E2E_PORT:-8099}"
psql "$DB_URL" -qc 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;' >/dev/null
npm run build >/dev/null
SEED_FILE="$(mktemp)"
DATABASE_URL="$DB_URL" APP_ENV=development SEED_JSON=1 node server/dist/scripts/seed-demo.js | sed -n 's/^SEED_JSON=//p' > "$SEED_FILE"
DATABASE_URL="$DB_URL" PORT="$PORT" POW_DIFFICULTY=10 APP_ENV=development node server/dist/index.js > /tmp/namys-e2e-server.log 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; rm -f "$SEED_FILE"' EXIT
for i in $(seq 1 40); do curl -sf "localhost:$PORT/healthz" >/dev/null && break; sleep 0.5; done
BASE_URL="http://localhost:$PORT" SEED_FILE="$SEED_FILE" npx playwright test "$@"
