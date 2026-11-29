/**
 * Daily Slack snapshot: at 07:00 IST, post the headline numbers (downloads, customers,
 * applications, amount requested, offers, approvals, disbursements, Meta spend,
 * conversion) to a Slack channel so the team sees the business at a glance each morning.
 *
 * Every count of PEOPLE comes from lib/peopleMetrics.ts, the same rules and the same slice
 * as the admin Dashboard and Customers page, so this message shows the Dashboard's numbers:
 * customers = "Total customers", amount requested = each person's latest request,
 * approvals / disbursements = people a lender approved / paid out (Yubi included).
 *
 * Wiring:
 *   • SLACK_SNAPSHOT_WEBHOOK  — the channel's Incoming-Webhook URL. UNSET = log-only
 *                               (the snapshot is computed and logged, nothing is posted),
 *                               so this ships safely before the webhook exists.
 *   • SLACK_SNAPSHOT_AT_IST   — minutes past midnight IST to send (default 420 = 07:00).
 *
 * The send is once per India day, guarded by a PlatformSetting marker so a restart
 * or the minute-tick cadence can never double-post. Pure formatting + the schedule
 * predicate live in slackSnapshotFormat.ts (unit-tested); this file is the DB reads
 * and the webhook POST.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { customerIdsByStatus } from './customerStatusDb.js';
import { customerOtpWhere } from './listFilters.js';
import { peopleMetrics, share } from './peopleMetrics.js';
import {
  SnapshotMetrics, snapshotBlocks, snapshotText, snapshotDue, istDay, yubiDecisionsSince, retryDue,
} from './slackSnapshotFormat.js';

const log = scoped('slack-snapshot');
const LAST_SENT_KEY = 'slack.snapshot.lastSentDay';
/** When the last webhook post failed (this process only); null = no failure waiting for a retry. */
let lastFailedAt: number | null = null;

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
function istMidnight(nowMs: number): Date {
  const ist = nowMs + IST_OFFSET_MS;
  return new Date(Math.floor(ist / DAY_MS) * DAY_MS - IST_OFFSET_MS);
}

/** Read every figure the snapshot needs. One call for the whole set. */
export async function gatherSnapshot(now: Date = new Date()): Promise<SnapshotMetrics> {
  const since = istMidnight(now.getTime()); // start of the current India day
  const createdToday = { createdAt: { gte: since } };
  const disbursedToday = { disbursedAt: { gte: since } };

  // Same slice as the Dashboard and the Customers page: numbers that asked for an OTP and never entered it are left out.
  const slice = { AND: [customerOtpWhere(undefined)] };
  const liveApp = Prisma.sql`a."status"::text NOT IN ('draft', 'pan_pending')`;

  const [
    dl, dlT, customersT, leads, leadsT, apps, appsT,
    latestAmount, latestAmountT,
    disbAmt, disbAmtT, people, offersToday, aurixToday, yubiToday,
  ] = await Promise.all([
    prisma.appDownload.count(),
    prisma.appDownload.count({ where: { installedAt: { gte: since } } }),
    prisma.customer.count({ where: { ...slice, createdAt: { gte: since } } }),
    prisma.lead.count(),
    prisma.lead.count({ where: createdToday }),
    prisma.loanApplication.count(),
    prisma.loanApplication.count({ where: createdToday }),
    // Amount requested, each person once: the amount on their LATEST application (the Dashboard's "Amount requested").
    prisma.$queryRaw<{ total: bigint | null }[]>`
      SELECT sum(x."amount") AS "total" FROM (
        SELECT DISTINCT ON (a."userId") a."amount" FROM "LoanApplication" a
        WHERE ${liveApp} ORDER BY a."userId", a."createdAt" DESC) x`,
    prisma.$queryRaw<{ total: bigint | null }[]>`
      SELECT sum(x."amount") AS "total" FROM (
        SELECT DISTINCT ON (a."userId") a."amount" FROM "LoanApplication" a
        WHERE ${liveApp} AND a."createdAt" >= ${since} ORDER BY a."userId", a."createdAt" DESC) x`,
    // Rupees are known only when a lender reported an amount (a Loan row). Yubi reports a disbursal without one.
    prisma.loan.aggregate({ _sum: { principal: true } }),
    prisma.loan.aggregate({ _sum: { principal: true }, where: disbursedToday }),
    // PEOPLE, once each, by their real status: the same read and rules as the Dashboard and the Customers page
    // (lib/peopleMetrics.ts), so this message cannot disagree with the admin.
    customerIdsByStatus(slice, null),
    // Today, in people: who got at least one offer on an application they sent today.
    prisma.$queryRaw<{ offers: bigint }[]>`
      SELECT count(DISTINCT a."userId") AS "offers" FROM "LoanApplication" a
      WHERE a."createdAt" >= ${since} AND EXISTS (SELECT 1 FROM "Offer" o WHERE o."applicationId" = a."id")`,
    // Today's lender decisions: an Aurix lender application approved / paid out today…
    prisma.$queryRaw<{ approved: bigint; disbursed: bigint }[]>`
      SELECT count(DISTINCT a."userId") FILTER (WHERE l."approvedAt" >= ${since}) AS "approved",
             count(DISTINCT a."userId") FILTER (WHERE l."disbursedAt" >= ${since}) AS "disbursed"
      FROM "LenderApplication" l JOIN "LoanApplication" a ON a."id" = l."applicationId"
      WHERE l."approvedAt" >= ${since} OR l."disbursedAt" >= ${since}`,
    // …and a Yubi referral the customer went to that reached approval / payout today (from its status history).
    prisma.partnerReferral.findMany({
      where: { appliedAt: { not: null }, updatedAt: { gte: since } },
      select: { statusHistory: true },
    }),
  ]);
  const m = peopleMetrics(people.counts);
  const yubi = yubiDecisionsSince(yubiToday.map((r) => r.statusHistory), since.getTime());
  const loanRupees = disbAmt._sum.principal ?? 0;

  return {
    downloads: { total: dl, today: dlT },
    customers: { total: m.total, today: customersT },
    leads: { total: leads, today: leadsT },
    applications: { total: apps, today: appsT },
    amountRequested: { total: Number(latestAmount[0]?.total ?? 0), today: Number(latestAmountT[0]?.total ?? 0) },
    // People, not applications (one person with five tries is one).
    offers: { total: m.gotOffers, today: Number(offersToday[0]?.offers ?? 0) },
    // Approved and not paid out yet; a paid-out loan is counted under disbursements only (as on the Dashboard).
    approvals: { total: m.approved, today: Number(aurixToday[0]?.approved ?? 0) + yubi.approved },
    disbursals: { total: m.disbursed, today: Number(aurixToday[0]?.disbursed ?? 0) + yubi.disbursed },
    disbursedAmount: { total: loanRupees, today: disbAmtT._sum.principal ?? 0, reported: loanRupees > 0 || m.disbursed === 0 },
    // Meta spend is not yet pulled from the Meta API (we only SEND events to Meta,
    // we don't read ad-account cost). Report 0 and mark it unavailable until wired.
    metaSpend: { total: 0, today: 0, available: false },
    people: m,
    checked: m.checked,
    checkedToDisbursedPct: share(m.disbursed, m.checked),
  };
}

