import { describe, it, expect } from 'vitest';
import { METRIC_STATUSES, METRIC_LABELS, peopleMetrics, CARD_GROUPS, rejectedSourceOf, disbursedLenderOf, share } from './peopleMetrics.js';
import { CUSTOMER_STATUSES } from './customerStatus.js';

// People in each customer status, live prod on 27 Nov 2026.
const PEOPLE = { no_offers: 1540, otp_verified: 288, applied: 162, under_review: 97, offers_ready: 70, filling_details: 43, pan_verified: 36, lender_rejected: 8, lender_failed: 6, offers_failed: 2, checking_offers: 1 };

describe('peopleMetrics', () => {
  it('counts people once, with every percentage out of people who checked eligibility', () => {
    const m = peopleMetrics(PEOPLE);
    expect(m.total).toBe(2253);
    expect([m.checked, m.gotOffers, m.noOffers, m.tappedApply, m.appliedLender, m.rejected]).toEqual([1886, 343, 1540, 168, 105, 8]);
    expect([m.gotOffersPct, m.noOffersPct, m.tappedApplyPct, m.appliedLenderPct, m.rejectedPct]).toEqual([18.2, 81.7, 8.9, 5.6, 0.4]);
    expect(m.checkedPct).toBe(83.7); // the one share that is out of everyone
  });

  it('"rejected" = a lender turned an application down, or every lender we asked said no; one "no offers" alone is never added to it', () => {
    const m = peopleMetrics({ no_offers: 500, lender_rejected: 3, rejected: 40 });
    expect(m.rejected).toBe(43);
    expect(m.noOffers).toBe(500);
    expect(m.checked).toBe(543);
    expect(m.gotOffers).toBe(3);
    expect(METRIC_STATUSES.rejected).toEqual(['lender_rejected', 'rejected']);
    expect(METRIC_STATUSES.noOffers).toEqual(['no_offers']);
    // "Rejected by every lender" never got an offer and never applied with a lender.
    expect(METRIC_STATUSES.gotOffers as readonly string[]).not.toContain('rejected');
    expect(METRIC_STATUSES.appliedLender as readonly string[]).not.toContain('rejected');
  });

  it('a tap on Apply is not an application with a lender until the lender confirms it', () => {
    const m = peopleMetrics({ applied: 10, lender_failed: 2, under_review: 4, lender_rejected: 1 });
    expect(m.tappedApply).toBe(12);
    expect(m.appliedLender).toBe(5);
    expect(METRIC_STATUSES.appliedLender as readonly string[]).not.toContain('applied');
  });

  it('the groups fit inside each other, so no number can pass the one it is part of', () => {
    const inside = (a: readonly string[], b: readonly string[]) => a.every((k) => b.includes(k));
    expect(inside(METRIC_STATUSES.gotOffers, METRIC_STATUSES.checked)).toBe(true);
    expect(inside(METRIC_STATUSES.noOffers, METRIC_STATUSES.checked)).toBe(true);
    expect(inside(METRIC_STATUSES.tappedApply, METRIC_STATUSES.gotOffers)).toBe(true);
    expect(inside(METRIC_STATUSES.appliedLender, METRIC_STATUSES.gotOffers)).toBe(true);
    expect(inside(METRIC_STATUSES.rejected, METRIC_STATUSES.checked)).toBe(true);
    // Nobody is both "no offers" and "got offers", or both "tapped Apply" and "applied with a lender".
    expect(METRIC_STATUSES.noOffers.some((k) => (METRIC_STATUSES.gotOffers as readonly string[]).includes(k))).toBe(false);
    expect(METRIC_STATUSES.tappedApply.some((k) => (METRIC_STATUSES.appliedLender as readonly string[]).includes(k))).toBe(false);
    // Got offers = offers waiting + tapped Apply + applied with a lender, exactly.
    const m = peopleMetrics(PEOPLE);
    expect(m.gotOffers).toBe(PEOPLE.offers_ready + m.tappedApply + m.appliedLender);
  });

  it('uses only real customer statuses, and has a label for every number', () => {
    const real = CUSTOMER_STATUSES.map((s) => s.key as string);
    for (const [name, keys] of Object.entries(METRIC_STATUSES)) {
      for (const k of keys) expect(real, `${name} uses unknown status ${k}`).toContain(k);
      expect(METRIC_LABELS[name as keyof typeof METRIC_LABELS]).toBeTruthy();
    }
  });

  it('counts approved and disbursed people, and they are part of "applied with a lender"', () => {
    const m = peopleMetrics({ no_offers: 10, under_review: 5, approved: 2, disbursed: 1 });
    expect([m.approved, m.disbursed, m.appliedLender, m.gotOffers, m.checked]).toEqual([2, 1, 8, 8, 18]);
  });

  it('is all zeros with nobody, and ignores bad counts', () => {
    const m = peopleMetrics({});
    expect([m.total, m.checked, m.gotOffersPct, m.rejectedPct]).toEqual([0, 0, 0, 0]);
    expect(peopleMetrics({ no_offers: -5, offers_ready: NaN as unknown as number }).checked).toBe(0);
    expect(share(1, 3)).toBe(33.3);
    expect(share(5, 0)).toBe(0);
  });
});

