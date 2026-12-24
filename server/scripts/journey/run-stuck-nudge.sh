#!/usr/bin/env bash
# Automatic "stuck" pushes: recent people only, nothing while Upshot is off, old queue never sent. THROWAWAY database, fake Upshot.
#   cd server && bash scripts/journey/run-stuck-nudge.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_stuck_nudge_test
TEST_URL=$(echo "$BASE" | sed -E "s#/[A-Za-z0-9_]+\\?#/$DB?#")
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+\?.*#/postgres#')
case "$TEST_URL" in *"/$DB?"*) ;; *) echo "refusing: could not build the throwaway database address"; exit 1;; esac
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS '$DB'" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma db push --skip-generate >/dev/null
DATABASE_URL="$TEST_URL" SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= META_ADS_TOKEN= \
  NODE_ENV=development node --import tsx scripts/journey/stuck-nudge-check.mts
