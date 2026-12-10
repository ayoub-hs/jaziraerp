#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${DATABASE_PATH:-$(mktemp -u /tmp/jazira-e2e-XXXXXX.sqlite)}"
cleanup() {
  rm -f "$DB" "$DB-wal" "$DB-shm"
}
trap cleanup EXIT

DATABASE_PATH="$DB" npx tsx scripts/seed_e2e.ts
DATABASE_PATH="$DB" HARDWARE_DISABLED=1 HOST=127.0.0.1 PORT="${E2E_SERVER_PORT:-3012}" npx tsx server/index.ts
