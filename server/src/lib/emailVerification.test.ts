import { describe, expect, it } from 'vitest';
import {
  buildVerificationEmail, checkCode, emailChangePatch, hashEmailCode, mayRequestCode, sameEmail,
  CODES_PER_10_MIN, CODES_PER_DAY, MAX_WRONG_TRIES, VERIFY_SUBJECT, type StoredCode,
} from './emailVerification.js';
import { mailOptions } from './mail.js';

const NOW = new Date('2026-12-02T10:00:00Z');
const stored = (over: Partial<StoredCode> = {}): StoredCode => ({
  email: 'asha@example.com', codeHash: hashEmailCode('u1', 'asha@example.com', '123456'),
  expiresAt: new Date(NOW.getTime() + 60_000), attempts: 0, usedAt: null, ...over,
});

describe('hashEmailCode', () => {
  it('never holds the code, and is tied to the account and the address', () => {
    const h = hashEmailCode('u1', 'asha@example.com', '123456');
    expect(h).not.toContain('123456');
    expect(h).toBe(hashEmailCode('u1', ' Asha@Example.com ', '123456'));
    expect(h).not.toBe(hashEmailCode('u2', 'asha@example.com', '123456'));
    expect(h).not.toBe(hashEmailCode('u1', 'other@example.com', '123456'));
    expect(h).not.toBe(hashEmailCode('u1', 'asha@example.com', '123457'));
  });
});

describe('sameEmail / emailChangePatch', () => {
  it('capitals and outer spaces do not make a different address', () => {
    expect(sameEmail('Asha@Example.com', ' asha@example.com')).toBe(true);
    expect(sameEmail('asha@example.com', 'asha@example.org')).toBe(false);
    expect(sameEmail(null, null)).toBe(false);
  });
  it('a different address is no longer verified', () => {
    expect(emailChangePatch('asha@example.com', 'new@example.com')).toEqual({ emailVerified: false });
    expect(emailChangePatch(null, 'new@example.com')).toEqual({ emailVerified: false });
    expect(emailChangePatch('asha@example.com', null)).toEqual({ emailVerified: false });
  });
  it('the same address, or no address in the update, keeps the flag', () => {
    expect(emailChangePatch('asha@example.com', 'ASHA@example.com')).toEqual({});
    expect(emailChangePatch('asha@example.com', undefined)).toEqual({});
    expect(emailChangePatch(null, null)).toEqual({});
  });
});

describe('mayRequestCode', () => {
  it('allows up to the limit in 10 minutes and in a day', () => {
    expect(mayRequestCode({ last10Min: 0, lastDay: 0 })).toBe(true);
    expect(mayRequestCode({ last10Min: CODES_PER_10_MIN - 1, lastDay: CODES_PER_DAY - 1 })).toBe(true);
    expect(mayRequestCode({ last10Min: CODES_PER_10_MIN, lastDay: 3 })).toBe(false);
    expect(mayRequestCode({ last10Min: 0, lastDay: CODES_PER_DAY })).toBe(false);
  });
});

describe('checkCode', () => {
  it('accepts the right code', () => {
    expect(checkCode(stored(), 'u1', 'asha@example.com', '123456', NOW)).toBe('ok');
    expect(checkCode(stored(), 'u1', 'Asha@Example.com', ' 123456 ', NOW)).toBe('ok');
  });
  it('a wrong code is wrong, and the fifth wrong try kills the code', () => {
    expect(checkCode(stored(), 'u1', 'asha@example.com', '000000', NOW)).toBe('wrong');
    expect(checkCode(stored({ attempts: MAX_WRONG_TRIES - 2 }), 'u1', 'asha@example.com', '000000', NOW)).toBe('wrong');
    expect(checkCode(stored({ attempts: MAX_WRONG_TRIES - 1 }), 'u1', 'asha@example.com', '000000', NOW)).toBe('too_many');
  });
  it('a dead code stays dead, even for the right code', () => {
    expect(checkCode(stored({ attempts: MAX_WRONG_TRIES }), 'u1', 'asha@example.com', '123456', NOW)).toBe('too_many');
  });
  it('no code, an old code, a used code: expired', () => {
    expect(checkCode(null, 'u1', 'asha@example.com', '123456', NOW)).toBe('expired');
    expect(checkCode(stored({ expiresAt: NOW }), 'u1', 'asha@example.com', '123456', NOW)).toBe('expired');
    expect(checkCode(stored({ usedAt: NOW }), 'u1', 'asha@example.com', '123456', NOW)).toBe('expired');
  });
  it('a code sent to an address the account no longer has does not count', () => {
    expect(checkCode(stored(), 'u1', 'new@example.com', '123456', NOW)).toBe('expired');
    expect(checkCode(stored(), 'u1', null, '123456', NOW)).toBe('expired');
  });
  it("another account's code does not work", () => {
    expect(checkCode(stored(), 'u2', 'asha@example.com', '123456', NOW)).toBe('wrong');
  });
});

describe('buildVerificationEmail', () => {
  const brand = { logoUrl: 'https://swiftloan.ai/icon.png', supportEmail: 'support@swiftloan.ai', phone: null, address: 'Office' };
  it('carries the code, how long it works and what to do if it was not asked for', () => {
    const m = buildVerificationEmail('Asha', '482913', brand);
    expect(m.subject).toBe(VERIFY_SUBJECT);
    expect(m.subject).toBe('Your SwiftLoan email verification code');
    for (const part of ['Hi Asha,', 'Your verification code is', '482913', 'It is valid for 10 minutes.', 'If you did not ask for this, please ignore this email.']) {
      expect(m.text).toContain(part);
      expect(m.html).toContain(part);
    }
    expect(m.html).toMatch(/font:700 30px[^>]*>482913</);
  });
  it('greets plainly when we have no name, and the code is not in the subject', () => {
    const m = buildVerificationEmail(null, '482913', brand);
    expect(m.text.startsWith('Hi,\n')).toBe(true);
    expect(m.subject).not.toContain('482913');
  });
  it('is sent as an automatic mail', () => {
    const m = buildVerificationEmail('Asha', '482913', brand);
    const o = mailOptions({ to: 'asha@example.com', ...m, autoGenerated: true }, 'support@swiftloan.ai');
    expect(o.headers).toEqual({ 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' });
  });
});
