import { describe, it, expect } from 'vitest';
import { stripSecrets, maskSnapshot, countsOf, readSearch, tenDigits, displayNameOf, leftOffOf, noOffersReasonText } from './deletedAccounts.js';

describe('stripSecrets', () => {
  it('drops login secrets and encrypted blobs at any depth, keeps the rest', () => {
    const out = stripSecrets({
      phone: '9876543210', passwordHash: 'x', aurixToken: 't', panEnc: 'v1.a.b.c',
      applications: [{ id: 'a', panNumber: 'ABCDE1234F', amount: 50000 }],
    }) as Record<string, unknown>;
    expect(out).toEqual({ phone: '9876543210', applications: [{ id: 'a', amount: 50000 }] });
  });
  it('turns dates into ISO text', () => {
    expect(stripSecrets({ at: new Date('2026-12-10T00:00:00Z') })).toEqual({ at: '2026-12-10T00:00:00.000Z' });
  });
});

describe('maskSnapshot', () => {
  const copy = {
    profile: {
      fullName: 'Asha Kumari', phone: '9876543210', email: 'asha@example.com', pan: 'ABCDE1234F',
      addressLine1: '12 MG Road', dob: '1990-05-17T00:00:00.000Z', city: 'Bengaluru', monthlyIncome: 65000,
    },
    revasureLeads: [{ request: { mobile_number: '9876543210', pan_number: 'ABCDE1234F' } }],
    calls: [{ transcript: 'My PAN is ABCDE1234F, please check' }],
  };
  const m = maskSnapshot(copy) as typeof copy;
  it('masks the PAN, keeping the last 4', () => {
    expect(m.profile.pan).toBe('XXXXXX234F');
    expect(m.revasureLeads[0].request.pan_number).toBe('XXXXXX234F');
  });
  it('masks a PAN written inside other text too', () => {
    expect(m.calls[0].transcript).toBe('My PAN is XXXXXX234F, please check');
  });
  it('shows everything else as it is', () => {
    expect(m.profile.phone).toBe('9876543210');
    expect(m.profile.email).toBe('asha@example.com');
    expect(m.profile.addressLine1).toBe('12 MG Road');
    expect(m.profile.dob).toBe('1990-05-17T00:00:00.000Z');
    expect(m.revasureLeads[0].request.mobile_number).toBe('9876543210');
    expect(m.profile.monthlyIncome).toBe(65000);
  });
  it('does not change the original', () => {
    expect(copy.profile.pan).toBe('ABCDE1234F');
  });
});

describe('where they left off', () => {
  it('says the step in words', () => {
    expect(leftOffOf('pan_verified', true).label).toBe('PAN done, stopped at Basic details');
    expect(leftOffOf('rejected', true).label).toBe('Checked eligibility, got no offers');
    expect(leftOffOf(null, true).key).toBe('not_started');
    expect(leftOffOf(null, false).key).toBe('never_signed_in');
  });
  it('says why there were no offers', () => {
    expect(noOffersReasonText('duplicate')).toBe('Already registered with the lender');
    expect(noOffersReasonText('not_eligible')).toBe('Not eligible per lender rules');
    expect(noOffersReasonText(null)).toBeNull();
  });
});

describe('countsOf', () => {
  it('counts the non-empty lists only', () => {
    expect(countsOf({ applications: [1, 2], loans: [], calls: [1], profile: {} })).toEqual({ applications: 2, calls: 1 });
  });
});

describe('readSearch', () => {
  it('reads a full number in any common form', () => {
    expect(readSearch('+91 98765 43210')).toEqual({ kind: 'phone', phone: '9876543210' });
    expect(readSearch('09876543210')).toEqual({ kind: 'phone', phone: '9876543210' });
  });
  it('reads 4 digits as the last 4', () => {
    expect(readSearch('3210')).toEqual({ kind: 'last4', last4: '3210' });
  });
  it('reads anything else as a name, and empty as no search', () => {
    expect(readSearch(' asha ')).toEqual({ kind: 'name', text: 'asha' });
    expect(readSearch('')).toBeNull();
    expect(readSearch(undefined)).toBeNull();
  });
});

describe('small helpers', () => {
  it('normalises phones', () => {
    expect(tenDigits('919876543210')).toBe('9876543210');
    expect(tenDigits('12345')).toBeNull();
  });
  it('picks the first real name', () => {
    expect(displayNameOf(null, '  ', ' Ravi  Teja ')).toBe('Ravi Teja');
    expect(displayNameOf(undefined)).toBeNull();
  });
});
