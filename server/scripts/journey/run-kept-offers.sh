#!/usr/bin/env bash
# Runs the kept-offers check (kept-offers-check.mts) against a THROWAWAY database with the mock lender. Never touches
# swiftloan_db and contacts nothing real. The database is built with `prisma migrate deploy`, so the
# 20261215120000_test_number_kept_offers migration itself is exercised and compared with schema.prisma.
#
#   cd server && bash scripts/journey/run-kept-offers.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_keptoffers_test
TEST_URL=$(echo "$BASE" | sed -E "s#/[A-Za-z0-9_]+(\?|\$)#/$DB\1#")
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+(\?.*)?$#/postgres#')
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS '"$DB"'" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma migrate deploy >/dev/null
DRIFT=$(DATABASE_URL="$TEST_URL" npx prisma migrate diff --from-url "$TEST_URL" --to-schema-datamodel prisma/schema.prisma --script 2>/dev/null | grep -i "TestLoginNumber" || true)
if [ -n "$DRIFT" ]; then echo "FAIL  migration and schema.prisma disagree:"; echo "$DRIFT"; exit 1; fi
echo "PASS  migration 20261215120000_test_number_kept_offers matches schema.prisma"
DATABASE_URL="$TEST_URL" SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= YUBI_ENABLED=false \
  REVASURE_ENABLED=false DIGITAP_ENABLED=false NUDGES_DISABLED=true JOBS_DISABLED=true NODE_ENV=development LENDER_PROVIDER=mock \
  REVIEW_LOGIN_PHONE= REVIEW_LOGIN_OTP= TEST_LOGIN_OTP=424242 KEPT_OFFERS_DELAY_MS=400 \
  node --import tsx scripts/journey/kept-offers-check.mts
