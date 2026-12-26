#!/usr/bin/env bash
set -euo pipefail

# Non-destructive PostgreSQL backup & restore verification drill.
# Usage:
#   SOURCE_DATABASE_URL="postgres://..." \
#   RESTORE_DATABASE_URL="postgres://localhost:5432/uno_restore_drill" \
#   ./scripts/verify-backup-restore.sh

if [[ -z "${SOURCE_DATABASE_URL:-}" ]]; then
  echo "ERROR: SOURCE_DATABASE_URL is required." >&2
  exit 1
fi

if [[ -z "${RESTORE_DATABASE_URL:-}" ]]; then
  echo "ERROR: RESTORE_DATABASE_URL is required (must be an isolated scratch/staging DB)." >&2
  exit 1
fi

if [[ "$SOURCE_DATABASE_URL" == "$RESTORE_DATABASE_URL" ]]; then
  echo "ERROR: Refusing to run because RESTORE_DATABASE_URL matches SOURCE_DATABASE_URL." >&2
  exit 1
fi

if [[ "$RESTORE_DATABASE_URL" == *"railway.app"* || "$RESTORE_DATABASE_URL" == *"rlwy.net"* ]]; then
  if [[ "${ALLOW_REMOTE_RESTORE_DRILL:-false}" != "true" ]]; then
    echo "ERROR: Refusing to restore into a Railway host without ALLOW_REMOTE_RESTORE_DRILL=true." >&2
    exit 1
  fi
fi

DUMP_FILE="$(mktemp /tmp/uno-data-backup-drill-XXXXXX.dump)"
trap 'rm -f "$DUMP_FILE"' EXIT

echo "[1/4] Taking custom-format pg_dump from SOURCE_DATABASE_URL..."
START_TS=$(date +%s)
pg_dump --format=custom --no-owner --no-privileges --file="$DUMP_FILE" "$SOURCE_DATABASE_URL"
DUMP_SIZE=$(wc -c < "$DUMP_FILE")
echo "      Dump created (${DUMP_SIZE} bytes)."

echo "[2/4] Restoring into RESTORE_DATABASE_URL..."
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$RESTORE_DATABASE_URL" "$DUMP_FILE"

echo "[3/4] Comparing core table row counts..."
TABLES=(users workspaces workspace_members connections metrics_daily dashboards api_keys audit_logs)
for tbl in "${TABLES[@]}"; do
  SRC_CNT=$(psql "$SOURCE_DATABASE_URL" -Atc "SELECT COUNT(*) FROM ${tbl};" 2>/dev/null || echo "missing")
  RST_CNT=$(psql "$RESTORE_DATABASE_URL" -Atc "SELECT COUNT(*) FROM ${tbl};" 2>/dev/null || echo "missing")
  echo "      ${tbl}: source=${SRC_CNT} restored=${RST_CNT}"
  if [[ "$SRC_CNT" != "$RST_CNT" ]]; then
    echo "WARNING: Row count mismatch for ${tbl} (live writes may have occurred during dump)." >&2
  fi
done

END_TS=$(date +%s)
echo "[4/4] Drill complete in $((END_TS - START_TS))s. Remember to drop/wipe the scratch restore database."
