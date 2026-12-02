#!/usr/bin/env bash
# Runs the email-verification check (email-verify-check.mts) against a THROWAWAY database and a FAKE mail server on
# localhost. Never touches swiftloan_db and never sends a real email. The database is built with `prisma migrate deploy`,
# so the 20261202130000_email_verification migration itself is exercised, compared with schema.prisma (no drift
# allowed) and run a second time to prove it is safe to repeat.
#
#   cd server && bash scripts/journey/run-email-verify.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_emailverify_test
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
psql "${TEST_URL%%\?*}" -q -v ON_ERROR_STOP=1 -f prisma/migrations/20261202130000_email_verification/migration.sql 2>/dev/null
echo "PASS  migration 20261202130000_email_verification is safe to run twice"
DATABASE_URL="$TEST_URL" \
  SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true NODE_ENV=development SMTP_HOST= SMTP_USER= SMTP_PASS= MAIL_FROM= SUPPORT_NOTIFY_TO= WEBSITE_URL= \
  node --import tsx scripts/journey/email-verify-check.mts
