#!/usr/bin/env bash
# Runs the review-profile check (review-profile-check.mts) against a THROWAWAY database and a FAKE lookup server on
# localhost. Never touches swiftloan_db, never calls a provider. The database is built with `prisma migrate deploy`,
# so the 20261214120000_test_number_review_profile migration itself is exercised and compared with schema.prisma.
#
#   cd server && bash scripts/journey/run-review-profile.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE=$(grep -E '^DATABASE_URL' .env | sed -E 's/^DATABASE_URL="?//; s/"$//')
case "$BASE" in *localhost*|*127.0.0.1*) ;; *) echo "refusing: DATABASE_URL in .env is not a local database"; exit 1;; esac
DB=swiftloan_reviewprofile_test
TEST_URL=$(echo "$BASE" | sed -E "s#/[A-Za-z0-9_]+(\?|\$)#/$DB\1#")
ADMIN_URL=$(echo "$BASE" | sed -E 's#/[A-Za-z0-9_]+(\?.*)?$#/postgres#')
psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS '"$DB"'" >/dev/null 2>&1 || true' EXIT
DATABASE_URL="$TEST_URL" npx prisma migrate deploy >/dev/null
DRIFT=$(DATABASE_URL="$TEST_URL" npx prisma migrate diff --from-url "$TEST_URL" --to-schema-datamodel prisma/schema.prisma --script 2>/dev/null | grep -i "TestLoginNumber" || true)
if [ -n "$DRIFT" ]; then echo "FAIL  migration and schema.prisma disagree:"; echo "$DRIFT"; exit 1; fi
echo "PASS  migration 20261214120000_test_number_review_profile matches schema.prisma"
DATABASE_URL="$TEST_URL" SMS_PROVIDER= AURIX_AUTH_BASE_URL= AURIX_OFFERS_BASE_URL= AURIX_AUDIENCE_SECRET_CODE= REDIS_URL= \
  NUDGES_DISABLED=true JOBS_DISABLED=true NODE_ENV=development DIGITAP_ENABLED=true DIGITAP_CLIENT_ID=test-id DIGITAP_CLIENT_SECRET=test-secret \
  DIGITAP_TEST_NAMES= DIGITAP_NAME_FALLBACK=0 TEST_LOGIN_OTP=424242 REVIEW_LOGIN_PHONE= REVIEW_LOGIN_OTP= DEV_MASTER_OTP= \
  node --import tsx scripts/journey/review-profile-check.mts
