-- Test numbers: sandbox switch + review profile (PAN and personal details filled into the account at sign-in).
-- Additive and safe to run twice.
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "sandbox" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "profileEnc" TEXT;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "profileName" TEXT;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "profileMaskedPan" TEXT;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "profileSource" TEXT;
ALTER TABLE "TestLoginNumber" ADD COLUMN IF NOT EXISTS "profileAt" TIMESTAMP(3);
