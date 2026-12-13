-- Deleted-account backup (owner, 2026-12-10): a sealed, encrypted copy of a person's details is saved in the same
-- transaction that deletes their account. Kept permanently for now; super admins read it in Admin -> Deleted accounts.
-- Additive and safe to run twice. Deploy WITH the code: the delete routes write this table, so code without it fails deletes.
CREATE TABLE IF NOT EXISTS "DeletedAccount" (
  "id" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "source" TEXT NOT NULL,
  "deletedBy" TEXT,
  "reasonCode" TEXT,
  "reasonDetails" TEXT,
  "formerUserId" TEXT,
  "displayName" TEXT,
  "phone" TEXT,
  "phoneLast4" TEXT,
  "statusKey" TEXT,
  "statusLabel" TEXT,
  "statusDetail" TEXT,
  "leftOffKey" TEXT,
  "leftOffLabel" TEXT,
  "leftOffAt" TIMESTAMP(3),
  "leftOffReason" TEXT,
  "lastAppRef" TEXT,
  "lastAppAmount" INTEGER,
  "lastAppStatus" TEXT,
  "accountCreatedAt" TIMESTAMP(3),
  "hadApplication" BOOLEAN NOT NULL DEFAULT false,
  "hadLoan" BOOLEAN NOT NULL DEFAULT false,
  "hadActiveLoan" BOOLEAN NOT NULL DEFAULT false,
  "counts" JSONB,
  "snapshotVersion" INTEGER NOT NULL DEFAULT 1,
  "sizeBytes" INTEGER NOT NULL DEFAULT 0,
  "dataEnc" TEXT NOT NULL,
  CONSTRAINT "DeletedAccount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DeletedAccount_deletedAt_idx" ON "DeletedAccount"("deletedAt");
CREATE INDEX IF NOT EXISTS "DeletedAccount_phone_idx" ON "DeletedAccount"("phone");
CREATE INDEX IF NOT EXISTS "DeletedAccount_phoneLast4_idx" ON "DeletedAccount"("phoneLast4");
CREATE INDEX IF NOT EXISTS "DeletedAccount_statusKey_idx" ON "DeletedAccount"("statusKey");
