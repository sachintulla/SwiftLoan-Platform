-- Optional email verification: the 6-digit codes emailed to a customer to prove an address is theirs
-- (lib/emailVerification.ts). Only a hash of the code is stored. "User"."email" and "emailVerified" already exist.
-- Emails our team writes in the admin dashboard are recorded in the existing "MessageDelivery" table
-- (channel 'email'), so they need no new table.
-- Additive and safe to run twice. Apply with `prisma migrate deploy`.
CREATE TABLE IF NOT EXISTS "EmailVerification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EmailVerification_userId_createdAt_idx" ON "EmailVerification"("userId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "EmailVerification" ADD CONSTRAINT "EmailVerification_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
