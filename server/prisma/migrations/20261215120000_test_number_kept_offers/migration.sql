-- Test numbers: keep the first real offers a number gets and show them on every later check (no repeat lender call).
-- Additive and safe to run twice.
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "keepOffers" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "savedOffers" JSONB;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "savedOffersCount" INTEGER;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "savedOffersAt" TIMESTAMP(3);
