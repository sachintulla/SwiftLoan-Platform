-- Every column that holds a User id now has a real foreign key to "User"(id).
-- Before this they were plain text: the database never checked them, and rows kept pointing at accounts that had been
-- deleted (prod, 2 Dec 2026: ActivityEvent 14,984, OnboardingFunnel 431, PanRecord 195, Session 32, Customer 15,
-- AppDownload 1; Lead, PartnerReferral, RevasureLead 0).
--
--   SET NULL when the account is deleted (the row stays, no longer tied to anyone):
--     Customer.userId, Lead.convertedUserId, AppDownload.matchedUserId, Session.userId, ActivityEvent.userId,
--     OnboardingFunnel.userId, PanRecord.ownerUserId
--   CASCADE (the row goes with the account; account deletion already deletes these explicitly, and the column is required):
--     PartnerReferral.userId, RevasureLead.userId
--   No foreign key on purpose: AuditLog.userId (the audit trail must outlive the account).
--
-- Step 1 empties ids that point at an account that no longer exists (it does not delete any row), otherwise the
-- constraints cannot be added. PartnerReferral / RevasureLead have none on prod; their userId is required, so an
-- orphan there would make this migration fail rather than be guessed at.
-- Additive and safe to run twice.

-- 1. Orphan ids -> NULL
UPDATE "Customer"         x SET "userId" = NULL          WHERE "userId" IS NOT NULL          AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."userId");
UPDATE "Lead"             x SET "convertedUserId" = NULL WHERE "convertedUserId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."convertedUserId");
UPDATE "AppDownload"      x SET "matchedUserId" = NULL   WHERE "matchedUserId" IS NOT NULL   AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."matchedUserId");
UPDATE "Session"          x SET "userId" = NULL          WHERE "userId" IS NOT NULL          AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."userId");
UPDATE "ActivityEvent"    x SET "userId" = NULL          WHERE "userId" IS NOT NULL          AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."userId");
UPDATE "OnboardingFunnel" x SET "userId" = NULL          WHERE "userId" IS NOT NULL          AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."userId");
UPDATE "PanRecord"        x SET "ownerUserId" = NULL     WHERE "ownerUserId" IS NOT NULL     AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = x."ownerUserId");

-- 2. Indexes the two unindexed columns need (deleting an account looks rows up by them)
CREATE INDEX IF NOT EXISTS "Lead_convertedUserId_idx" ON "Lead"("convertedUserId");
CREATE INDEX IF NOT EXISTS "AppDownload_matchedUserId_idx" ON "AppDownload"("matchedUserId");

-- 3. Foreign keys
DO $$
DECLARE
  fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('Customer',         'userId',          'SET NULL'),
    ('Lead',             'convertedUserId', 'SET NULL'),
    ('AppDownload',      'matchedUserId',   'SET NULL'),
    ('Session',          'userId',          'SET NULL'),
    ('ActivityEvent',    'userId',          'SET NULL'),
    ('OnboardingFunnel', 'userId',          'SET NULL'),
    ('PanRecord',        'ownerUserId',     'SET NULL'),
    ('PartnerReferral',  'userId',          'CASCADE'),
    ('RevasureLead',     'userId',          'CASCADE')
  ) AS t(tbl, col, on_delete)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.tbl || '_' || fk.col || '_fkey') THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES "User"("id") ON DELETE %s ON UPDATE CASCADE',
        fk.tbl, fk.tbl || '_' || fk.col || '_fkey', fk.col, fk.on_delete);
    END IF;
  END LOOP;
END $$;

-- Leads whose number has an account but were never linked to it: link them (the lead form now links at creation).
UPDATE "Lead" l SET "convertedUserId" = u.id
FROM "User" u
WHERE l."convertedUserId" IS NULL AND l.phone IS NOT NULL AND u.phone = l.phone;
