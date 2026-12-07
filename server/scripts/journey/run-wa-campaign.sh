#!/usr/bin/env bash
# Runs the WhatsApp campaign check (wa-campaign-check.mts) against a THROWAWAY database
# localhost. Never touches swiftloan_db and never calls Meta. The database is built with `prisma migrate deploy`,
# so the 20261204140000_wa_campaigns migration itself is exercised, compared with schema.prisma (no drift
# allowed) and run a second time to prove it is safe to repeat.
#
#   cd server && bash scripts/journey/run-wa-campaign.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_wacampaign_test
TEST_URL=$(echo "$BASE" | sed -E "s#/[A-Za-z0-9_]+(\?|\$)#/$DB\1#")
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+(\?.*)?$#/postgres#')
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS '"$DB"'" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma migrate deploy >/dev/null
if ! DATABASE_URL="$TEST_URL" npx prisma migrate diff --from-url "$TEST_URL" --to-schema-datamodel prisma/schema.prisma --exit-code >/dev/null 2>&1; then
  echo "FAIL  the migrations and schema.prisma disagree:"
  DATABASE_URL="$TEST_URL" npx prisma migrate diff --from-url "$TEST_URL" --to-schema-datamodel prisma/schema.prisma --script || true
  exit 1
fi
echo "PASS  the migrations match schema.prisma (no drift)"
psql "${TEST_URL%%\?*}" -q -v ON_ERROR_STOP=1 -f prisma/migrations/20261204140000_wa_campaigns/migration.sql 2>/dev/null
echo "PASS  migration 20261204140000_wa_campaigns is safe to run twice"
DATABASE_URL="$TEST_URL" \
  SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true NODE_ENV=development META_ADS_TOKEN= \
  node --import tsx scripts/journey/wa-campaign-check.mts
