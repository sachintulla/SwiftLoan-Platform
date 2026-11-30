import { describe, it, expect } from 'vitest';
import {
  rupeeCompact, istDay, istMinuteOfDay, slotDue, snapshotLines, snapshotText, snapshotBlocks, snapshotHead,
  conversionLine, retryDue, RETRY_AFTER_MS, yubiDecisionsSince, istClockLabel, istDayLabel,
  SLOT_WINDOW, DEFAULT_SLOT_TIMES, isSnapshotSlot, lenderStepsInWindow,
  type SnapshotMetrics,
} from './slackSnapshotFormat.js';
import { peopleMetrics } from './peopleMetrics.js';

const metrics: SnapshotMetrics = {
  window: 'today',
  downloads: { total: 1240, period: 12 },
  customers: { total: 806, period: 5 },
  leads: { total: 430, period: 0 },
  applications: { total: 806, period: 7 },
  amountRequested: { total: 2_45_00_000, period: 3_50_000 },
  checkedEligibility: { total: 800, period: 9 },
  offers: { total: 560, period: 4 },
  noOffers: { total: 240, period: 5 },
  tappedApply: { total: 60, period: 2 },
  appliedLender: { total: 13, period: 0 },
  approvals: { total: 10, period: 1 },
  disbursals: { total: 3, period: 0 },
  disbursedAmount: { total: 12_00_000, period: 0, reported: true },
  metaSpend: { total: 0, period: 0, available: false },
  people: peopleMetrics({ no_offers: 240, offers_ready: 547, approved: 10, disbursed: 3, otp_verified: 6 }),
  checked: 800,
  checkedToDisbursedPct: 0.4,
};

describe('rupeeCompact', () => {
  it('formats crores, lakhs and plain rupees in Indian style', () => {
    expect(rupeeCompact(2_45_00_000)).toBe('₹2.45Cr');
    expect(rupeeCompact(3_50_000)).toBe('₹3.5L');
    expect(rupeeCompact(5_000)).toBe('₹5,000');
    expect(rupeeCompact(0)).toBe('₹0');
    expect(rupeeCompact(1_00_00_000)).toBe('₹1Cr');
  });
});

describe('IST helpers', () => {
  it('istDay is the India calendar day', () => {
    // 2026-11-13T20:00:00Z = 2026-11-14 01:30 IST
    expect(istDay(Date.parse('2026-11-13T20:00:00Z'))).toBe('2026-11-14');
  });
  it('istMinuteOfDay is minutes past IST midnight', () => {
    // 2026-11-13T01:30:00Z = 07:00 IST = 420
    expect(istMinuteOfDay(Date.parse('2026-11-13T01:30:00Z'))).toBe(420);
    // 00:00 IST = 2026-11-12T18:30:00Z
    expect(istMinuteOfDay(Date.parse('2026-11-12T18:30:00Z'))).toBe(0);
  });
});

describe('slotDue: three posts a day', () => {
  const at = (hhmmIST: string) => Date.parse(`2026-11-13T${hhmmIST}:00+05:30`);
  const DAY = '2026-11-13';
  it('nothing is due before the morning time', () => {
    expect(slotDue(at('06:59'), {})).toBeNull();
  });
  it('the morning post is due from 7:00 AM until the afternoon time', () => {
    expect(slotDue(at('07:00'), {})).toBe('morning');
    expect(slotDue(at('12:59'), {})).toBe('morning'); // catches up if the 7 AM tick was missed
  });
  it('the afternoon post is due from 1:00 PM and the evening one from 6:00 PM', () => {
    expect(slotDue(at('13:00'), { morning: DAY })).toBe('midday');
    expect(slotDue(at('18:00'), { morning: DAY, midday: DAY })).toBe('evening');
    expect(slotDue(at('23:59'), { morning: DAY, midday: DAY })).toBe('evening');
  });
  it('each post goes once per India day', () => {
    expect(slotDue(at('07:01'), { morning: DAY })).toBeNull();
    expect(slotDue(at('13:01'), { morning: DAY, midday: DAY })).toBeNull();
    expect(slotDue(at('18:01'), { morning: DAY, midday: DAY, evening: DAY })).toBeNull();
    // Yesterday's stamps do not block today.
    expect(slotDue(at('07:00'), { morning: '2026-11-12', midday: '2026-11-12', evening: '2026-11-12' })).toBe('morning');
  });
  it('a post whose turn has passed is skipped: never two in a row after an outage', () => {
    // Down all morning, back at 1:05 PM: only the afternoon post goes; the morning one is not sent late.
    expect(slotDue(at('13:05'), {})).toBe('midday');
    expect(slotDue(at('13:06'), { midday: DAY })).toBeNull();
  });
  it('honours times changed in Admin', () => {
    const times = { morning: 480, midday: 720, evening: 1200 }; // 8:00, 12:00, 20:00
    expect(slotDue(at('07:30'), {}, times)).toBeNull();
    expect(slotDue(at('08:00'), {}, times)).toBe('morning');
    expect(slotDue(at('12:00'), { morning: DAY }, times)).toBe('midday');
    expect(slotDue(at('18:30'), { morning: DAY, midday: DAY }, times)).toBeNull();
    expect(slotDue(at('20:00'), { morning: DAY, midday: DAY }, times)).toBe('evening');
  });
  it('defaults are 7 AM, 1 PM and 6 PM; morning reports yesterday, the others today', () => {
    expect(DEFAULT_SLOT_TIMES).toEqual({ morning: 420, midday: 780, evening: 1080 });
    expect(SLOT_WINDOW).toEqual({ morning: 'yesterday', midday: 'today', evening: 'today' });
    expect(isSnapshotSlot('evening')).toBe(true);
    expect(isSnapshotSlot('night')).toBe(false);
  });
});

