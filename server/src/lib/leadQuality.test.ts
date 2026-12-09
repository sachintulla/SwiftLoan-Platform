import { describe, it, expect } from 'vitest';
import { loanReady, scoreBand, incomeBand, ageBand, outcomeOf, noOfferReason, buildLeadQuality, type LeadPerson } from './leadQuality.js';

const now = new Date('2026-12-09T00:00:00Z');
const P = (o: Partial<LeadPerson>): LeadPerson => ({ status: 'no_offers', score: null, income: null, employment: null, dob: null, state: null, prequalifyReason: null, ...o });

describe('lead quality bands', () => {
  it('score, income and age bands', () => {
    expect([scoreBand(null), scoreBand(0), scoreBand(599), scoreBand(600), scoreBand(749), scoreBand(750)]).toEqual(['none', 'none', 'lt600', '600', '700', '750']);
    expect([incomeBand(null), incomeBand(14_999), incomeBand(15_000), incomeBand(25_000), incomeBand(50_000)]).toEqual(['none', 'lt15', '15', '25', '50']);
    expect([ageBand(new Date('2006-12-10'), now), ageBand(new Date('2001-01-01'), now), ageBand(null, now)]).toEqual(['lt21', '21', 'none']);
  });
  it('outcome follows the shared counting rule', () => {
    expect([outcomeOf('pan_verified'), outcomeOf('offers_ready'), outcomeOf('lender_rejected'), outcomeOf('rejected'), outcomeOf('offers_failed')])
      .toEqual(['not_applied', 'offer', 'no_offer', 'no_offer', 'no_offer']);
  });
  it('no-offer reason: first match wins', () => {
    expect(noOfferReason(P({ status: 'lender_rejected', score: 500 }))).toBe('lender_rejected');
    expect(noOfferReason(P({ status: 'offers_failed' }))).toBe('check_failed');
    expect(noOfferReason(P({ prequalifyReason: 'duplicate', score: 500 }))).toBe('already_registered');
    expect(noOfferReason(P({ score: 600, income: 10_000 }))).toBe('low_score');
    expect(noOfferReason(P({ score: 720, income: 10_000 }))).toBe('low_income');
    expect(noOfferReason(P({ score: 720, income: 40_000, employment: 'student' }))).toBe('not_working');
    expect(noOfferReason(P({}))).toBe('no_score');
    expect(noOfferReason(P({ score: 760, income: 60_000, employment: 'salaried' }))).toBe('lender_rules');
  });
  it('loan-ready needs score, income and work', () => {
    expect(loanReady({ score: 700, income: 30_000, employment: 'salaried' })).toBe(true);
    expect(loanReady({ score: 700, income: 30_000, employment: 'student' })).toBe(false);
    expect(loanReady({ score: null, income: 30_000, employment: 'salaried' })).toBe(false);
  });
  it('offer + no offer = applied, same split as the Dashboard cards', () => {
    const r = buildLeadQuality(['offers_ready', 'under_review', 'disbursed', 'no_offers', 'rejected', 'lender_rejected', 'offers_failed', 'checking_offers'].map((status) => P({ status: status as LeadPerson['status'] })), now);
    expect([r.totals.offer, r.totals.noOffer, r.totals.pending]).toEqual([3, 5, 0]);
  });
  it('every band list adds up to everyone, and reasons add up to the no-offer people', () => {
    const people = [P({ status: 'pan_verified' }), P({ status: 'offers_ready', score: 760, state: 'telangana' }), P({ score: 550 }), P({ status: 'rejected', income: 9000 }), P({ status: 'offers_failed' })];
    const r = buildLeadQuality(people, now);
    for (const list of [r.score, r.income, r.job, r.age, r.state]) expect(list.reduce((t, b) => t + b.people, 0)).toBe(5);
    expect([r.totals.applied, r.totals.offer, r.totals.noOffer, r.totals.pending]).toEqual([4, 1, 3, 0]);
    expect(r.reasons.reduce((t, x) => t + x.people, 0)).toBe(r.totals.noOffer);
    expect(r.score.find((b) => b.key === '750')!.offerRate).toBe(100);
  });
});
