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

  it('the primary referral is the one that got furthest: a disbursed loan is never hidden behind a newer new lead', () => {
    const old = ref('u1', 'DISBURSED', 1);
    const newer = ref('u1', 'NEW_LEAD', 5);
    expect(pickPrimary([newer, old])).toBe(old);
    expect(pickPrimary([old, newer])).toBe(old);
  });

  it('between equals the one the person opened Yubi with wins, then the newest', () => {
    const background = ref('u1', 'NEW_LEAD', 6);
    const opened = ref('u1', 'NEW_LEAD', 2, 3);
    expect(pickPrimary([background, opened])).toBe(opened);
    const a = ref('u2', null, 1);
    const b = ref('u2', null, 4);
    expect(pickPrimary([a, b])).toBe(b);
    expect(pickPrimary([])).toBeNull();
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

  it('the best outcome across a person\'s referrals', () => {
    expect(bestYubiOutcome(['NEW_LEAD', 'LEAD_REJECTED', null])).toBe('no_offers');
    expect(bestYubiOutcome(['LEAD_REJECTED', 'OFFER_GENERATED'])).toBe('offer');
    expect(bestYubiOutcome(['NEW_LEAD'])).toBe('lead');
    expect(bestYubiOutcome([null])).toBeNull();
    expect(bestYubiOutcome([])).toBeNull();
  });
});
