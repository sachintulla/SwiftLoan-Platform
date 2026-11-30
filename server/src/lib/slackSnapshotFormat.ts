/**
 * Pure formatting + scheduling for the Slack snapshots (lib/slackSnapshot.ts
 * does the DB reads and the webhook POST). Three posts a day: morning (7 AM,
 * totals + YESTERDAY's full-day count), afternoon (1 PM) and evening (6 PM),
 * both totals + TODAY's count so far. Kept pure so the message shape, the
 * "top 10" ordering, the rupee formatting and the schedule are all covered by
 * slackSnapshotFormat.test.ts without a database or network.
 *
 * Money is whole rupees everywhere (no paise, no ×100) — see CLAUDE.md.
 */

import { readYubiHistory, yubiOutcome } from './yubiStatus.js';
import type { PeopleMetrics } from './peopleMetrics.js';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** Which India day the counts beside the totals cover: today so far, or the whole of yesterday. */
export type SnapshotWindow = 'today' | 'yesterday';

/** Every metric the snapshot reports. `total` = all-time; `period` = the count inside `window`. */
export interface SnapshotMetrics {
  /** 'today' = since 00:00 IST until now; 'yesterday' = the full previous India day (00:00 to 24:00 IST). */
  window: SnapshotWindow;
  downloads: { total: number; period: number };
  /** Customers, the Dashboard's "Total customers" (numbers that never entered their OTP are left out). */
  customers: { total: number; period: number };
  leads: { total: number; period: number };
  applications: { total: number; period: number };
  /** Each person once: the amount on their latest application (the Dashboard's "Amount requested"). */
  amountRequested: { total: number; period: number };
  /** PEOPLE who asked for offers (lib/peopleMetrics.ts checked). In the window: people who sent an application in it. */
  checkedEligibility: { total: number; period: number };
  /** PEOPLE who got at least one offer (lib/peopleMetrics.ts gotOffers), not applications. */
  offers: { total: number; period: number };
  /** PEOPLE whose check found no offers. In the window: checked in it and none of those checks returned an offer. */
  noOffers: { total: number; period: number };
  /** PEOPLE who opened a lender's page and the lender has not confirmed. In the window: tapped Apply in it, still unconfirmed. */
  tappedApply: { total: number; period: number };
  /** PEOPLE a lender confirmed an application for. In the window: tapped Apply in it and the lender has confirmed since. */
  appliedLender: { total: number; period: number };
  /** PEOPLE a lender approved whose loan is not paid out yet (Aurix lenders or through Yubi). */
  approvals: { total: number; period: number };
  /** PEOPLE whose loan a lender paid out (the Dashboard's "Loans disbursed"; Yubi included). */
  disbursals: { total: number; period: number };
  /** Rupees paid out. `reported` is false when a loan is disbursed but the lender gave no amount (Yubi). */
  disbursedAmount: { total: number; period: number; reported: boolean };
  /** Meta (Facebook) ad spend. Not yet wired to the Meta API, so `available` is false and the figures are 0. Not a line in the post until it is wired. */
  metaSpend: { total: number; period: number; available: boolean };
  /** The admin's people numbers, each person once (lib/peopleMetrics.ts). */
  people: PeopleMetrics;
  /** People who checked eligibility (the base of the conversion line). */
  checked: number;
  /** % of the people who checked eligibility whose loan was disbursed (one decimal). */
  checkedToDisbursedPct: number;
}

