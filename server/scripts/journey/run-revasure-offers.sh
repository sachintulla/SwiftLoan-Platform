#!/usr/bin/env bash
# Runs the Revasure offers check (revasure-offers-check.mts) against a THROWAWAY database and FAKE Revasure /
# AryseFin / lender servers on localhost. Never touches swiftloan_db and contacts nothing real.
#
#   cd server && bash scripts/journey/run-revasure-offers.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
TEST_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+\?#/swiftloan_revasure_test?#')
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+\?.*#/postgres#')
psql "$ADMIN_URL" -qc 'DROP DATABASE IF EXISTS swiftloan_revasure_test' -c 'CREATE DATABASE swiftloan_revasure_test'
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS swiftloan_revasure_test" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma db push --skip-generate --accept-data-loss >/dev/null
# Every provider off; the check sets the Revasure / AryseFin settings itself, pointing at its own fake server.
DATABASE_URL="$TEST_URL" SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= YUBI_ENABLED=false \
  DIGITAP_ENABLED=false NUDGES_DISABLED=true JOBS_DISABLED=true NODE_ENV=development \
  node --import tsx scripts/journey/revasure-offers-check.mts
