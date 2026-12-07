-- Cost analysis → Meta ads: a read-only copy of the Meta ad account (lib/metaAdsSync.ts), so the admin pages never call Meta.
-- Additive and safe to run twice. Apply with `prisma migrate deploy`, in the same deploy as the code.
-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaAdAccount" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "currency" TEXT,
    "timezoneName" TEXT,
    "accountStatus" INTEGER,
    "amountSpent" DECIMAL(14,2),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaAdAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaAdObject" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "campaignId" TEXT,
    "adsetId" TEXT,
    "status" TEXT,
    "effectiveStatus" TEXT,
    "objective" TEXT,
    "optimizationGoal" TEXT,
    "bidStrategy" TEXT,
    "dailyBudget" DECIMAL(14,2),
    "lifetimeBudget" DECIMAL(14,2),
    "startTime" TIMESTAMP(3),
    "stopTime" TIMESTAMP(3),
    "createdTime" TIMESTAMP(3),
    "updatedTime" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetaAdObject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaAdDaily" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "campaignId" TEXT NOT NULL,
    "campaignName" TEXT,
    "adsetId" TEXT NOT NULL,
    "adsetName" TEXT,
    "adId" TEXT NOT NULL,
    "adName" TEXT,
    "spend" DECIMAL(14,2) NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "linkClicks" INTEGER NOT NULL DEFAULT 0,
    "installs" INTEGER NOT NULL DEFAULT 0,
    "registrations" INTEGER NOT NULL DEFAULT 0,
    "actions" JSONB,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetaAdDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaAdBreakdownDaily" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "key1" TEXT NOT NULL,
    "key2" TEXT NOT NULL DEFAULT '',
    "campaignId" TEXT NOT NULL,
    "adsetId" TEXT NOT NULL,
    "spend" DECIMAL(14,2) NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "installs" INTEGER NOT NULL DEFAULT 0,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetaAdBreakdownDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaAdReach" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "objectId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "since" DATE NOT NULL,
    "until" DATE NOT NULL,
    "reach" INTEGER NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "frequency" DOUBLE PRECISION,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetaAdReach_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MetaSyncRun" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "trigger" TEXT NOT NULL DEFAULT 'job',
    "since" DATE,
    "until" DATE,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "usage" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "MetaSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdObject_accountId_level_idx" ON "MetaAdObject"("accountId", "level");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdObject_campaignId_idx" ON "MetaAdObject"("campaignId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdObject_adsetId_idx" ON "MetaAdObject"("adsetId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdDaily_date_idx" ON "MetaAdDaily"("date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdDaily_campaignId_date_idx" ON "MetaAdDaily"("campaignId", "date");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "MetaAdDaily_accountId_adId_date_key" ON "MetaAdDaily"("accountId", "adId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaAdBreakdownDaily_kind_date_idx" ON "MetaAdBreakdownDaily"("kind", "date");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "MetaAdBreakdownDaily_accountId_adsetId_date_kind_key1_key2_key" ON "MetaAdBreakdownDaily"("accountId", "adsetId", "date", "kind", "key1", "key2");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "MetaAdReach_scope_objectId_period_key" ON "MetaAdReach"("scope", "objectId", "period");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaSyncRun_startedAt_idx" ON "MetaSyncRun"("startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MetaSyncRun_kind_status_startedAt_idx" ON "MetaSyncRun"("kind", "status", "startedAt");

