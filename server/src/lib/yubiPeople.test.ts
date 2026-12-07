import { describe, it, expect } from 'vitest';
import {
  bestYubiOutcome, countYubiPeople, filterYubiPeople, groupYubiPeople, pickPrimary, yubiChipOf, yubiFinished, yubiRank,
  YUBI_FINISHED_CODES, type ReferralLike,
} from './yubiPeople.js';

const d = (day: number, hour = 10) => new Date(Date.UTC(2026, 11, day, hour));
let n = 0;
const ref = (userId: string, lastStatus: string | null, createdDay: number, openedDay?: number): ReferralLike => ({
  id: `r${(n += 1)}`, userId, lastStatus, createdAt: d(createdDay), appliedAt: openedDay ? d(openedDay) : null,
});

describe('one Yubi record per person', () => {
  it('ranks statuses by how far they are; no word and unknown codes are 0', () => {
    expect(yubiRank('DISBURSED')).toBeGreaterThan(yubiRank('APPLICATION_SANCTIONED'));
    expect(yubiRank('OFFER_GENERATED')).toBeGreaterThan(yubiRank('LEAD_REJECTED'));
    expect(yubiRank('LEAD_REJECTED')).toBeGreaterThan(yubiRank('NEW_LEAD'));
    expect(yubiRank(null)).toBe(0);
    expect(yubiRank('SOMETHING_NEW')).toBe(0);
  });

  it('lender progress always speaks: a disbursed loan is never hidden behind a newer new lead', () => {
    const old = ref('u1', 'DISBURSED', 1);
    const newer = ref('u1', 'NEW_LEAD', 5);
    expect(pickPrimary([newer, old])).toBe(old);
    expect(pickPrimary([old, newer])).toBe(old);
    const started = ref('u2', 'NEW_APPLICATION', 1);
    expect(pickPrimary([started, ref('u2', 'LEAD_REJECTED', 6)])).toBe(started);
  });

  it('without lender progress Yubi\'s LATEST answer wins: an old offer does not outrank today\'s lead rejected', () => {
    const offer = ref('u1', 'OFFER_GENERATED', 3);
    const rejected = ref('u1', 'LEAD_REJECTED', 7);
    expect(pickPrimary([ref('u1', 'NEW_LEAD', 1), offer, rejected])).toBe(rejected);
    // ...and a newer offer replaces an older rejection.
    const laterOffer = ref('u1', 'OFFER_GENERATED', 9);
    expect(pickPrimary([rejected, laterOffer])).toBe(laterOffer);
  });

  it('a newer referral Yubi has not answered yet does not hide its last answer; with no answer at all the newest speaks', () => {
    const answered = ref('u1', 'LEAD_REJECTED', 2);
    expect(pickPrimary([answered, ref('u1', null, 6)])).toBe(answered);
    const a = ref('u2', null, 1);
    const b = ref('u2', null, 4);
    expect(pickPrimary([a, b])).toBe(b);
    expect(pickPrimary([])).toBeNull();
  });

  it('between equal lender progress the one the person opened Yubi with wins', () => {
    const background = ref('u1', 'NEW_APPLICATION', 6);
    const opened = ref('u1', 'NEW_APPLICATION', 2, 3);
    expect(pickPrimary([background, opened])).toBe(opened);
  });

  it('groups referrals into people, once each, newest activity first', () => {
    const people = groupYubiPeople([
      ref('u1', 'NEW_LEAD', 1), ref('u1', 'LEAD_REJECTED', 2), ref('u1', null, 3),
      ref('u2', 'OFFER_GENERATED', 1, 6),
      ref('u3', null, 5),
    ]);
    expect(people.map((p) => p.userId)).toEqual(['u2', 'u3', 'u1']);
    const u1 = people.find((p) => p.userId === 'u1')!;
    expect(u1.referrals).toBe(3);
    expect(u1.opened).toBe(false);
    expect(u1.primary.lastStatus).toBe('LEAD_REJECTED');
    expect(u1.firstSentAt).toEqual(d(1));
    expect(people.find((p) => p.userId === 'u2')!.opened).toBe(true);
  });

  it('opened on ANY referral counts as opened, even when another referral is the primary', () => {
    const [p] = groupYubiPeople([ref('u1', 'NEW_LEAD', 1, 2), ref('u1', 'DISBURSED', 3)]);
    expect(p.primary.lastStatus).toBe('DISBURSED');
    expect(p.opened).toBe(true);
  });

  it('chips: Yubi\'s own word, or "waiting"; counts add up to the total and split into opened and background', () => {
    const people = groupYubiPeople([ref('u1', 'NEW_LEAD', 1), ref('u2', null, 1, 2), ref('u3', 'NEW_LEAD', 1), ref('u4', 'DISBURSED', 1, 2)]);
    expect(yubiChipOf(people.find((p) => p.userId === 'u2')!)).toBe('waiting');
    const c = countYubiPeople(people);
    expect(c).toEqual({ total: 4, opened: 2, background: 2, byStatus: { NEW_LEAD: 2, waiting: 1, DISBURSED: 1 } });
    expect(Object.values(c.byStatus).reduce((s, x) => s + x, 0)).toBe(c.total);
  });

  it('filters by opened, search, dates and status; the chips can be counted without the status', () => {
    const people = groupYubiPeople([ref('u1', 'NEW_LEAD', 1), ref('u2', 'NEW_LEAD', 1, 4), ref('u3', 'LEAD_REJECTED', 6)]);
    expect(filterYubiPeople(people, { opened: '1' }).map((p) => p.userId)).toEqual(['u2']);
    expect(filterYubiPeople(people, { opened: '0' }).map((p) => p.userId).sort()).toEqual(['u1', 'u3']);
    expect(filterYubiPeople(people, { userIds: ['u3'] }).map((p) => p.userId)).toEqual(['u3']);
    expect(filterYubiPeople(people, { userIds: [] })).toEqual([]);
    expect(filterYubiPeople(people, { from: d(3, 0) }).map((p) => p.userId).sort()).toEqual(['u2', 'u3']);
    expect(filterYubiPeople(people, { to: d(2, 0) }).map((p) => p.userId)).toEqual(['u1']);
    expect(filterYubiPeople(people, { status: 'NEW_LEAD' }).length).toBe(2);
    expect(filterYubiPeople(people, { status: 'NEW_LEAD' }, { ignoreStatus: true }).length).toBe(3);
  });

  it('finished = Yubi will say nothing more: disbursed, application rejected, no offers, lead rejected', () => {
    for (const c of ['DISBURSED', 'APPLICATION_REJECTED', 'NO_OFFERS', 'LEAD_REJECTED']) expect(yubiFinished(c)).toBe(true);
    for (const c of ['NEW_LEAD', 'OFFER_GENERATED', 'NEW_APPLICATION', 'APPLICATION_SANCTIONED', null, 'SOMETHING_NEW']) expect(yubiFinished(c)).toBe(false);
    expect([...YUBI_FINISHED_CODES].sort()).toEqual(['APPLICATION_REJECTED', 'DISBURSED', 'LEAD_REJECTED', 'NO_OFFERS']);
  });

  it('what Yubi says about a person: lender progress first, else the latest answer', () => {
    const row = (lastStatus: string | null, day: number) => ({ lastStatus, createdAt: d(day) });
    expect(bestYubiOutcome([row('OFFER_GENERATED', 3), row('LEAD_REJECTED', 7)])).toBe('no_offers');
    expect(bestYubiOutcome([row('LEAD_REJECTED', 3), row('OFFER_GENERATED', 7)])).toBe('offer');
    expect(bestYubiOutcome([row('NEW_LEAD', 1), row('LEAD_REJECTED', 2), row(null, 3)])).toBe('no_offers');
    expect(bestYubiOutcome([row('DISBURSED', 1), row('LEAD_REJECTED', 7)])).toBe('disbursed');
    expect(bestYubiOutcome([row('NEW_LEAD', 1)])).toBe('lead');
    expect(bestYubiOutcome([row(null, 1)])).toBeNull();
    expect(bestYubiOutcome([])).toBeNull();
  });
});
