-- Support tickets become a conversation, and the customer gets emails about their ticket.
-- Until now a ticket held ONE reply (adminNote), overwritten each time, and only our own team was emailed.
-- Additive and safe to run twice. Deploy with the code: the ticket routes read and write these.

DO $$ BEGIN
  CREATE TYPE "TicketMessageAuthor" AS ENUM ('customer', 'team', 'system');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "contactEmail" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "ackEmailSentAt" TIMESTAMP(3);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "ackEmailError" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "lastMessageAt" TIMESTAMP(3);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "lastMessageBy" "TicketMessageAuthor";

CREATE TABLE IF NOT EXISTS "TicketMessage" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "author" "TicketMessageAuthor" NOT NULL,
  "channel" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "adminId" TEXT,
  "emailTo" TEXT,
  "emailSentAt" TIMESTAMP(3),
  "emailError" TEXT,
  "emailMessageId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TicketMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TicketMessage_ticketId_createdAt_idx" ON "TicketMessage"("ticketId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_ticketId_fkey"
    FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The one reply each old ticket has becomes the first message of its conversation, so nothing a
-- customer was already told disappears from their Support page. Only for tickets with no team
-- message yet, so a second run adds nothing.
INSERT INTO "TicketMessage" ("id", "ticketId", "author", "channel", "body", "createdAt")
SELECT md5(t."id" || ':adminNote'), t."id", 'team', 'admin', t."adminNote", t."updatedAt"
FROM "SupportTicket" t
WHERE t."adminNote" IS NOT NULL AND btrim(t."adminNote") <> ''
  AND NOT EXISTS (SELECT 1 FROM "TicketMessage" m WHERE m."ticketId" = t."id" AND m."author" = 'team');

UPDATE "SupportTicket" t
SET "lastMessageAt" = t."updatedAt", "lastMessageBy" = 'team'
WHERE t."lastMessageAt" IS NULL AND t."adminNote" IS NOT NULL AND btrim(t."adminNote") <> '';
