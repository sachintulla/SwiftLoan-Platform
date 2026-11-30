/**
 * Slack snapshots: three posts a day of the headline numbers (downloads, customers,
 * applications, amount requested, offers, approvals, disbursements, Meta spend,
 * conversion) to a Slack channel.
 *   • morning (07:00 IST)  — all-time totals + YESTERDAY's full-day count
 *   • afternoon (13:00)    — all-time totals + TODAY's count so far
 *   • evening (18:00)      — all-time totals + TODAY's count so far
 * (owner, 2026-11-30: a 7 AM post that counted "today" only covered midnight to 7 AM.)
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
 *   • The three times are Admin → Timings → Tracking (`slack.morningAt`, `slack.middayAt`,
 *     `slack.eveningAt`; env SLACK_SNAPSHOT_AT_IST is still the morning time's starting value).
 *
 * Each post goes once per India day, guarded by its own PlatformSetting marker so a restart
 * or the minute-tick cadence can never double-post. Pure formatting + the schedule
 * rule live in slackSnapshotFormat.ts (unit-tested); this file is the DB reads
 * and the webhook POST.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { customerIdsByStatus } from './customerStatusDb.js';
import { customerOtpWhere } from './listFilters.js';
import { peopleMetrics, share } from './peopleMetrics.js';
import { timing } from './timings.js';
import {
  SnapshotMetrics, SnapshotSlot, SnapshotWindow, SlotTimes, SNAPSHOT_SLOTS, SLOT_WINDOW,
  snapshotBlocks, snapshotText, snapshotHead, slotDue, istDay, yubiDecisionsSince, retryDue, lenderStepsInWindow,
} from './slackSnapshotFormat.js';
import { yubiAsLenderFact } from './yubiStatus.js';

const log = scoped('slack-snapshot');
/** The India day each post last went. The morning one keeps the key the single daily post used, so a deploy never re-posts it. */
const LAST_SENT_KEY: Record<SnapshotSlot, string> = {
  morning: 'slack.snapshot.lastSentDay',
  midday: 'slack.snapshot.lastSentDay.midday',
  evening: 'slack.snapshot.lastSentDay.evening',
};
/** When the last webhook post failed (this process only); null = no failure waiting for a retry. */
let lastFailedAt: number | null = null;

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
function istMidnight(nowMs: number): Date {
  const ist = nowMs + IST_OFFSET_MS;
  return new Date(Math.floor(ist / DAY_MS) * DAY_MS - IST_OFFSET_MS);
}

/**
 * Read every figure the snapshot needs. One call for the whole set. Totals are always all-time (as of now); the count
 * beside each total covers `window`: 'today' = since 00:00 IST until now, 'yesterday' = the full previous India day.
 */
