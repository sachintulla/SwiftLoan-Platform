-- Admin audit log = important actions only, with IP and time (owner, 2026-12-10). Adds what kind of action each entry is and a
-- one-line summary, and sorts the rows already there into kinds from their stored action name (lib/auditKinds.ts, same rules).
-- Rows that were never important (token refresh, previews, syncs) keep kind NULL and are not listed by the admin page.
-- Additive and safe to run twice.
ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "kind" TEXT;
ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "summary" TEXT;
CREATE INDEX IF NOT EXISTS "AdminAuditLog_kind_createdAt_idx" ON "AdminAuditLog"("kind", "createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

UPDATE "AdminAuditLog" SET "kind" = CASE
    WHEN "action" LIKE 'export.%' THEN 'exported'
    WHEN "method" = 'DELETE' THEN 'deleted'
    WHEN "method" IN ('PUT', 'PATCH') THEN 'edited'
    WHEN "method" = 'GET' AND "action" = 'deleted-account.read' THEN 'viewed'
    WHEN "method" <> 'POST' THEN NULL
    WHEN "action" LIKE 'auth.%' THEN NULL
    WHEN split_part("action", '.', 2) IN ('refresh', 'parse', 'preview', 'sync', 'search', 'lookup', 'check', 'validate', 'facets', 'summary') THEN NULL
    WHEN split_part("action", '.', 2) IN ('create', 'add', 'upload', 'import', 'duplicate', 'copy', 'seed') THEN 'added'
    WHEN split_part("action", '.', 2) IN ('remove', 'erase', 'cancel', 'revoke', 'disable') THEN 'deleted'
    WHEN split_part("action", '.', 2) IN ('send', 'reply', 'resend', 'resend-ack', 'test', 'notify', 'call', 'nudge', 'messages') THEN 'sent'
    ELSE 'edited'
  END
WHERE "kind" IS NULL;

-- Old rows get a plain one-line summary too ("Deleted customer", "Viewed deleted account").
UPDATE "AdminAuditLog" SET "summary" = initcap("kind") || ' ' || replace(coalesce("entity", 'item'), '-', ' ')
WHERE "kind" IS NOT NULL AND "summary" IS NULL;
