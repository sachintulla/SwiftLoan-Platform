// Optional email verification: the rules that do not need the database (tested in emailVerification.test.ts).
// The database side is emailVerificationDb.ts.
//
// Verifying is the customer's choice. Support-ticket emails go to an unverified address as before; a verified
// address only unlocks the emails our team writes in the admin dashboard (adminEmail.ts).
//
// A 6-digit code is emailed and only its hash is kept (same as the phone OTP). The hash also carries the
// account and the address, so a code can never verify another address or another account.

import { sha256 } from './crypto.js';
import { esc, mailBrand, mailLayout, p, textFooter, type MailBrand } from './mailLayout.js';

/** How long a code works. */
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_TTL_SECONDS = CODE_TTL_MS / 1000;
/** A code is dead after this many wrong tries. */
export const MAX_WRONG_TRIES = 5;
/** One account may ask for this many codes in 10 minutes… */
export const CODES_PER_10_MIN = 3;
/** …and this many in 24 hours. */
export const CODES_PER_DAY = 10;

export const MSG = {
  invalidEmail: 'Please enter a valid email address.',
  emailTaken: 'This email is already used on another account.',
  noEmail: 'Add an email address first.',
  tooManyCodes: 'You have asked for several codes. Please wait a little and try again.',
  sendFailed: 'We could not send the email right now. Please try again later.',
  wrongCode: 'That code is not right. Please check and try again.',
  tooManyTries: 'Too many wrong tries. Please ask for a new code.',
  expired: 'This code has expired. Please ask for a new one.',
} as const;

/** What is stored instead of the code. */
export function hashEmailCode(userId: string, email: string, code: string): string {
  return sha256(`email-verify:${userId}:${email.trim().toLowerCase()}:${code.trim()}`);
}

/** Two addresses are the same when only capitals or outer spaces differ. */
export function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? '').trim().toLowerCase();
  const y = (b ?? '').trim().toLowerCase();
  return !!x && x === y;
}

/**
 * What must be written with a new `User.email`: a different address is not verified. Use it wherever the
 * address is written, so a verified flag never outlives the address it was earned for.
 * Nothing to add when the address is the same one (or no address is being written).
 */
export function emailChangePatch(current: string | null | undefined, next: unknown): { emailVerified?: false } {
  if (next === undefined) return {};
  if (typeof next === 'string' && sameEmail(current, next)) return {};
  if ((next === null || next === '') && !current) return {};
  return { emailVerified: false };
}

/** May this account be sent another code? */
export function mayRequestCode(counts: { last10Min: number; lastDay: number }): boolean {
  return counts.last10Min < CODES_PER_10_MIN && counts.lastDay < CODES_PER_DAY;
}

export interface StoredCode {
  email: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
}

export type CodeVerdict = 'ok' | 'wrong' | 'too_many' | 'expired';

/**
 * Check a typed code against the NEWEST code sent to this account (older ones no longer count).
 *  - no code, a code for another address, one already used or withdrawn, or past its time: `expired`
 *  - five wrong tries already: `too_many`, even if this one is right
 *  - wrong: `wrong`; the fifth wrong try answers `too_many`
 * A `wrong` or a fresh `too_many` (attempts still under the limit) must be counted by the caller.
 */
export function checkCode(newest: StoredCode | null, userId: string, currentEmail: string | null | undefined, code: string, now: Date): CodeVerdict {
  if (!newest || !currentEmail || !sameEmail(newest.email, currentEmail) || newest.usedAt || newest.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (newest.attempts >= MAX_WRONG_TRIES) return 'too_many';
  if (newest.codeHash === hashEmailCode(userId, newest.email, code)) return 'ok';
  return newest.attempts + 1 >= MAX_WRONG_TRIES ? 'too_many' : 'wrong';
}

export interface BuiltMail {
  subject: string;
  text: string;
  html: string;
}

export const VERIFY_SUBJECT = 'Your SwiftLoan email verification code';
const VERIFY_NOTE = 'You are getting this email because this address was entered on a SwiftLoan account.';

/** The mail that carries the code. `name` is a first name already tidied (greetingName), or null. */
export function buildVerificationEmail(name: string | null, code: string, brand: MailBrand = mailBrand()): BuiltMail {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const text = [
    hello,
    '',
    `Your verification code is ${code}`,
    '',
    'It is valid for 10 minutes.',
    'If you did not ask for this, please ignore this email.',
    '',
    'Regards,',
    ...textFooter(brand),
    '',
    VERIFY_NOTE,
  ].join('\n');
  const body = [
    p(esc(hello)),
    p('Your verification code is'),
    `<p style="margin:0 0 16px;font:700 30px/1.2 Arial,Helvetica,sans-serif;letter-spacing:6px;color:#0A3F41">${esc(code)}</p>`,
    p('It is valid for 10 minutes.'),
    p('If you did not ask for this, please ignore this email.'),
    p('Regards,<br>SwiftLoan Support'),
  ].join('\n');
  return { subject: VERIFY_SUBJECT, text, html: mailLayout(body, VERIFY_NOTE, brand) };
}
