-- App Downloads: count a repeated ad click once.
-- Google Play hands a reinstall (or an app whose data was cleared) the same Install Referrer text as the first install of that
-- ad click. Each claim used to add a row, so the same click was counted again under "from Meta ads" (15 such repeats on prod,
-- 4 Dec 2026). The claim now looks the text up by this hash first and returns the row it already has.
-- Existing repeats are left as they are (nothing deleted). Additive and safe to run twice.
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "playReferrerHash" TEXT;
UPDATE "AppDownload" SET "playReferrerHash" = md5("playReferrer")
  WHERE "playReferrer" IS NOT NULL AND "playReferrerHash" IS NULL;
CREATE INDEX IF NOT EXISTS "AppDownload_playReferrerHash_idx" ON "AppDownload"("playReferrerHash");
