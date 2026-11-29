/**
 * Pure formatting + scheduling for the daily Slack snapshot (lib/slackSnapshot.ts
 * does the DB reads and the webhook POST). Kept pure so the message shape, the
 * "top 10" ordering, the rupee formatting and the once-a-day 7 AM IST schedule
 * are all covered by slackSnapshotFormat.test.ts without a database or network.
 *
 * Money is whole rupees everywhere (no paise, no ×100) — see CLAUDE.md.
 */

import { readYubiHistory, yubiOutcome } from './yubiStatus.js';
import type { PeopleMetrics } from './peopleMetrics.js';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** Every metric the snapshot reports. `total` = all-time; `today` = since 00:00 IST. */
export interface SnapshotMetrics {
  downloads: { total: number; today: number };
  /** Customers, the Dashboard's "Total customers" (numbers that never entered their OTP are left out). */
  customers: { total: number; today: number };
  leads: { total: number; today: number };
  applications: { total: number; today: number };
  /** Each person once: the amount on their latest application (the Dashboard's "Amount requested"). */
  amountRequested: { total: number; today: number };
  /** PEOPLE who got at least one offer (lib/peopleMetrics.ts gotOffers), not applications. */
  offers: { total: number; today: number };
  /** PEOPLE a lender approved whose loan is not paid out yet (Aurix lenders or through Yubi). */
  approvals: { total: number; today: number };
  /** PEOPLE whose loan a lender paid out (the Dashboard's "Loans disbursed"; Yubi included). */
  disbursals: { total: number; today: number };
  /** Rupees paid out. `reported` is false when a loan is disbursed but the lender gave no amount (Yubi). */
  disbursedAmount: { total: number; today: number; reported: boolean };
  /** Meta (Facebook) ad spend. Not yet wired to the Meta API, so `available` is false and the figures are 0. */
  metaSpend: { total: number; today: number; available: boolean };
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

/**
 * Should the snapshot be sent now? True when we have not sent on this India day
 * yet AND the IST clock has reached the target minute (default 07:00 = 420). The
 * ">= target" (rather than "== target") means a process that was asleep at 7 AM
 * still sends the snapshot once when it next ticks that day — never twice, since
 * `lastSentDay` is stamped on send.
 */
export function snapshotDue(nowMs: number, lastSentDay: string | null, targetMinuteIST = 420): boolean {
  if (istMinuteOfDay(nowMs) < targetMinuteIST) return false;
  return istDay(nowMs) !== lastSentDay;
}

/** After a failed post, how long to wait before trying again. */
export const RETRY_AFTER_MS = 15 * 60_000;

/** May a post be tried now? Always when nothing failed; after a failure, only once RETRY_AFTER_MS has passed. */
export function retryDue(nowMs: number, lastFailedAtMs: number | null): boolean {
  return lastFailedAtMs == null || nowMs - lastFailedAtMs >= RETRY_AFTER_MS;
}

/**
 * How many Yubi referrals reached approval / payout at or after `sinceMs`, read from each referral's stored status
 * history (`PartnerReferral.statusHistory`). A referral that was approved and paid out in the window counts in both.
 */
export function yubiDecisionsSince(histories: unknown[], sinceMs: number): { approved: number; disbursed: number } {
  let approved = 0; let disbursed = 0;
  for (const raw of histories) {
    const recent = readYubiHistory(raw).filter((h) => Date.parse(h.at) >= sinceMs).map((h) => yubiOutcome(h.status));
    if (recent.includes('approved')) approved += 1;
    if (recent.includes('disbursed')) disbursed += 1;
  }
  return { approved, disbursed };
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

export interface SnapshotLine { emoji: string; label: string; value: string; today: string }

/**
 * The top-10 headline metrics, in the order the owner asked for them. People are counted once, by the admin's rules
 * (lib/peopleMetrics.ts), so each line equals the Dashboard card of the same name. This is the
 * single source of truth for both the Slack blocks and the plain-text fallback.
 */
export function snapshotLines(m: SnapshotMetrics): SnapshotLine[] {
  const row = (emoji: string, label: string, value: string, today = ''): SnapshotLine => ({ emoji, label, value, today });
  return [
    row('📲', 'App downloads', count(m.downloads.total), m.downloads.today ? `+${count(m.downloads.today)}` : ''),
    row('🙋', 'Customers', count(m.customers.total), m.customers.today ? `+${count(m.customers.today)}` : ''),
    row('📞', 'Leads captured', count(m.leads.total), m.leads.today ? `+${count(m.leads.today)}` : ''),
    row('📝', 'Applications', count(m.applications.total), m.applications.today ? `+${count(m.applications.today)}` : ''),
    row('💰', 'Amount requested', rupeeCompact(m.amountRequested.total), m.amountRequested.today ? `+${rupeeCompact(m.amountRequested.today)}` : ''),
    row('🎯', 'People who got offers', count(m.offers.total), m.offers.today ? `+${count(m.offers.today)}` : ''),
    row('✅', 'Approved by a lender', count(m.approvals.total), m.approvals.today ? `+${count(m.approvals.today)}` : ''),
    row('🏦', 'Loans disbursed', count(m.disbursals.total), m.disbursals.today ? `+${count(m.disbursals.today)}` : ''),
    row('💸', 'Disbursed amount', m.disbursedAmount.reported ? rupeeCompact(m.disbursedAmount.total) : '_not reported by the lender_', m.disbursedAmount.today ? `+${rupeeCompact(m.disbursedAmount.today)}` : ''),
    row('📣', 'Meta ad spend', m.metaSpend.available ? rupeeCompact(m.metaSpend.total) : '₹0 _(not wired yet)_', m.metaSpend.available && m.metaSpend.today ? `+${rupeeCompact(m.metaSpend.today)}` : ''),
  ];
}

/** The conversion line: of the people who checked eligibility, how many had a loan paid out. */
export function conversionLine(m: SnapshotMetrics): string {
  return `🔁 Checked eligibility → disbursed: ${m.checkedToDisbursedPct}% (${count(m.disbursals.total)} of ${count(m.checked)} people)`;
}

/** One-line plain-text summary used as the Slack notification fallback and in logs. */
export function snapshotText(m: SnapshotMetrics, dayLabel: string): string {
  const lines = snapshotLines(m).map((l) => `${l.emoji} ${l.label}: ${l.value}${l.today ? ` (${l.today} today)` : ''}`);
  return [
    `🌅 SwiftLoan daily snapshot — ${dayLabel}`,
    ...lines,
    conversionLine(m),
  ].join('\n');
}

/** Slack Block Kit payload (blocks + fallback text) for the snapshot. */
export function snapshotBlocks(m: SnapshotMetrics, dayLabel: string): { text: string; blocks: unknown[] } {
  const lines = snapshotLines(m);
  const body = lines
    .map((l) => `${l.emoji}  *${l.label}:*  ${l.value}${l.today ? `   \`${l.today} today\`` : ''}`)
    .join('\n');

  return {
    text: snapshotText(m, dayLabel),
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: `🌅 SwiftLoan — daily snapshot`, emoji: true } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `*${dayLabel}* · figures are all-time, with today's change where any` }] },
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
