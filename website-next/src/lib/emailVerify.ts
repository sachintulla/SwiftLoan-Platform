/**
 * Pure rules for the optional "verify my email" step on the profile page.
 * No React, no network: the page and its test both read these.
 */

/** Seconds the visitor waits before asking for another code. */
export const RESEND_WAIT_SECONDS = 30;
export const EMAIL_CODE_LENGTH = 6;

/** What is kept from whatever was typed or pasted into the code box: digits only, six at most. */
export function cleanCodeInput(raw: string): string {
  return String(raw ?? '').replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH);
}

/** A complete code: exactly six digits. */
export function isEmailCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

const normalise = (email: unknown) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

/** Loose shape check so "Verify" is not offered for half-typed text; the server decides for real. */
export function looksLikeEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim());
}

/**
 * Is the address in the field the one the account has verified?
 * Editing the field to anything else reads as "not verified" straight away.
 */
export function isVerifiedEmail(typed: string, savedEmail: unknown, savedVerified: unknown): boolean {
  const a = normalise(typed);
  return !!a && savedVerified === true && a === normalise(savedEmail);
}

/** Whole seconds left before "Send a new code" is allowed again (0 = allowed now). */
export function resendSecondsLeft(sentAtMs: number | null, nowMs: number, waitSeconds = RESEND_WAIT_SECONDS): number {
  if (sentAtMs == null) return 0;
  const left = Math.ceil((sentAtMs + waitSeconds * 1000 - nowMs) / 1000);
  return Math.max(0, Math.min(waitSeconds, left));
}
