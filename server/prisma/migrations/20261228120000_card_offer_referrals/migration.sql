-- Partner credit card offer + card referral programme (additive, safe to run twice).
CREATE TABLE IF NOT EXISTS "CardLead" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clickId" TEXT NOT NULL,
    "surface" TEXT NOT NULL DEFAULT 'app',
    "placement" TEXT,
    "clicks" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'clicked',
    "statusSource" TEXT,
    "statusHistory" JSONB,
    "issuedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "firstClickAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastClickAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CardLead_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CardLead_userId_key" ON "CardLead"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "CardLead_clickId_key" ON "CardLead"("clickId");
CREATE INDEX IF NOT EXISTS "CardLead_status_updatedAt_idx" ON "CardLead"("status", "updatedAt");

CREATE TABLE IF NOT EXISTS "CardReferralCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "linkOpens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CardReferralCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CardReferralCode_userId_key" ON "CardReferralCode"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "CardReferralCode_code_key" ON "CardReferralCode"("code");

CREATE TABLE IF NOT EXISTS "CardReferralPayout" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "friends" INTEGER NOT NULL,
    "upiId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "reason" TEXT,
    "reference" TEXT,
    "decidedBy" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    CONSTRAINT "CardReferralPayout_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CardReferralPayout_status_requestedAt_idx" ON "CardReferralPayout"("status", "requestedAt");
CREATE INDEX IF NOT EXISTS "CardReferralPayout_userId_idx" ON "CardReferralPayout"("userId");

CREATE TABLE IF NOT EXISTS "CardReferral" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "refereeId" TEXT,
    "code" TEXT NOT NULL,
    "friendName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'joined',
    "reason" TEXT,
    "via" TEXT NOT NULL DEFAULT 'code',
    "rewardAmount" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "payoutId" TEXT,
    "decidedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CardReferral_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CardReferral_refereeId_key" ON "CardReferral"("refereeId");
CREATE INDEX IF NOT EXISTS "CardReferral_referrerId_status_idx" ON "CardReferral"("referrerId", "status");
CREATE INDEX IF NOT EXISTS "CardReferral_status_expiresAt_idx" ON "CardReferral"("status", "expiresAt");
CREATE INDEX IF NOT EXISTS "CardReferral_payoutId_idx" ON "CardReferral"("payoutId");

CREATE TABLE IF NOT EXISTS "CardReferralBlock" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CardReferralBlock_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CardReferralBlock_userId_key" ON "CardReferralBlock"("userId");

DO $$
DECLARE fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('CardLead', 'CardLead_userId_fkey', 'userId', 'User', 'CASCADE'),
    ('CardReferralCode', 'CardReferralCode_userId_fkey', 'userId', 'User', 'CASCADE'),
    ('CardReferralPayout', 'CardReferralPayout_userId_fkey', 'userId', 'User', 'CASCADE'),
    ('CardReferral', 'CardReferral_referrerId_fkey', 'referrerId', 'User', 'CASCADE'),
    ('CardReferral', 'CardReferral_refereeId_fkey', 'refereeId', 'User', 'SET NULL'),
    ('CardReferral', 'CardReferral_payoutId_fkey', 'payoutId', 'CardReferralPayout', 'SET NULL'),
    ('CardReferralBlock', 'CardReferralBlock_userId_fkey', 'userId', 'User', 'CASCADE')
  ) AS t(tbl, name, col, ref, del)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I("id") ON DELETE %s ON UPDATE CASCADE', fk.tbl, fk.name, fk.col, fk.ref, fk.del);
    END IF;
  END LOOP;
END $$;