describe('snapshotLines', () => {
  it('lists the headline metrics in the owner\'s order, without Meta ad spend', () => {
    const lines = snapshotLines(metrics);
    expect(lines.map((l) => l.label)).toEqual([
      'Customers', 'Applications', 'Checked eligibility', 'Leads captured', 'People who got offers', 'Amount requested',
      'No offers found', 'Tapped Apply, not confirmed', 'Applied with a lender', 'Approved by a lender', 'Loans disbursed',
      'App downloads', 'Disbursed amount',
    ]);
  });
  it('shows the count only when non-zero', () => {
    const by = Object.fromEntries(snapshotLines(metrics).map((l) => [l.label, l]));
    expect(by['App downloads'].change).toBe('+12');
    expect(by['Leads captured'].change).toBe('');        // +0 -> blank
    expect(by['Amount requested'].change).toBe('+₹3.5L');
  });
  it('the four funnel lines carry the admin totals and the window count', () => {
    const by = Object.fromEntries(snapshotLines(metrics).map((l) => [l.label, l]));
    expect(by['Checked eligibility']).toMatchObject({ value: '800', change: '+9' });
    expect(by['No offers found']).toMatchObject({ value: '240', change: '+5' });
    expect(by['Tapped Apply, not confirmed']).toMatchObject({ value: '60', change: '+2' });
    expect(by['Applied with a lender']).toMatchObject({ value: '13', change: '' });
  });
});

describe('lenderStepsInWindow', () => {
  it('counts each person once: confirmed if any of their lender applications is', () => {
    expect(lenderStepsInWindow([
      { userId: 'a', status: 'handoff' },                                   // tapped, not confirmed
      { userId: 'b', status: 'handoff' }, { userId: 'b', status: 'under_review' }, // two lenders, one confirmed
      { userId: 'c', status: 'failed' },                                    // failed at the lender: not confirmed
      { userId: 'd', status: 'rejected' },                                  // a lender rejection is a confirmed application
      { userId: 'e', status: 'disbursed' },
    ])).toEqual({ tappedApply: 2, appliedLender: 3 });
  });
  it('nobody started = zero', () => {
    expect(lenderStepsInWindow([])).toEqual({ tappedApply: 0, appliedLender: 0 });
  });
});

describe('snapshotHead / snapshotText / snapshotBlocks', () => {
  const sevenAm = Date.parse('2026-11-30T07:00:00+05:30');
  const onePm = Date.parse('2026-11-30T13:00:00+05:30');
  const sixPm = Date.parse('2026-11-30T18:00:00+05:30');

  it('India clock and day labels', () => {
    expect(istClockLabel(sevenAm)).toBe('7:00 AM');
    expect(istClockLabel(onePm)).toBe('1:00 PM');
    expect(istClockLabel(Date.parse('2026-11-30T00:05:00+05:30'))).toBe('12:05 AM');
    expect(istClockLabel(Date.parse('2026-11-30T12:30:00+05:30'))).toBe('12:30 PM');
    expect(istDayLabel(sevenAm)).toContain('30 Nov');
    expect(istDayLabel(sevenAm)).toContain('2026');
  });
  it('the morning post says the count is yesterday\'s full day and names that date', () => {
    const head = snapshotHead('morning', sevenAm);
    expect(head.title).toBe('SwiftLoan morning snapshot');
    expect(head.dayLabel).toContain('30 Nov');
    expect(head.covers).toContain("yesterday's count");
    expect(head.covers).toContain('29 Nov');
    expect(head.covers).toContain('full day');
  });
  it('the afternoon and evening posts say today so far, with the time', () => {
    expect(snapshotHead('midday', onePm).title).toBe('SwiftLoan afternoon update');
    expect(snapshotHead('midday', onePm).covers).toContain("today's count so far (till 1:00 PM)");
    expect(snapshotHead('evening', sixPm).title).toBe('SwiftLoan evening update');
    expect(snapshotHead('evening', sixPm).covers).toContain('till 6:00 PM');
  });
  it('text includes the header, every metric and the conversion line', () => {
    const t = snapshotText(metrics, snapshotHead('midday', onePm));
    expect(t).toContain('SwiftLoan afternoon update');
    expect(t).toContain('App downloads: 1,240 (+12 today)');
    expect(t).toContain('Checked eligibility → disbursed: 0.4% (3 of 800 people)');
  });
  it('the count is labelled with the window it covers', () => {
    const y = { ...metrics, window: 'yesterday' as const };
    expect(snapshotText(y, snapshotHead('morning', sevenAm))).toContain('App downloads: 1,240 (+12 yesterday)');
    const body = JSON.stringify(snapshotBlocks(y, snapshotHead('morning', sevenAm)).blocks);
    expect(body).toContain('+12 yesterday');
    expect(body).not.toContain('+12 today');
    expect(JSON.stringify(snapshotBlocks(metrics, snapshotHead('evening', sixPm)).blocks)).toContain('+12 today');
  });
  it('blocks carry a header, a body section and the fallback text', () => {
    const p = snapshotBlocks(metrics, snapshotHead('morning', sevenAm));
    expect(p.text).toContain('SwiftLoan morning snapshot');
    const types = (p.blocks as Array<{ type: string }>).map((b) => b.type);
    expect(types).toContain('header');
    expect(types).toContain('section');
    expect(types).toContain('divider');
  });
});

