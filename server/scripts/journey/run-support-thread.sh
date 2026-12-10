#!/usr/bin/env bash
# Runs the support-conversation check (support-thread-check.mts) against a THROWAWAY database and a FAKE mail server on
# localhost. Never touches swiftloan_db and never sends a real email. The database is built with `prisma migrate deploy`,
# so the 20261201120000_support_ticket_conversation migration itself is exercised, compared with schema.prisma (no drift
# allowed for the new table / columns), and run a second time on top of old-style data to prove the back-fill and that
# it is safe to repeat.
#
#   cd server && bash scripts/journey/run-support-thread.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_supportthread_test
TEST_URL=$(echo "$BASE" | sed -E "s#/[A-Za-z0-9_]+(\?|\$)#/$DB\1#")
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+(\?.*)?$#/postgres#')
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS '"$DB"'" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma migrate deploy >/dev/null
DRIFT=$(DATABASE_URL="$TEST_URL" npx prisma migrate diff --from-url "$TEST_URL" --to-schema-datamodel prisma/schema.prisma --script 2>/dev/null | grep -i "TicketMessage\|SupportTicket" || true)
if [ -n "$DRIFT" ]; then echo "FAIL  migration and schema.prisma disagree:"; echo "$DRIFT"; exit 1; fi
echo "PASS  migration 20261201120000_support_ticket_conversation matches schema.prisma"
DATABASE_URL="$TEST_URL" MIGRATION_SQL="prisma/migrations/20261201120000_support_ticket_conversation/migration.sql" PSQL_URL="${TEST_URL%%\?*}" \
  SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true NODE_ENV=development SMTP_HOST= SMTP_USER= SMTP_PASS= MAIL_FROM= SUPPORT_NOTIFY_TO= SUPPORT_NOTIFY_CC= WEBSITE_URL= \
  node --import tsx scripts/journey/support-thread-check.mts
