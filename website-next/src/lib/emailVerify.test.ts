import { describe, it, expect } from 'vitest';
import { cleanCodeInput, isEmailCode, isVerifiedEmail, looksLikeEmail, resendSecondsLeft } from './emailVerify';
import { accountCopy } from '@/i18n/account';

describe('email code', () => {
  it('keeps digits only, six at most', () => {
    expect(cleanCodeInput('12 34-56')).toBe('123456');
    expect(cleanCodeInput('1234567890')).toBe('123456');
    expect(cleanCodeInput('abc')).toBe('');
  });
  it('is complete only at exactly six digits', () => {
    expect(isEmailCode('123456')).toBe(true);
    expect(isEmailCode('12345')).toBe(false);
    expect(isEmailCode('1234567')).toBe(false);
    expect(isEmailCode('12345a')).toBe(false);
  });
});

describe('looksLikeEmail', () => {
  it('accepts an address and refuses half-typed text', () => {
    expect(looksLikeEmail(' asha@example.com ')).toBe(true);
    expect(looksLikeEmail('asha@example')).toBe(false);
    expect(looksLikeEmail('asha')).toBe(false);
    expect(looksLikeEmail('')).toBe(false);
  });
});

describe('isVerifiedEmail', () => {
  it('is true only for the saved, verified address', () => {
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', true)).toBe(true);
    expect(isVerifiedEmail(' Asha@Example.com ', 'asha@example.com', true)).toBe(true);
  });
  it('is false when the saved address is not verified', () => {
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', false)).toBe(false);
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', undefined)).toBe(false);
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', 'true')).toBe(false);
  });
  it('flips back to not verified as soon as the field is edited', () => {
    expect(isVerifiedEmail('asha2@example.com', 'asha@example.com', true)).toBe(false);
    expect(isVerifiedEmail('', 'asha@example.com', true)).toBe(false);
    expect(isVerifiedEmail('', '', true)).toBe(false);
  });
});

describe('resendSecondsLeft', () => {
  const sent = 1_000_000;
  it('counts down from 30 to 0', () => {
    expect(resendSecondsLeft(sent, sent)).toBe(30);
    expect(resendSecondsLeft(sent, sent + 500)).toBe(30);
    expect(resendSecondsLeft(sent, sent + 12_000)).toBe(18);
    expect(resendSecondsLeft(sent, sent + 29_100)).toBe(1);
    expect(resendSecondsLeft(sent, sent + 30_000)).toBe(0);
    expect(resendSecondsLeft(sent, sent + 90_000)).toBe(0);
  });
  it('is 0 before any code was sent, and never above the wait if the clock moved back', () => {
    expect(resendSecondsLeft(null, sent)).toBe(0);
    expect(resendSecondsLeft(sent, sent - 60_000)).toBe(30);
  });
});

describe('email verification copy', () => {
  const KEYS = [
    'emailVerified', 'emailVerify', 'emailVerifyHint', 'emailVerifySending', 'emailCodeSent', 'emailCodeLabel',
    'emailCodeConfirm', 'emailCodeConfirming', 'emailCodeResend', 'emailCodeResendIn', 'emailCodeBad', 'emailVerifyFailed', 'emailVerifiedToast',
  ] as const;
  it('exists in English, Hindi and Telugu, and is translated', () => {
    const { en, hi, te } = accountCopy as unknown as Record<string, Record<string, unknown>>;
    for (const k of KEYS) {
      for (const table of [en, hi, te]) expect(table[k], k).toBeTruthy();
    }
    expect(hi.emailVerifyHint).not.toBe(en.emailVerifyHint);
    expect(te.emailVerifyHint).not.toBe(en.emailVerifyHint);
  });
  it('names the address and the seconds', () => {
    const en = (accountCopy as any).en;
    expect(en.emailCodeSent('asha@example.com')).toBe('We sent a 6-digit code to asha@example.com.');
    expect(en.emailCodeResendIn(18)).toBe('Send a new code in 18s');
  });
});
