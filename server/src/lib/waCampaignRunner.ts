/**
 * WhatsApp campaigns: the database side and the sender. Rules: waCampaign.ts.
 *
 * `waCampaignTick` runs every 2 seconds (job `wa-campaign`). For each campaign that is running and whose next slot has come it
 *   1. claims the slot (one UPDATE with a WHERE on nextSendAt, so two servers or two overlapping ticks cannot both take it),
 *   2. claims up to `concurrency` waiting recipients (FOR UPDATE SKIP LOCKED) and marks them "sending",
 *   3. sends them together through the ordinary WhatsApp sender (so every message is in Admin → Alerts and follows delivery reports),
 *   4. writes each outcome.
 * A recipient is marked BEFORE the send and never put back after one, so a crash can lose a message but can never send one twice.
 * The only thing put back is a send the provider refused as "too fast" (nothing left the server).
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { sendWhatsAppTemplate, type WhatsAppResult } from './whatsapp.js';
import { withinCallingHours } from './leadCaller.js';
import { CAMPAIGN_LIMITS, countsFrom, isFinished, nextSlot, shouldAutoPause, type Counts, type RecipientDraft } from './waCampaign.js';

type Sender = typeof sendWhatsAppTemplate;
interface TickDeps { now?: () => Date; send?: Sender; callingHours?: (now: Date) => boolean }

interface ClaimedRecipient { id: string; phone: string; name: string | null; variables: unknown }

const errorText = (r: WhatsAppResult): string => String(r.error || r.providerStatus || `Provider answered ${r.status}`).slice(0, 300);

/** Counts per recipient status for one campaign. */
export async function campaignCounts(campaignId: string): Promise<Counts> {
  const rows = await prisma.waCampaignRecipient.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } });
  return countsFrom(rows.map((r) => ({ status: r.status, n: r._count._all })));
}

/** Counts for many campaigns in one read (the list page). */
export async function countsForCampaigns(ids: readonly string[]): Promise<Map<string, Counts>> {
  const out = new Map<string, Counts>();
  if (!ids.length) return out;
  const rows = await prisma.waCampaignRecipient.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: [...ids] } }, _count: { _all: true } });
  const by = new Map<string, Array<{ status: string; n: number }>>();
  for (const r of rows) by.set(r.campaignId, [...(by.get(r.campaignId) ?? []), { status: r.status, n: r._count._all }]);
  for (const id of ids) out.set(id, countsFrom(by.get(id) ?? []));
  return out;
}

/** What WhatsApp later said about the messages of a campaign (delivery reports), by status. Empty until reports arrive. */
export async function deliveryCounts(campaignId: string): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<Array<{ status: string; n: bigint }>>(Prisma.sql`
    SELECT d."status" AS status, COUNT(*) AS n
    FROM "WaCampaignRecipient" r JOIN "MessageDelivery" d ON d."providerRef" = r."messageId"
    WHERE r."campaignId" = ${campaignId} AND r."messageId" IS NOT NULL
    GROUP BY d."status"`);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

/** The numbers (10 digits) on this list that belong to a customer who asked not to be contacted. */
export async function doNotContactPhones(phones: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const ten = phones.map((p) => p.slice(-10));
  for (let i = 0; i < ten.length; i += 2000) {
    const part = ten.slice(i, i + 2000);
    const rows = await prisma.customer.findMany({
      where: { currentStage: 'lost', phone: { in: [...part, ...part.map((p) => `91${p}`), ...part.map((p) => `+91${p}`)] } },
      select: { phone: true },
    });
    rows.forEach((r) => out.add(r.phone.replace(/\D/g, '').slice(-10)));
  }
  return out;
}

/** Save the people of a new campaign. Do-not-contact numbers are saved as "skipped", so the admin sees why they were left out. */
export async function saveRecipients(campaignId: string, recipients: readonly RecipientDraft[]): Promise<{ saved: number; skipped: number }> {
  const dnc = await doNotContactPhones(recipients.map((r) => r.phone));
  let skipped = 0;
  for (let i = 0; i < recipients.length; i += 1000) {
    await prisma.waCampaignRecipient.createMany({
      data: recipients.slice(i, i + 1000).map((r) => {
        const blocked = dnc.has(r.phone.slice(-10));
        if (blocked) skipped += 1;
        return {
          campaignId, rowNumber: r.rowNumber, phone: r.phone, name: r.name, variables: r.variables as unknown as Prisma.InputJsonValue,
          status: blocked ? 'skipped' : 'pending', error: blocked ? 'Asked not to be contacted' : null,
        };
      }),
      skipDuplicates: true,
    });
  }
  return { saved: recipients.length, skipped };
}

/** Mark a campaign finished when nobody is waiting any more. Returns true when it did. */
async function completeIfFinished(campaignId: string, now: Date): Promise<boolean> {
  if (!isFinished(await campaignCounts(campaignId))) return false;
  const done = await prisma.waCampaign.updateMany({ where: { id: campaignId, status: 'running' }, data: { status: 'completed', completedAt: now, nextSendAt: null } });
  return done.count > 0;
}

