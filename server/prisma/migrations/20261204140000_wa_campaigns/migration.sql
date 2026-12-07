-- WhatsApp campaigns built in the admin dashboard (additive, safe to run twice).
CREATE TABLE IF NOT EXISTS "WaCampaign" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "templateName" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'en',
  "category" TEXT,
  "templateBody" TEXT,
  "variableCount" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "intervalSeconds" INTEGER NOT NULL DEFAULT 10,
  "concurrency" INTEGER NOT NULL DEFAULT 1,
  "respectCallingHours" BOOLEAN NOT NULL DEFAULT true,
  "scheduledAt" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "nextSendAt" TIMESTAMP(3),
  "pausedReason" TEXT,
  "fileName" TEXT,
  "totalCount" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WaCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "WaCampaign_status_nextSendAt_idx" ON "WaCampaign"("status", "nextSendAt");
CREATE INDEX IF NOT EXISTS "WaCampaign_createdAt_idx" ON "WaCampaign"("createdAt");

CREATE TABLE IF NOT EXISTS "WaCampaignRecipient" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "phone" TEXT NOT NULL,
  "name" TEXT,
  "variables" JSONB NOT NULL DEFAULT '[]',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "messageId" TEXT,
  "error" TEXT,
  "attemptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WaCampaignRecipient_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WaCampaignRecipient_campaignId_phone_key" ON "WaCampaignRecipient"("campaignId", "phone");
CREATE INDEX IF NOT EXISTS "WaCampaignRecipient_campaignId_status_rowNumber_idx" ON "WaCampaignRecipient"("campaignId", "status", "rowNumber");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WaCampaignRecipient_campaignId_fkey') THEN
    ALTER TABLE "WaCampaignRecipient" ADD CONSTRAINT "WaCampaignRecipient_campaignId_fkey"
      FOREIGN KEY ("campaignId") REFERENCES "WaCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
