-- App Downloads: keep the text Google Play hands the app for an install that came from an ad, and the ad it names.
-- Until now only the label was kept ("Instagram ads"), so installs could not be counted per campaign, ad set or ad.
--   playReferrer  the Play Install Referrer text, only for installs an ad is named on (never our own links).
--                 It holds no personal data: our Meta app ID, a timestamp and Meta's encrypted ad details.
--   ad*           what the encrypted part says once it is opened with Meta's Install Referrer Decryption Key.
-- Additive and safe to run twice.
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "playReferrer" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adAccountId" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adCampaignId" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adCampaignName" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adSetId" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adSetName" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adId" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adName" TEXT;
ALTER TABLE "AppDownload" ADD COLUMN IF NOT EXISTS "adDecodedAt" TIMESTAMP(3);
