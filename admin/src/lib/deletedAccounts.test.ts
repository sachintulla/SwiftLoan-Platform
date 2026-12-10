import { describe, expect, it } from 'vitest';
import { journeyStage, customerTone, initialsOf, phoneText, profileGroups, applicationRows, countsText, fieldLabel, noOffersReasonText, profileRows, reasonText, sizeText, valueText } from './deletedAccounts';

describe('deleted accounts words', () => {
  it('says the reason in words', () => {
    expect(reasonText('privacy')).toBe('Privacy or data concerns');
    expect(reasonText('other', ' moved abroad ')).toBe('Other: moved abroad');
    expect(reasonText(null)).toBe('No reason given');
  });
  it('lists the biggest parts of the copy first', () => {
    expect(countsText({ calls: 5, applications: 2, loans: 0, kyc: 1 }, 2)).toBe('Calls (5) · Applications (2)');
    expect(countsText({})).toBe('No records');
  });
  it('formats sizes', () => {
    expect(sizeText(500)).toBe('500 B');
    expect(sizeText(2048)).toBe('2.0 KB');
  });
  it('turns field names into words', () => {
    expect(fieldLabel('monthlyIncome')).toBe('Monthly income');
    expect(fieldLabel('mobile_number')).toBe('Mobile number');
    expect(fieldLabel('pan')).toBe('PAN');
  });
  it('shows the profile in a fixed order and skips empty values', () => {
    const rows = profileRows({ zeta: 'z', city: 'Pune', fullName: 'Asha', email: null, nested: { a: 1 } });
    expect(rows.map(([k]) => k)).toEqual(['fullName', 'city', 'zeta']);
    expect(valueText(true)).toBe('Yes');
    expect(valueText(null)).toBe('—');
    expect(valueText(30000, 'monthlyIncome')).toContain('30,000');
    expect(valueText('1992-03-04T00:00:00.000Z', 'dob')).not.toContain('T00');
  });
  it('lists the applications newest first with their lenders and reason', () => {
    const rows = applicationRows({ applications: [
      { id: 'a1', ref: 'SL-1', amount: 50000, status: 'rejected', prequalifyReason: 'duplicate', offers: [], lenderApplications: [], updatedAt: '2026-12-01T00:00:00Z' },
      { id: 'a2', ref: 'SL-2', amount: 90000, status: 'handoff', offers: [{ id: 'o1', lenderName: 'KreditBee' }],
        lenderApplications: [{ offerId: 'o1', status: 'handoff', lenderNote: 'Unknown error. (at kyc)' }], updatedAt: '2026-12-05T00:00:00Z' },
    ] });
    expect(rows.map((r) => r.ref)).toEqual(['SL-2', 'SL-1']);
    expect(rows[0].lenders).toEqual([{ name: 'KreditBee', status: 'handoff', note: 'Unknown error. (at kyc)' }]);
    expect(rows[1].reason).toBe('Already registered with the lender');
    expect(applicationRows(null)).toEqual([]);
    expect(noOffersReasonText('not_eligible')).toBe('Not eligible per lender rules');
  });
  it('places the person on the 5 journey steps', () => {
    expect(journeyStage('pan_verified')).toEqual({ done: 2, at: 2, problem: false });
    expect(journeyStage('rejected')).toEqual({ done: 3, at: 3, problem: true });
    expect(journeyStage('applied')).toEqual({ done: 5, at: null, problem: false });
    expect(journeyStage(null)).toEqual({ done: 0, at: 0, problem: false });
  });
  it('colours, initials and phone', () => {
    expect(customerTone('no_offers')).toBe('red');
    expect(customerTone('whatever')).toBe('grey');
    expect(initialsOf('Sample Person One')).toBe('SO');
    expect(initialsOf('')).toBe('#');
    expect(phoneText('9000000101')).toBe('+91 90000 00101');
  });
  it('groups the profile and puts unknown fields under Other', () => {
    const g = profileGroups({ fullName: 'A', phone: '9', pan: 'XXXX1234', city: 'Pune', notifyPromoOffers: false, id: 'x', empty: '' });
    expect(g.map((x) => x.title)).toEqual(['Personal', 'Contact', 'Identity and credit', 'Address', 'Other']);
    expect(g[4].rows.map(([k]) => k)).toEqual(['notifyPromoOffers']);
  });
});