/** `YYYY-MM-DD` of the India day a timestamp falls in (idempotency key for the once-a-day send). */
export function istDay(nowMs: number): string {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Minutes past midnight IST for a timestamp (0–1439). */
export function istMinuteOfDay(nowMs: number): number {
  const ist = nowMs + IST_OFFSET_MS;
  return Math.floor((ist - Math.floor(ist / DAY_MS) * DAY_MS) / 60_000);
}

/** The three posts of a day. */
export type SnapshotSlot = 'morning' | 'midday' | 'evening';
export const SNAPSHOT_SLOTS: readonly SnapshotSlot[] = ['morning', 'midday', 'evening'];
/** Minutes past midnight IST for each post. */
export type SlotTimes = Record<SnapshotSlot, number>;
/** 7:00 AM, 1:00 PM, 6:00 PM India time. */
export const DEFAULT_SLOT_TIMES: SlotTimes = { morning: 420, midday: 780, evening: 1080 };
/** The morning post reports yesterday's full day; the afternoon and evening posts report today so far. */
export const SLOT_WINDOW: Record<SnapshotSlot, SnapshotWindow> = { morning: 'yesterday', midday: 'today', evening: 'today' };

export function isSnapshotSlot(v: unknown): v is SnapshotSlot {
  return typeof v === 'string' && (SNAPSHOT_SLOTS as readonly string[]).includes(v);
}

/**
 * Which post should go out now, or null. A post's turn runs from its time until the next post's time (the last one
 * until midnight), and each post goes once per India day (`lastSent[slot]` = the India day it last went). So a
 * process that was asleep at 7 AM still posts the morning message when it wakes before the next post's time, but a
 * post whose turn has passed is skipped: a server that was down all morning never posts two messages in a row.
 */
export function slotDue(
  nowMs: number,
  lastSent: Partial<Record<SnapshotSlot, string | null>>,
  times: SlotTimes = DEFAULT_SLOT_TIMES,
): SnapshotSlot | null {
  const minute = istMinuteOfDay(nowMs);
  const ordered = [...SNAPSHOT_SLOTS].sort((a, b) => times[a] - times[b]);
  let open: SnapshotSlot | null = null;
  for (const slot of ordered) if (times[slot] <= minute) open = slot;
  if (!open) return null;
  return lastSent[open] === istDay(nowMs) ? null : open;
}

/** After a failed post, how long to wait before trying again. */
export const RETRY_AFTER_MS = 15 * 60_000;

/** May a post be tried now? Always when nothing failed; after a failure, only once RETRY_AFTER_MS has passed. */
export function retryDue(nowMs: number, lastFailedAtMs: number | null): boolean {
  return lastFailedAtMs == null || nowMs - lastFailedAtMs >= RETRY_AFTER_MS;
}

/**
 * How many Yubi referrals reached approval / payout at or after `sinceMs` (and before `untilMs`, when given), read from
 * each referral's stored status history (`PartnerReferral.statusHistory`). A referral that was approved and paid out in
 * the window counts in both.
 */
export function yubiDecisionsSince(histories: unknown[], sinceMs: number, untilMs = Infinity): { approved: number; disbursed: number } {
  let approved = 0; let disbursed = 0;
  for (const raw of histories) {
    const recent = readYubiHistory(raw)
      .filter((h) => { const at = Date.parse(h.at); return at >= sinceMs && at < untilMs; })
      .map((h) => yubiOutcome(h.status));
    if (recent.includes('approved')) approved += 1;
    if (recent.includes('disbursed')) disbursed += 1;
  }
  return { approved, disbursed };
}

/** Lender-application states that mean the lender confirmed the application (customerStatus.ts LENDER_RANK, without `failed`). */
export const LENDER_CONFIRMED: readonly string[] = ['under_review', 'approved', 'rejected', 'disbursed', 'closed'];

/**
 * From the lender applications started in a window (one row each: the person and that application's state), how many
 * PEOPLE are still unconfirmed and how many the lender has confirmed. A person with several counts once, as confirmed
 * if any of theirs is: the same "furthest one wins" rule as the customer status.
 */
export function lenderStepsInWindow(rows: Array<{ userId: string; status: string }>): { tappedApply: number; appliedLender: number } {
  const confirmedBy = new Map<string, boolean>();
  for (const r of rows) confirmedBy.set(r.userId, (confirmedBy.get(r.userId) ?? false) || LENDER_CONFIRMED.includes(r.status));
  let appliedLender = 0;
  for (const c of confirmedBy.values()) if (c) appliedLender += 1;
  return { tappedApply: confirmedBy.size - appliedLender, appliedLender };
}

/** Whole rupees in Indian compact form: ₹1.2Cr, ₹3.45L, ₹5,000, ₹0. */
export function rupeeCompact(n: number): string {
  const v = Math.round(n || 0);
  if (Math.abs(v) >= 1_00_00_000) return `₹${trim(v / 1_00_00_000)}Cr`;
  if (Math.abs(v) >= 1_00_000) return `₹${trim(v / 1_00_000)}L`;
  return `₹${v.toLocaleString('en-IN')}`;
}

function trim(x: number): string {
  // At most 2 decimals, no trailing zeros (1.20 -> 1.2, 3.00 -> 3).
  return String(Math.round(x * 100) / 100);
}

function count(n: number): string {
  return (n || 0).toLocaleString('en-IN');
}

/** `change` = the count inside the snapshot's window ("+12"), blank when it is zero. */
export interface SnapshotLine { emoji: string; label: string; value: string; change: string }

/**
 * The headline metrics, in the order the owner gave on 2026-11-30 (checked eligibility, no offers, tapped Apply and
 * applied with a lender were added that day; Meta ad spend dropped until it is wired). Do not reorder without the owner. People are counted once, by the admin's rules
 * (lib/peopleMetrics.ts), so each total equals the admin's number of the same name. This is the single source of
 * truth for both the Slack blocks and the plain-text fallback.
 */
export function snapshotLines(m: SnapshotMetrics): SnapshotLine[] {
  const row = (emoji: string, label: string, value: string, change = ''): SnapshotLine => ({ emoji, label, value, change });
  return [
    row('🙋', 'Customers', count(m.customers.total), m.customers.period ? `+${count(m.customers.period)}` : ''),
    row('📝', 'Applications', count(m.applications.total), m.applications.period ? `+${count(m.applications.period)}` : ''),
    row('🔎', 'Checked eligibility', count(m.checkedEligibility.total), m.checkedEligibility.period ? `+${count(m.checkedEligibility.period)}` : ''),
    row('📞', 'Leads captured', count(m.leads.total), m.leads.period ? `+${count(m.leads.period)}` : ''),
    row('🎯', 'People who got offers', count(m.offers.total), m.offers.period ? `+${count(m.offers.period)}` : ''),
    row('💰', 'Amount requested', rupeeCompact(m.amountRequested.total), m.amountRequested.period ? `+${rupeeCompact(m.amountRequested.period)}` : ''),
    row('🚫', 'No offers found', count(m.noOffers.total), m.noOffers.period ? `+${count(m.noOffers.period)}` : ''),
    row('👆', 'Tapped Apply, not confirmed', count(m.tappedApply.total), m.tappedApply.period ? `+${count(m.tappedApply.period)}` : ''),
    row('📨', 'Applied with a lender', count(m.appliedLender.total), m.appliedLender.period ? `+${count(m.appliedLender.period)}` : ''),
    row('✅', 'Approved by a lender', count(m.approvals.total), m.approvals.period ? `+${count(m.approvals.period)}` : ''),
    row('🏦', 'Loans disbursed', count(m.disbursals.total), m.disbursals.period ? `+${count(m.disbursals.period)}` : ''),
    row('📲', 'App downloads', count(m.downloads.total), m.downloads.period ? `+${count(m.downloads.period)}` : ''),
    row('💸', 'Disbursed amount', m.disbursedAmount.reported ? rupeeCompact(m.disbursedAmount.total) : '_not reported by the lender_', m.disbursedAmount.period ? `+${rupeeCompact(m.disbursedAmount.period)}` : ''),
  ];
}

/** The conversion line: of the people who checked eligibility, how many had a loan paid out. */
export function conversionLine(m: SnapshotMetrics): string {
  return `🔁 Checked eligibility → disbursed: ${m.checkedToDisbursedPct}% (${count(m.disbursals.total)} of ${count(m.checked)} people)`;
}

/** "Mon, 30 Nov 2026" for the India day a timestamp falls in. */
export function istDayLabel(nowMs: number, withYear = true): string {
  return new Date(nowMs + IST_OFFSET_MS).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
}

/** "1:00 PM" for the India clock time of a timestamp. */
export function istClockLabel(nowMs: number): string {
  const minute = istMinuteOfDay(nowMs);
  const h = Math.floor(minute / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(minute % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The words that differ between the three posts. */
export interface SnapshotHead {
  /** "SwiftLoan morning snapshot" */
  title: string;
  emoji: string;
  /** "Mon, 30 Nov 2026" */
  dayLabel: string;
  /** What the count beside each total covers, in words. */
  covers: string;
}

const SLOT_TITLE: Record<SnapshotSlot, { emoji: string; title: string }> = {
  morning: { emoji: '🌅', title: 'SwiftLoan morning snapshot' },
  midday: { emoji: '☀️', title: 'SwiftLoan afternoon update' },
  evening: { emoji: '🌇', title: 'SwiftLoan evening update' },
};

/** The heading for a post sent at `nowMs`. The morning post names yesterday's date; the others say "today so far" with the time. */
export function snapshotHead(slot: SnapshotSlot, nowMs: number): SnapshotHead {
  const covers = SLOT_WINDOW[slot] === 'yesterday'
    ? `all-time totals, with yesterday's count (${istDayLabel(nowMs - DAY_MS, false)}, full day)`
    : `all-time totals, with today's count so far (till ${istClockLabel(nowMs)})`;
  return { ...SLOT_TITLE[slot], dayLabel: istDayLabel(nowMs), covers };
}

/** Plain-text summary used as the Slack notification fallback and in logs. */
export function snapshotText(m: SnapshotMetrics, head: SnapshotHead): string {
  const lines = snapshotLines(m).map((l) => `${l.emoji} ${l.label}: ${l.value}${l.change ? ` (${l.change} ${m.window})` : ''}`);
  return [
    `${head.emoji} ${head.title} — ${head.dayLabel}`,
    head.covers,
    ...lines,
    conversionLine(m),
  ].join('\n');
}

/** Slack Block Kit payload (blocks + fallback text) for the snapshot. */
export function snapshotBlocks(m: SnapshotMetrics, head: SnapshotHead): { text: string; blocks: unknown[] } {
  const lines = snapshotLines(m);
  const body = lines
    .map((l) => `${l.emoji}  *${l.label}:*  ${l.value}${l.change ? `   \`${l.change} ${m.window}\`` : ''}`)
    .join('\n');

  return {
    text: snapshotText(m, head),
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: `${head.emoji} ${head.title}`, emoji: true } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `*${head.dayLabel}* · ${head.covers}` }] },
      { type: 'section', text: { type: 'mrkdwn', text: body } },
      { type: 'divider' },
      {
        type: 'context',
        elements: [
          { type: 'mrkdwn', text: conversionLine(m) },
        ],
      },
    ],
  };
}
