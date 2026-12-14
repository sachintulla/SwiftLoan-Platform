import { describe, it, expect } from 'vitest';
import { buildProfile, profileFromAccount, validDob, maskProfilePan, maskPhone, profileFilled } from './reviewProfile.js';
import { isReviewPhone, hasReviewProfilePhone, setReviewNumbers } from './reviewLogin.js';

const NOW = new Date('2026-12-14T00:00:00Z');
const typed = { pan: 'abcpe1234f', firstName: ' Asha ', lastName: 'Rao', dob: '1992-03-04', gender: 'Female', pincode: '560001', city: 'Bengaluru', employment: 'salaried', monthlyIncome: '45,000' };

describe('review profile (pure rules)', () => {
  it('builds a stored profile from typed details, tidied', () => {
    const r = buildProfile(typed, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.details).toMatchObject({ pan: 'ABCPE1234F', firstName: 'Asha', lastName: 'Rao', fullName: 'Asha Rao', dob: '1992-03-04', gender: 'female', pincode: '560001', employment: 'salaried', incomeMax: 45000 });
    expect(Object.values(r.details).every((v) => v !== undefined)).toBe(true);
  });
  it('needs a PAN, a first name and a date of birth', () => {
    const r = buildProfile({}, NOW);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(3);
  });
  it('refuses a bad PAN, PIN code, gender, employment, income and an under-18 or impossible date', () => {
    const bad = (patch: Record<string, unknown>) => buildProfile({ ...typed, ...patch }, NOW).ok;
    expect(bad({ pan: 'ABCDE12345' })).toBe(false);
    expect(bad({ pincode: '05600' })).toBe(false);
    expect(bad({ gender: 'x' })).toBe(false);
    expect(bad({ employment: 'astronaut' })).toBe(false);
    expect(bad({ monthlyIncome: '12.5' })).toBe(false);
    expect(bad({ dob: '2015-01-01' })).toBe(false);
    expect(bad({ dob: '1990-02-31' })).toBe(false);
    expect(validDob('1990-02-28', NOW)).toBe(true);
  });
  it('never keeps an email, alternate number or credit score', () => {
    const r = profileFromAccount({
      pan: 'ABCPE1234F',
      user: { firstName: 'Asha', lastName: 'Rao', dob: new Date('1992-03-04T00:00:00Z') },
      lookedUp: { email: 'a@example.com', alternateMobile: '9000000001', creditScore: 780, city: 'Pune', pincode: '411014', addressLine1: '1 Road' },
    }, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.details).not.toHaveProperty('email');
    expect(r.details).not.toHaveProperty('alternateMobile');
    expect(r.details).not.toHaveProperty('creditScore');
    expect(r.details.city).toBe('Pune');
  });
  it('copies the account values first, and the address as one block', () => {
    const r = profileFromAccount({
      pan: 'ABCPE1234F',
      user: { firstName: 'Asha', lastName: 'Rao', dob: new Date('1992-03-04T00:00:00Z'), city: 'Hyderabad', pincode: '500001', monthlyIncome: 60000 },
      lookedUp: { firstName: 'ASHA K', lastName: 'RAO', dob: '1991-01-01', addressLine1: '9 Old Street', city: 'Pune', pincode: '411014', incomeMax: 20000 },
    }, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.details).toMatchObject({ firstName: 'Asha', dob: '1992-03-04', city: 'Hyderabad', pincode: '500001', incomeMax: 60000 });
    expect(r.details.addressLine1).toBeUndefined();
  });
  it('falls back to the looked-up name, or splits a full name', () => {
    const a = profileFromAccount({ pan: 'ABCPE1234F', user: {}, lookedUp: { firstName: 'RAVI', lastName: 'K', dob: '1988-05-05' } }, NOW);
    expect(a.ok && a.details.fullName).toBe('RAVI K');
    const b = profileFromAccount({ pan: 'ABCPE1234F', user: { fullName: 'Ravi Kumar Singh', dob: new Date('1988-05-05T00:00:00Z') } }, NOW);
    expect(b.ok && [b.details.firstName, b.details.lastName]).toEqual(['Ravi Kumar', 'Singh']);
  });
  it('says an incomplete customer record is incomplete', () => {
    expect(profileFromAccount({ pan: 'ABCPE1234F', user: { firstName: 'Asha' } }, NOW).ok).toBe(false);
  });
  it('masks the PAN and the copied-from number, and lists what is filled without values', () => {
    expect(maskProfilePan('ABCPE1234F')).toBe('XXXXXX234F');
    expect(maskPhone('9876543210')).toBe('XXXXXX3210');
    const r = buildProfile(typed, NOW);
    expect(r.ok && profileFilled(r.details)).toEqual(['PAN', 'name', 'date of birth', 'gender', 'address', 'employment', 'income']);
  });
});

describe('sandbox numbers from the admin list', () => {
  it('a listed sandbox number is treated like the reviewer number; others are not', () => {
    setReviewNumbers({ sandbox: ['9000000011'], profile: ['9000000011', '9000000012'] });
    expect(isReviewPhone('9000000011')).toBe(true);
    expect(isReviewPhone('9000000012')).toBe(false);
    expect(hasReviewProfilePhone('9000000012')).toBe(true);
    setReviewNumbers({ sandbox: [], profile: [] });
    expect(isReviewPhone('9000000011')).toBe(false);
    expect(hasReviewProfilePhone('9000000012')).toBe(false);
  });
});