describe('a percentage is never above 100', () => {
  it('caps a share at 100 and never goes below 0, whatever comes in', async () => {
    const { share, wholeShare } = await import('./peopleMetrics.js');
    expect(share(130, 100)).toBe(100);
    expect(wholeShare(130, 100)).toBe(100);
    expect(share(50, 100)).toBe(50);
    expect(share(1, 3)).toBe(33.3);
    expect(wholeShare(1, 3)).toBe(33);
    expect(share(-5, 100)).toBe(0);
    expect(share(5, 0)).toBe(0);
    expect(wholeShare(5, -2)).toBe(0);
    expect(share(Number.NaN, 100)).toBe(0);
    expect(wholeShare(100, 100)).toBe(100);
  });
  it('divides every people number by a group it is part of, so no share can pass 100 by its rules', async () => {
    const { METRIC_STATUSES } = await import('./peopleMetrics.js');
    const checked = new Set<string>(METRIC_STATUSES.checked);
    for (const key of ['gotOffers', 'noOffers', 'tappedApply', 'appliedLender', 'rejected', 'approved', 'disbursed'] as const) {
      for (const status of METRIC_STATUSES[key]) expect(checked.has(status), `${key}: ${status} must be among the people who checked`).toBe(true);
    }
  });
  it('keeps every percentage between 0 and 100 for any mix of customers', async () => {
    const { peopleMetrics } = await import('./peopleMetrics.js');
    const statuses = ['lead', 'otp_pending', 'verified', 'checking_offers', 'no_offers', 'offers_failed', 'offers_ready', 'applied', 'lender_failed', 'under_review', 'approved', 'lender_rejected', 'disbursed'];
    for (let seed = 1; seed <= 40; seed++) {
      const counts = Object.fromEntries(statuses.map((k, i) => [k, (seed * (i + 3) * 7919) % 500]));
      const m = peopleMetrics(counts);
      for (const v of [m.checkedPct, m.gotOffersPct, m.noOffersPct, m.tappedApplyPct, m.appliedLenderPct, m.rejectedPct]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    }
  });
});


describe('rejectedSourceOf: who said no to a "Rejected" person', () => {
  it('both Aurix and Yubi said no, Yubi turned down an application, an Aurix lender turned one down, anyone else is not rejected', () => {
    expect(rejectedSourceOf({ key: 'rejected', detail: 'Aurix: not eligible · Yubi: not accepted' })).toBe('aurix_and_yubi');
    expect(rejectedSourceOf({ key: 'lender_rejected', detail: 'Yubi' })).toBe('yubi');
    expect(rejectedSourceOf({ key: 'lender_rejected', detail: 'Moneyview (Yubi)' })).toBe('yubi');
    expect(rejectedSourceOf({ key: 'lender_rejected', detail: 'CREDIT SEA' })).toBe('aurix');
    expect(rejectedSourceOf({ key: 'lender_rejected', detail: 'PREFR +1 more' })).toBe('aurix');
    expect(rejectedSourceOf({ key: 'lender_rejected', detail: null })).toBe('aurix');
    expect(rejectedSourceOf({ key: 'no_offers', detail: 'Not eligible' })).toBeNull();
    expect(rejectedSourceOf(null)).toBeNull();
  });
});

describe('disbursedLenderOf: which lender paid out', () => {
  it('names the lender, drops "+N more", says Yubi for a Yubi loan, and is null for anyone not disbursed', () => {
    expect(disbursedLenderOf({ key: 'disbursed', detail: 'Yubi' })).toBe('Yubi');
    expect(disbursedLenderOf({ key: 'disbursed', detail: 'Moneyview (Yubi)' })).toBe('Moneyview (Yubi)');
    expect(disbursedLenderOf({ key: 'disbursed', detail: 'CREDIT SEA +2 more' })).toBe('CREDIT SEA');
    expect(disbursedLenderOf({ key: 'disbursed', detail: null })).toBe('Lender not named');
    expect(disbursedLenderOf({ key: 'approved', detail: 'Yubi' })).toBeNull();
    expect(disbursedLenderOf(undefined)).toBeNull();
  });
});

describe('header cards: every applicant in exactly one group (owner, 2026-12-09: "it should tally")', () => {
  it('the four groups cover every "checked" status once, and nothing else', () => {
    const all = Object.values(CARD_GROUPS).flat();
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...METRIC_STATUSES.checked].sort());
  });
  it('the cards add up: groups = applied, applied + not applied = total (local prod copy, 9 Dec 2026)', () => {
    const c = peopleMetrics({ otp_verified: 421, pan_verified: 199, filling_details: 42, account_deleted: 14, checking_offers: 3, no_offers: 1930,
      rejected: 1332, offers_failed: 5, offers_ready: 100, applied: 157, under_review: 189, approved: 2, lender_rejected: 18, lender_failed: 7, disbursed: 1 }).cards;
    expect([c.total, c.applied, c.notApplied]).toEqual([4420, 3744, 676]);
    expect([c.offerReceived, c.inProgress, c.disbursed, c.rejected, c.readyToDisburse]).toEqual([264, 191, 1, 3288, 2]);
    expect(c.offerReceived + c.inProgress + c.disbursed + c.rejected).toBe(c.applied);
    expect(c.gotOffer).toBe(456); // everyone who got an offer: waiting + in progress + disbursed
    expect(c.gotOffer + c.rejected).toBe(c.applied);
    expect(c.applied + c.notApplied).toBe(c.total);
  });
});