/** POST a Slack Block Kit payload to the webhook. Returns true on a 2xx. */
async function postToSlack(webhook: string, payload: { text: string; blocks: unknown[] }): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    if (!res.ok) {
      log.warn('slack webhook rejected', { status: res.status, body: (await res.text().catch(() => '')).slice(0, 200) });
      return false;
    }
    return true;
  } catch (e) {
    log.warn('slack webhook failed', { error: String((e as Error)?.message ?? e) });
    return false;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Build and send the snapshot now (ignores the once-a-day schedule). Used by the
 * admin "send test" endpoint and internally by the daily tick. Returns what was
 * sent so the caller can echo it. Never throws.
 */
export async function sendSnapshotNow(now: Date = new Date()): Promise<{ sent: boolean; logOnly: boolean; text: string }> {
  const metrics = await gatherSnapshot(now);
  const dayLabel = new Date(now.getTime() + IST_OFFSET_MS).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
  const payload = snapshotBlocks(metrics, dayLabel);
  const text = snapshotText(metrics, dayLabel);
  const webhook = (process.env.SLACK_SNAPSHOT_WEBHOOK ?? '').trim();

  if (!webhook) {
    log.info('snapshot (log-only, no SLACK_SNAPSHOT_WEBHOOK set)\n' + text);
    return { sent: false, logOnly: true, text };
  }
  const sent = await postToSlack(webhook, payload);
  if (sent) log.info('snapshot posted to Slack', { day: dayLabel });
  return { sent, logOnly: false, text };
}

/**
 * Minute-tick job: send the snapshot once per India day, from 07:00 IST (or
 * SLACK_SNAPSHOT_AT_IST). Stamps the India day in PlatformSetting after a
 * successful send / log-only run so it never repeats. Never throws.
 */
export async function slackSnapshotTick(now: Date = new Date()): Promise<void> {
  try {
    const target = Number.parseInt(process.env.SLACK_SNAPSHOT_AT_IST ?? '', 10);
    const targetMinute = Number.isFinite(target) ? target : 420;

    const row = await prisma.platformSetting.findUnique({ where: { key: LAST_SENT_KEY } });
    const lastSentDay = typeof row?.value === 'string' ? row.value : null;
    if (!snapshotDue(now.getTime(), lastSentDay, targetMinute)) return;
    // After a failed post, wait before trying again: every try recomputes all the numbers.
    if (!retryDue(now.getTime(), lastFailedAt)) return;

    const result = await sendSnapshotNow(now);
    // A failed webhook post is NOT stamped, so it is retried today (every RETRY_AFTER_MS, not every minute).
    lastFailedAt = result.sent || result.logOnly ? null : now.getTime();
    if (result.sent || result.logOnly) {
      const day = istDay(now.getTime());
      await prisma.platformSetting.upsert({
        where: { key: LAST_SENT_KEY },
        create: { key: LAST_SENT_KEY, value: day, updatedBy: 'slack-snapshot' },
        update: { value: day, updatedBy: 'slack-snapshot' },
      });
    }
  } catch (e) {
    log.warn('tick failed', { error: String((e as Error)?.message ?? e) });
  }
}
