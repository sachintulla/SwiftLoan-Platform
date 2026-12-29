#!/usr/bin/env bash
# Card offer + card referral programme, end to end (card-referral-check.mts) against a THROWAWAY database (never swiftloan_db).
# Builds it with `prisma migrate deploy`, checks there is no drift from schema.prisma and that the migration can run twice.
#
#   cd server && bash scripts/journey/run-card-referral.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_cardref_test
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
psql "${TEST_URL%%\?*}" -q -v ON_ERROR_STOP=1 -f prisma/migrations/20261228120000_card_offer_referrals/migration.sql 2>/dev/null
echo "PASS  migration 20261228120000_card_offer_referrals is safe to run twice"
DATABASE_URL="$TEST_URL" \
  SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true JOBS_DISABLED=true NODE_ENV=development SMTP_HOST= SMTP_USER= SMTP_PASS= \
  CARD_OFFER_URL="https://partner.test/apply/?utm_org_code=TEST" CARD_OFFER_CLICK_PARAM=sub_id CARD_OFFER_ENABLED= CARD_REFERRAL_ENABLED= \
  PUBLIC_BASE_URL="https://api.example.test" ANDROID_STORE_URL="https://play.google.com/store/apps/details?id=ai.swiftloan.app" \
  node --import tsx scripts/journey/card-referral-check.mts