/** Send one claimed recipient and write the outcome. Never throws. */
async function sendOne(campaign: { id: string; name: string; templateName: string; language: string; category: string | null }, r: ClaimedRecipient, send: Sender): Promise<void> {
  const placeholders = Array.isArray(r.variables) ? r.variables.map((v) => String(v ?? '')) : [];
  let result: WhatsAppResult;
  try {
    // A person who asked not to be contacted after the list was uploaded is still left out.
    const ten = r.phone.slice(-10);
    const blocked = await prisma.customer.findFirst({ where: { currentStage: 'lost', phone: { in: [ten, `91${ten}`, `+91${ten}`] } }, select: { id: true } });
    if (blocked) {
      await prisma.waCampaignRecipient.update({ where: { id: r.id }, data: { status: 'skipped', error: 'Asked not to be contacted' } });
      return;
    }
    result = await send({
      phone: r.phone,
      templateName: campaign.templateName,
      language: campaign.language,
      placeholders,
      referenceId: `wac:${r.id}`,
      ...(campaign.category ? { category: campaign.category } : {}),
      track: { kind: 'campaign', trigger: { by: `Campaign: ${campaign.name}` } },
      retryIfThrottled: true,
    });
  } catch (e) {
    result = { ok: false, status: 0, error: String((e as Error)?.message ?? e) };
  }
  try {
    if (result.throttled) {
      // Nothing left the server: this person simply waits for the next slot.
      await prisma.waCampaignRecipient.update({ where: { id: r.id }, data: { status: 'pending', attemptedAt: null } });
    } else if (result.ok) {
      await prisma.waCampaignRecipient.update({ where: { id: r.id }, data: { status: 'sent', messageId: result.messageId ?? null, error: null } });
    } else {
      await prisma.waCampaignRecipient.update({ where: { id: r.id }, data: { status: 'failed', error: errorText(result) } });
    }
  } catch (e) {
    console.warn('[wa-campaign] could not record a send', r.id, (e as Error)?.message);
  }
}

/** One campaign, one slot. */
async function runCampaignSlot(campaignId: string, now: Date, send: Sender, callingHours: (now: Date) => boolean): Promise<void> {
  const c = await prisma.waCampaign.findUnique({ where: { id: campaignId } });
  if (!c || c.status !== 'running') return;
  if (c.respectCallingHours && !callingHours(now)) return; // held; it carries on when the hours open

  // 1. Claim the slot. Only one caller gets count = 1.
  const slot = await prisma.waCampaign.updateMany({
    where: { id: c.id, status: 'running', OR: [{ nextSendAt: null }, { nextSendAt: { lte: now } }] },
    data: { nextSendAt: nextSlot(now, c.intervalSeconds) },
  });
  if (slot.count === 0) return;

  // 2. Claim the people of this batch, in sheet order.
  const batch = await prisma.$queryRaw<ClaimedRecipient[]>(Prisma.sql`
    UPDATE "WaCampaignRecipient" SET "status" = 'sending', "attemptedAt" = ${now}
    WHERE "id" IN (
      SELECT "id" FROM "WaCampaignRecipient"
      WHERE "campaignId" = ${c.id} AND "status" = 'pending'
      ORDER BY "rowNumber" ASC LIMIT ${Math.max(1, c.concurrency)}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "phone", "name", "variables"`);
  if (!batch.length) { await completeIfFinished(c.id, now); return; }

  // 3 + 4. Send them together and write each outcome.
  await Promise.all(batch.map((r) => sendOne(c, r, send)));

  // Several failures in a row = something is wrong for everyone. Stop and say why, instead of burning the list.
  const recent = await prisma.waCampaignRecipient.findMany({
    where: { campaignId: c.id, status: { in: ['sent', 'failed'] } }, orderBy: { attemptedAt: 'desc' }, take: CAMPAIGN_LIMITS.failuresBeforePause, select: { status: true, error: true },
  });
  if (shouldAutoPause(recent.map((r) => r.status))) {
    await prisma.waCampaign.updateMany({
      where: { id: c.id, status: 'running' },
      data: { status: 'paused', pausedReason: `Paused by itself: the last ${CAMPAIGN_LIMITS.failuresBeforePause} messages failed. Last reason: ${recent[0]?.error ?? 'not given'}` },
    });
    return;
  }
  await completeIfFinished(c.id, now);
}

let ticking = false;

/** The job. Safe to call as often as you like; a tick that is still sending makes the next one return at once. */
export async function waCampaignTick(deps: TickDeps = {}): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const now = (deps.now ?? (() => new Date()))();
    const send = deps.send ?? sendWhatsAppTemplate;
    const callingHours = deps.callingHours ?? withinCallingHours;

    // A scheduled campaign whose time has come starts.
    await prisma.waCampaign.updateMany({ where: { status: 'scheduled', scheduledAt: { lte: now } }, data: { status: 'running', startedAt: now, nextSendAt: now } });

    // A recipient stuck in "sending" means the server stopped mid-send. Whether it went is unknown, so it is closed, never re-sent.
    await prisma.waCampaignRecipient.updateMany({
      where: { status: 'sending', attemptedAt: { lt: new Date(now.getTime() - CAMPAIGN_LIMITS.stuckSendingMs) } },
      data: { status: 'failed', error: 'The server stopped while sending this one. Check Alerts before sending it again.' },
    });

    const due = await prisma.waCampaign.findMany({
      where: { status: 'running', OR: [{ nextSendAt: null }, { nextSendAt: { lte: now } }] }, select: { id: true }, orderBy: { nextSendAt: 'asc' }, take: 20,
    });
    // Campaigns do not wait for each other.
    await Promise.all(due.map((d) => runCampaignSlot(d.id, now, send, callingHours).catch((e) => console.warn('[wa-campaign] slot failed', d.id, (e as Error)?.message))));
  } finally {
    ticking = false;
  }
}
