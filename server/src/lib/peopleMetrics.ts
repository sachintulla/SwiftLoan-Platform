/**
 * THE counting rules for the admin (owner's decision, 2026-11-27): every page that shows "got offers", "no offers",
 * "applied", "rejected" reads them from here, so the Dashboard, the Customers page, the lender chart and the daily
 * Slack message cannot disagree. Pure (no database); tested in peopleMetrics.test.ts. Database side: peopleMetricsDb.ts.
 *
 * Rules:
 *   1. PEOPLE are counted, once each. A person is in exactly one status (lib/customerStatus.ts), so the groups below
 *      never overlap in a way that double counts and never exceed the total.
 *   2. The words mean one thing everywhere:
 *        Checked eligibility   asked for offers (sent an application). Never called "applied".
 *        Got offers            at least one lender made an offer.
 *        No offers             the eligibility check found none, and Yubi has not said no (yet).
 *        Tapped Apply          opened a lender's page; the lender has not confirmed an application.
 *        Applied with a lender the lender confirmed the application (it is under review or further).
 *        Rejected              a lender turned down an application the customer made, OR every lender we asked said
 *                              no (owner, 2026-12-07: Aurix found no offers and Yubi did not accept the person either).
 *                              One lender's "no" alone is still "No offers", never "rejected".
 *        Approved / Disbursed  a lender said yes / paid the loan out. Lenders reached through Yubi count too
 *                              (Yubi reports decisions; the Aurix lenders do not yet): lib/yubiStatus.ts.
 *   3. Every percentage is out of the people who checked eligibility (`checked`), except `checkedPct`, which is out
 *      of everyone in the slice.
 */
import type { CustomerStatusKey } from './customerStatus.js';

/** Which statuses each word covers. The single source: no page keeps its own list. */
export const METRIC_STATUSES = {
  checked: ['checking_offers', 'no_offers', 'rejected', 'offers_failed', 'offers_ready', 'applied', 'lender_failed', 'under_review', 'approved', 'lender_rejected', 'disbursed'],
  gotOffers: ['offers_ready', 'applied', 'lender_failed', 'under_review', 'approved', 'lender_rejected', 'disbursed'],
  noOffers: ['no_offers'],
  tappedApply: ['applied', 'lender_failed'],
  appliedLender: ['under_review', 'approved', 'lender_rejected', 'disbursed'],
  rejected: ['lender_rejected', 'rejected'],
  approved: ['approved'],
  disbursed: ['disbursed'],
} as const satisfies Record<string, readonly CustomerStatusKey[]>;

export type MetricKey = keyof typeof METRIC_STATUSES;

/**
 * The header cards on the Dashboard and the Customers page (owner, 2026-12-09: "it should tally"). Every person who
 * applied (= `checked`) is in EXACTLY ONE group, so Offer received + In progress + Disbursed + Rejected = Applied.
 * "Rejected" here is any "no" so far: the offers check found none (Yubi may still answer: such a person moves to Offer
 * received if Yubi later makes an offer), every lender said no, a lender turned the application down, or the check failed
 * or never answered. This is NOT the narrower `rejected` above (lender decisions only), which Slack and the graphs keep.
 */
export const CARD_GROUPS = {
  offerReceived: ['offers_ready', 'applied', 'lender_failed'],
  inProgress: ['under_review', 'approved'],
  disbursed: ['disbursed'],
  rejected: ['no_offers', 'rejected', 'lender_rejected', 'offers_failed', 'checking_offers'],
} as const satisfies Record<string, readonly CustomerStatusKey[]>;

export interface PeopleCards {
  total: number; applied: number; appliedPct: number; notApplied: number;
  offerReceived: number; offerReceivedPct: number;
  /** Everyone who got an offer (owner, 2026-12-11): offerReceived + inProgress + disbursed. The Offer received CARD shows this;
   *  In progress and Disbursed are parts of it. The four exclusive groups above still add up to Applied (the pie). */
  gotOffer: number; gotOfferPct: number;
  inProgress: number; inProgressPct: number; readyToDisburse: number;
  disbursed: number; disbursedPct: number;
  rejected: number; rejectedPct: number;
}

/** The words shown in the admin for each number. */
export const METRIC_LABELS: Record<MetricKey, string> = {
  checked: 'Checked eligibility',
  gotOffers: 'Got offers',
  noOffers: 'No offers',
  tappedApply: 'Tapped Apply, not confirmed',
  appliedLender: 'Applied with a lender',
  rejected: 'Rejected',
  approved: 'Approved by a lender',
  disbursed: 'Disbursed',
};