describe('disbursed amount', () => {
  it('says the lender did not report it when a loan is disbursed with no amount (Yubi)', () => {
    const line = snapshotLines({ ...metrics, disbursedAmount: { total: 0, period: 0, reported: false } }).find((l) => l.label === 'Disbursed amount')!;
    expect(line.value).toContain('not reported');
    expect(line.value).not.toContain('₹0');
  });
  it('shows rupees when a lender reported them', () => {
    expect(snapshotLines(metrics).find((l) => l.label === 'Disbursed amount')!.value).toBe('₹12L');
  });
});

describe('conversionLine', () => {
  it('is people disbursed out of people who checked eligibility', () => {
    expect(conversionLine({ ...metrics, disbursals: { total: 1, period: 0 }, checked: 2126, checkedToDisbursedPct: 0 }))
      .toBe('🔁 Checked eligibility → disbursed: 0% (1 of 2,126 people)');
  });
});

describe('retryDue', () => {
  const t = Date.parse('2026-11-29T02:00:00Z');
  it('allows a try when nothing has failed', () => { expect(retryDue(t, null)).toBe(true); });
  it('holds back for 15 minutes after a failed post, then allows one', () => {
    expect(retryDue(t + 60_000, t)).toBe(false);
    expect(retryDue(t + RETRY_AFTER_MS - 1, t)).toBe(false);
    expect(retryDue(t + RETRY_AFTER_MS, t)).toBe(true);
  });
});

describe('yubiDecisionsSince', () => {
  const since = Date.parse('2026-11-25T18:30:00Z'); // 26 Nov 00:00 IST
  const h = (status: string, at: string) => ({ status, at, source: 'webhook' });
  it('counts a referral approved and paid out today in both', () => {
    const today = [h('NEW_APPLICATION', '2026-11-26T10:00:00Z'), h('APPLICATION_SANCTIONED', '2026-11-26T11:00:00Z'), h('DISBURSED', '2026-11-26T13:00:00Z')];
    expect(yubiDecisionsSince([today], since)).toEqual({ approved: 1, disbursed: 1 });
  });
  it('with an end time, counts only decisions inside the window (yesterday\'s full day)', () => {
    const dayMs = 86_400_000;
    const yesterday = [h('APPLICATION_SANCTIONED', new Date(since - dayMs + 3_600_000).toISOString())];
    const todayOnly = [h('DISBURSED', new Date(since + 3_600_000).toISOString())];
    expect(yubiDecisionsSince([yesterday, todayOnly], since - dayMs, since)).toEqual({ approved: 1, disbursed: 0 });
    expect(yubiDecisionsSince([yesterday, todayOnly], since)).toEqual({ approved: 0, disbursed: 1 });
  });
  it('ignores steps from before today and referrals with no decision', () => {
    const old = [h('APPLICATION_SANCTIONED', '2026-11-24T11:00:00Z'), h('DISBURSED', '2026-11-25T10:00:00Z')];
    const lead = [h('NEW_LEAD', '2026-11-26T10:00:00Z')];
    expect(yubiDecisionsSince([old, lead, null, 'junk'], since)).toEqual({ approved: 0, disbursed: 0 });
  });
  it('counts each referral once however many approval steps it passed', () => {
    const steps = [h('APPLICATION_SANCTIONED', '2026-11-26T11:00:00Z'), h('AGREEMENT_SIGNED', '2026-11-26T12:00:00Z')];
    expect(yubiDecisionsSince([steps], since)).toEqual({ approved: 1, disbursed: 0 });
  });
});