export async function gatherSnapshot(now: Date = new Date(), window: SnapshotWindow = 'today'): Promise<SnapshotMetrics> {
  const todayStart = istMidnight(now.getTime()); // start of the current India day
  const since = window === 'yesterday' ? new Date(todayStart.getTime() - DAY_MS) : todayStart;
  // "Today" has no real end; a day past now keeps one shape for both windows.
  const until = window === 'yesterday' ? todayStart : new Date(now.getTime() + DAY_MS);
  const inWindow = { gte: since, lt: until };
  const createdToday = { createdAt: inWindow };
  const disbursedToday = { disbursedAt: inWindow };

  // Same slice as the Dashboard and the Customers page: numbers that asked for an OTP and never entered it are left out.
  const slice = { AND: [customerOtpWhere(undefined)] };
  const liveApp = Prisma.sql`a."status"::text NOT IN ('draft', 'pan_pending')`;

  const [
    dl, dlT, customersT, leads, leadsT, apps, appsT,
    latestAmount, latestAmountT,
    disbAmt, disbAmtT, people, checkedToday, aurixToday, yubiToday, lenderStarts, yubiStarts,
  ] = await Promise.all([
    prisma.appDownload.count(),
    prisma.appDownload.count({ where: { installedAt: inWindow } }),
    prisma.customer.count({ where: { ...slice, createdAt: inWindow } }),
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
        WHERE ${liveApp} AND a."createdAt" >= ${since} AND a."createdAt" < ${until} ORDER BY a."userId", a."createdAt" DESC) x`,
    // Rupees are known only when a lender reported an amount (a Loan row). Yubi reports a disbursal without one.
    prisma.loan.aggregate({ _sum: { principal: true } }),
    prisma.loan.aggregate({ _sum: { principal: true }, where: disbursedToday }),
    // PEOPLE, once each, by their real status: the same read and rules as the Dashboard and the Customers page
    // (lib/peopleMetrics.ts), so this message cannot disagree with the admin.
    customerIdsByStatus(slice, null),
    // In the window, each person once: who sent an application for offers in it, who got at least one offer on one of
    // those, and who got none on any of them and was told so (the same "no offers" states as customerStatus.ts).
    prisma.$queryRaw<{ checked: bigint; offers: bigint; noOffers: bigint }[]>`
      SELECT count(*) AS "checked",
             count(*) FILTER (WHERE x."anyOffers") AS "offers",
             count(*) FILTER (WHERE NOT x."anyOffers" AND x."anyNo") AS "noOffers"
      FROM (
        SELECT a."userId",
               bool_or(EXISTS (SELECT 1 FROM "Offer" o WHERE o."applicationId" = a."id")) AS "anyOffers",
               bool_or(a."status"::text = 'rejected'
                    OR (a."status"::text = 'failed' AND lower(coalesce(a."prequalifyReason", '')) = 'duplicate')
                    OR (a."status"::text IN ('prequalifying', 'under_review', 'handoff')
                        AND lower(coalesce(a."prequalifyReason", '')) IN ('not_eligible', 'duplicate'))) AS "anyNo"
        FROM "LoanApplication" a
        WHERE ${liveApp} AND a."createdAt" >= ${since} AND a."createdAt" < ${until}
        GROUP BY a."userId") x`,
    // The window's lender decisions: an Aurix lender application approved / paid out in it…
    prisma.$queryRaw<{ approved: bigint; disbursed: bigint }[]>`
      SELECT count(DISTINCT a."userId") FILTER (WHERE l."approvedAt" >= ${since} AND l."approvedAt" < ${until}) AS "approved",
             count(DISTINCT a."userId") FILTER (WHERE l."disbursedAt" >= ${since} AND l."disbursedAt" < ${until}) AS "disbursed"
      FROM "LenderApplication" l JOIN "LoanApplication" a ON a."id" = l."applicationId"
      WHERE l."approvedAt" >= ${since} OR l."disbursedAt" >= ${since}`,
    // …and a Yubi referral the customer went to that reached approval / payout in it (from its status history).
    prisma.partnerReferral.findMany({
      where: { appliedAt: { not: null }, updatedAt: { gte: since } },
      select: { statusHistory: true },
    }),
    // Lender applications started in the window (the customer tapped Apply in it), with where each stands now…
    prisma.$queryRaw<{ userId: string; status: string }[]>`
      SELECT a."userId", l."status"::text AS "status"
      FROM "LenderApplication" l JOIN "LoanApplication" a ON a."id" = l."applicationId"
      WHERE l."appliedAt" >= ${since} AND l."appliedAt" < ${until}`,
    // …and the Yubi referrals the customer went to in it (a lead or an offer alone says nothing: yubiAsLenderFact).
    prisma.partnerReferral.findMany({
      where: { appliedAt: inWindow, lastStatus: { not: null } },
      select: { userId: true, lastStatus: true, appliedLender: true },
    }),
  ]);
  const m = peopleMetrics(people.counts);
  const yubi = yubiDecisionsSince(yubiToday.map((r) => r.statusHistory), since.getTime(), until.getTime());
  const loanRupees = disbAmt._sum.principal ?? 0;
  const lenderSteps = lenderStepsInWindow([
    ...lenderStarts,
    ...yubiStarts.flatMap((r) => {
      const fact = r.userId ? yubiAsLenderFact(r.lastStatus, r.appliedLender) : null;
      return fact && r.userId ? [{ userId: r.userId, status: fact.status }] : [];
    }),
  ]);

  return {
    window,
    downloads: { total: dl, period: dlT },
    customers: { total: m.total, period: customersT },
    leads: { total: leads, period: leadsT },
    applications: { total: apps, period: appsT },
    amountRequested: { total: Number(latestAmount[0]?.total ?? 0), period: Number(latestAmountT[0]?.total ?? 0) },
    // People, not applications (one person with five tries is one).
    checkedEligibility: { total: m.checked, period: Number(checkedToday[0]?.checked ?? 0) },
    offers: { total: m.gotOffers, period: Number(checkedToday[0]?.offers ?? 0) },
    noOffers: { total: m.noOffers, period: Number(checkedToday[0]?.noOffers ?? 0) },
    // Tapped Apply in the window: still unconfirmed / confirmed by the lender since (a person once, the furthest wins).
    tappedApply: { total: m.tappedApply, period: lenderSteps.tappedApply },
    appliedLender: { total: m.appliedLender, period: lenderSteps.appliedLender },
    // Approved and not paid out yet; a paid-out loan is counted under disbursements only (as on the Dashboard).
    approvals: { total: m.approved, period: Number(aurixToday[0]?.approved ?? 0) + yubi.approved },
    disbursals: { total: m.disbursed, period: Number(aurixToday[0]?.disbursed ?? 0) + yubi.disbursed },
    disbursedAmount: { total: loanRupees, period: disbAmtT._sum.principal ?? 0, reported: loanRupees > 0 || m.disbursed === 0 },
    // Meta spend is not yet pulled from the Meta API (we only SEND events to Meta,
    // we don't read ad-account cost). Report 0 and mark it unavailable until wired.
    metaSpend: { total: 0, period: 0, available: false },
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

/** The three post times (minutes past midnight IST), from Admin → Timings. */
export function slotTimes(): SlotTimes {
  return { morning: timing.num('slack.morningAt'), midday: timing.num('slack.middayAt'), evening: timing.num('slack.eveningAt') };
}

/**
 * Build and send one of the three posts now (ignores the schedule). Used by the admin "send test" endpoint and
 * internally by the tick. `slot` decides the heading and the window: morning = yesterday's full day, afternoon /
 * evening = today so far. Returns what was sent so the caller can echo it. Never posts twice, never throws on a
 * failed webhook.
 */
export async function sendSnapshotNow(
  now: Date = new Date(),
  slot: SnapshotSlot = 'midday',
): Promise<{ sent: boolean; logOnly: boolean; text: string; slot: SnapshotSlot }> {
  const metrics = await gatherSnapshot(now, SLOT_WINDOW[slot]);
  const head = snapshotHead(slot, now.getTime());
  const payload = snapshotBlocks(metrics, head);
  const text = snapshotText(metrics, head);
  const webhook = (process.env.SLACK_SNAPSHOT_WEBHOOK ?? '').trim();

  if (!webhook) {
    log.info('snapshot (log-only, no SLACK_SNAPSHOT_WEBHOOK set)\n' + text);
    return { sent: false, logOnly: true, text, slot };
  }
  const sent = await postToSlack(webhook, payload);
  if (sent) log.info('snapshot posted to Slack', { slot, day: head.dayLabel });
  return { sent, logOnly: false, text, slot };
}

/**
 * Minute-tick job: send whichever of the three posts is due (slotDue: each once per India day, from its time until
 * the next post's time). Stamps that post's India day in PlatformSetting after a successful send / log-only run so
 * it never repeats. Never throws.
 */
export async function slackSnapshotTick(now: Date = new Date()): Promise<void> {
  try {
    const rows = await prisma.platformSetting.findMany({ where: { key: { in: Object.values(LAST_SENT_KEY) } } });
    const lastSent: Partial<Record<SnapshotSlot, string | null>> = {};
    for (const slot of SNAPSHOT_SLOTS) {
      const v = rows.find((r) => r.key === LAST_SENT_KEY[slot])?.value;
      lastSent[slot] = typeof v === 'string' ? v : null;
    }
    const slot = slotDue(now.getTime(), lastSent, slotTimes());
    if (!slot) return;
    // After a failed post, wait before trying again: every try recomputes all the numbers.
    if (!retryDue(now.getTime(), lastFailedAt)) return;

    const result = await sendSnapshotNow(now, slot);
    // A failed webhook post is NOT stamped, so it is retried (every RETRY_AFTER_MS, not every minute) while its turn lasts.
    lastFailedAt = result.sent || result.logOnly ? null : now.getTime();
    if (result.sent || result.logOnly) {
      const day = istDay(now.getTime());
      await prisma.platformSetting.upsert({
        where: { key: LAST_SENT_KEY[slot] },
        create: { key: LAST_SENT_KEY[slot], value: day, updatedBy: 'slack-snapshot' },
        update: { value: day, updatedBy: 'slack-snapshot' },
      });
    }
  } catch (e) {
    log.warn('tick failed', { error: String((e as Error)?.message ?? e) });
  }
}
