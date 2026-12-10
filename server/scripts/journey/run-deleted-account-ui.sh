#!/usr/bin/env bash
# Builds the THROWAWAY database swiftloan_deletedacct_ui for looking at Admin -> Deleted accounts locally.
# Step 1 (no server needed):   bash scripts/journey/run-deleted-account-ui.sh db
# Step 2 (server running on it): DELETED_UI_ADMIN_PASSWORD=<choose one> bash scripts/journey/run-deleted-account-ui.sh seed
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=swiftloan_deletedacct_ui
URL="postgresql://$(whoami)@localhost:5432/$DB?schema=public"
case "${1:-}" in
  db)   psql "postgresql://$(whoami)@localhost:5432/postgres" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
        DATABASE_URL="$URL" npx prisma migrate deploy >/dev/null && echo "ready: $DB";;
  seed) DATABASE_URL="$URL" API_BASE="${API_BASE:-http://localhost:4000}" node --import tsx scripts/journey/deleted-account-ui-seed.mts;;
  drop) psql "postgresql://$(whoami)@localhost:5432/postgres" -qc "DROP DATABASE IF EXISTS $DB" && echo dropped;;
  *) echo "usage: $0 db|seed|drop"; exit 1;;
esac