export interface PeopleMetrics {
  /** Everyone in the slice. */
  total: number;
  checked: number; checkedPct: number;
  gotOffers: number; gotOffersPct: number;
  noOffers: number; noOffersPct: number;
  tappedApply: number; tappedApplyPct: number;
  appliedLender: number; appliedLenderPct: number;
  rejected: number; rejectedPct: number;
  /** A lender said yes and the money is not out yet / the loan was paid out (Aurix lenders or through Yubi). */
  approved: number;
  disbursed: number;
  /** The header cards: groups that add up to `checked` (see CARD_GROUPS). */
  cards: PeopleCards;
}

/**
 * Share to one decimal place; 0 when there is nobody to divide by. A share is a part of a whole, so it is never shown
 * above 100 or below 0: if a count ever came in bigger than its whole, the page says 100%, not 130%.
 */
export function share(n: number, of: number): number {
  if (!(of > 0) || !(n > 0)) return 0;
  return Math.min(100, Math.round((n / of) * 1000) / 10);
}

/** The same, as a whole number. */
export function wholeShare(n: number, of: number): number {
  if (!(of > 0) || !(n > 0)) return 0;
  return Math.min(100, Math.round((n / of) * 100));
}

/**
 * Who said no to a person counted as "Rejected" (owner, 2026-12-09: show where the Rejected number comes from).
 * `aurix_and_yubi` = the offers check (Aurix) found nothing AND Yubi did not accept them (status `rejected`);
 * `yubi` / `aurix` = that lender turned down an application the person made (status `lender_rejected`; a Yubi lender
 * application is named "Yubi" or "<lender> (Yubi)", see yubiStatus.ts yubiAsLenderFact). Revasure is not part of the
 * customer status, so it never appears here. Anyone else: null.
 */
export type RejectedSource = 'aurix_and_yubi' | 'aurix' | 'yubi';
export function rejectedSourceOf(s: { key: string; detail?: string | null } | null | undefined): RejectedSource | null {
  if (!s) return null;
  if (s.key === 'rejected') return 'aurix_and_yubi';
  if (s.key !== 'lender_rejected') return null;
  const d = (s.detail ?? '').trim();
  return /^yubi\b/i.test(d) || /\(yubi\)/i.test(d) ? 'yubi' : 'aurix';
}

/**
 * Which lender paid out a "Loans disbursed" person (owner, 2026-12-09: show the lender on the Dashboard card). The name is the one
 * the customer status carries: an Aurix lender's own name, or "Yubi" / "<lender> (Yubi)" (Yubi's updates name no lender so far).
 * " +N more" (other lenders the person also applied to) is dropped. Anyone not disbursed: null.
 */
export function disbursedLenderOf(s: { key: string; detail?: string | null } | null | undefined): string | null {
  if (!s || s.key !== 'disbursed') return null;
  const name = (s.detail ?? '').replace(/\s*\+\d+ more$/i, '').trim();
  return name || 'Lender not named';
}

/** The numbers, from how many people are in each customer status. */
export function peopleMetrics(counts: Record<string, number>): PeopleMetrics {
  const n = (k: string) => Math.max(0, Math.floor(counts[k] || 0));
  const sum = (keys: readonly string[]) => keys.reduce((s, k) => s + n(k), 0);
  const total = Object.keys(counts).reduce((s, k) => s + n(k), 0);
  const checked = sum(METRIC_STATUSES.checked);
  const of = (keys: readonly string[]) => { const v = sum(keys); return [v, share(v, checked)] as const; };
  const [gotOffers, gotOffersPct] = of(METRIC_STATUSES.gotOffers);
  const [noOffers, noOffersPct] = of(METRIC_STATUSES.noOffers);
  const [tappedApply, tappedApplyPct] = of(METRIC_STATUSES.tappedApply);
  const [appliedLender, appliedLenderPct] = of(METRIC_STATUSES.appliedLender);
  const [rejected, rejectedPct] = of(METRIC_STATUSES.rejected);
  return {
    total,
    checked, checkedPct: share(checked, total),
    gotOffers, gotOffersPct, noOffers, noOffersPct, tappedApply, tappedApplyPct, appliedLender, appliedLenderPct, rejected, rejectedPct,
    approved: sum(METRIC_STATUSES.approved), disbursed: sum(METRIC_STATUSES.disbursed),
    cards: {
      total, applied: checked, appliedPct: share(checked, total), notApplied: Math.max(0, total - checked),
      ...(() => {
        const g = (k: keyof typeof CARD_GROUPS) => { const v = sum(CARD_GROUPS[k]); return [v, share(v, checked)] as const; };
        const [offerReceived, offerReceivedPct] = g('offerReceived');
        const [inProgress, inProgressPct] = g('inProgress');
        const [disbursed, disbursedPct] = g('disbursed');
        const [rejected, rejectedPct] = g('rejected');
        const gotOffer = offerReceived + inProgress + disbursed;
        return { offerReceived, offerReceivedPct, gotOffer, gotOfferPct: share(gotOffer, checked), inProgress, inProgressPct, readyToDisburse: n('approved'), disbursed, disbursedPct, rejected, rejectedPct };
      })(),
    },
  };
}
