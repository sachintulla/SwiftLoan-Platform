#!/usr/bin/env bash
# Applies database migrations for a deploy, and heals the two "already exists" cases WITHOUT ever
# marking a brand-new migration as done.
#
#   PRISMA="<command that runs prisma against the target DB>" \
#   NEW_MIGRATIONS="<migration folders added by this push, space separated; '?' when unknown>" \
#     bash scripts/deploy-migrate.sh
#
# What used to happen (dev, 2 Dec 2026): any "already exists" error made the deploy mark EVERY
# migration as applied without running it. Two new migrations were flagged done and their tables
# were never created. The rules now:
#
#   1. Normal deploy: `migrate deploy` runs whatever is pending. Nothing else happens.
#   2. One migration fails with "already exists" while the ledger has rows: only THAT migration is
#      marked applied (its objects are there), and `migrate deploy` runs again, so later
#      migrations still run their SQL.
#   3. The ledger is empty but the schema exists (a restored or re-pointed database): every
#      migration is marked applied EXCEPT the ones this push added, which then run normally.
#      Old migrations are never re-run in this case: several of them change data (for example the
#      paise-to-rupees conversion) and must not run twice.
#   Anything else, or when it cannot tell which migrations are new: stop the deploy.
set -uo pipefail
: "${PRISMA:?set PRISMA to the command that runs prisma}"
NEW_MIGRATIONS="${NEW_MIGRATIONS:-?}"
MAX_SINGLE_HEALS="${MAX_SINGLE_HEALS:-5}"
DIR="${MIGRATIONS_DIR:-prisma/migrations}"

all_migrations() { ls "$DIR" | grep -E '^[0-9]{14}_' | sort; }
is_new() { case " $NEW_MIGRATIONS " in *" $1 "*) return 0;; *) return 1;; esac; }
fail() { echo "::error::$1"; exit 1; }

pending_count() { $PRISMA migrate status 2>&1 | grep -cE '^[0-9]{14}_[0-9A-Za-z_]+\s*$' || true; }
# Tables the database already has (the ledger table itself is not counted by prisma).
existing_tables() { $PRISMA migrate diff --from-empty --to-schema-datasource prisma/schema.prisma --script 2>/dev/null | grep -c 'CREATE TABLE' || true; }

# Rule 3 is checked BEFORE anything runs: with an empty ledger, `migrate deploy` would start
# re-running the old migrations from the first one (the ones written to be safe to repeat would
# simply run again, data changes included) long before any error stopped it.
total=$(all_migrations | wc -l | tr -d ' ')
if [ "$(pending_count)" -ge "$total" ] && [ "$(existing_tables)" -gt 0 ]; then
  [ "$NEW_MIGRATIONS" != "?" ] || fail "the migration ledger is empty but the database has tables, and this deploy cannot tell which migrations are new, so it will not guess. Mark the existing ones by hand (prisma migrate resolve --applied <name>), then re-run."
  echo "The migration ledger is empty but the schema exists: marking the existing migrations as applied WITHOUT running them. New in this push (these will RUN): ${NEW_MIGRATIONS:-none}"
  for m in $(all_migrations); do
    if is_new "$m"; then echo "  left to run: $m"; continue; fi
    $PRISMA migrate resolve --applied "$m" >/dev/null 2>&1 || fail "could not mark $m as applied."
  done
fi

healed=0
while true; do
  if out=$($PRISMA migrate deploy 2>&1); then
    echo "$out" | grep -vE '^\s*$|Update available|major update|pris\.ly|npm i |^[┌│└]' | tail -n 6
    break
  fi
  echo "$out"
  echo "$out" | grep -qiE 'already exists' || fail "migrate deploy failed and it is not an 'already exists' case. Nothing was marked as applied."
  failing=$(echo "$out" | grep -oE 'Migration name: [0-9]{14}_[0-9A-Za-z_]+' | head -1 | awk '{print $3}')
  [ -n "$failing" ] || fail "migrate deploy failed with 'already exists' but did not name the migration. Nothing was marked as applied."

  is_new "$failing" && fail "the NEW migration $failing failed with 'already exists'. It is not marked as applied: make it safe to run twice (IF NOT EXISTS) or fix the database, then re-run."
  [ "$healed" -lt "$MAX_SINGLE_HEALS" ] || fail "more than $MAX_SINGLE_HEALS migrations failed with 'already exists'. Stopping instead of marking more."
  echo "Migration $failing: its objects already exist. Marking ONLY this one as applied, then running the rest."
  $PRISMA migrate resolve --applied "$failing" || fail "could not mark $failing as applied."
  healed=$((healed + 1))
done

# Last check: anything the code expects that the database does not have. A warning, not a stop:
# an older database can differ for reasons that are not this deploy's.
missing=$($PRISMA migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script 2>/dev/null | grep -vE '^\s*$|^--' || true)
if [ -n "$missing" ]; then
  echo "::warning::The database does not match schema.prisma after the migrations. SQL that would bring it in line:"
  echo "$missing" | head -n 40
fi
exit 0
