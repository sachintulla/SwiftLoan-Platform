#!/usr/bin/env bash
# Runs the deleted-account backup check (deleted-account-check.mts) against a THROWAWAY database (never swiftloan_db).
# Builds it with `prisma migrate deploy`, checks there is no drift from schema.prisma and that the migration can run twice.
#
#   cd server && bash scripts/journey/run-deleted-account.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_deletedacct_test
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
psql "${TEST_URL%%\?*}" -q -v ON_ERROR_STOP=1 -f prisma/migrations/20261210120000_deleted_account_backup/migration.sql 2>/dev/null
echo "PASS  migration 20261210120000_deleted_account_backup is safe to run twice"
DATABASE_URL="$TEST_URL" \
  SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true NODE_ENV=development SMTP_HOST= SMTP_USER= SMTP_PASS= MAIL_FROM= SUPPORT_NOTIFY_TO= WEBSITE_URL= \
  node --import tsx scripts/journey/deleted-account-check.mts
