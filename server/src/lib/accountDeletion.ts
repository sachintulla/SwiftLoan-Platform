import { yubiOutcome } from './yubiStatus.js';

/**
 * Why an account is being deleted — validation for the reason the person gives.
 *
 * The website makes the reason mandatory (a deletion should be deliberate, and the reason is the
 * only product signal we keep once the account is gone). Builds already in the stores call
 * DELETE /users/me with no body, so for the app the reason stays optional.
 */
export const DELETION_REASONS = [
  'no_longer_needed', // I no longer need a loan
  'privacy',          // Privacy or data concerns
  'too_many_contacts',// Too many calls or messages
  'better_option',    // Found a better option elsewhere
  'poor_experience',  // Poor experience or offers
  'duplicate_account',// I have another account
  'other',
] as const;
export type DeletionReason = (typeof DELETION_REASONS)[number];

export const DETAILS_MAX = 500;
const DETAILS_MIN_OTHER = 5;

export type DeletionFeedback = { reasonCode: DeletionReason; details: string | null; source: 'app' | 'website' };
export type DeletionFeedbackResult =
  | { ok: true; value: DeletionFeedback | null } // null = app caller that gave no reason
  | { ok: false; message: string };

export function parseDeletionFeedback(body: unknown): DeletionFeedbackResult {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const source = b.source === 'website' ? 'website' : 'app';
  const rawReason = typeof b.reason === 'string' ? b.reason.trim() : '';

  if (!rawReason) {
    return source === 'website' ? { ok: false, message: 'Please tell us why you are deleting your account' } : { ok: true, value: null };
  }
  if (!(DELETION_REASONS as readonly string[]).includes(rawReason)) return { ok: false, message: 'Unknown reason' };

  const details = typeof b.details === 'string' ? b.details.replace(/\s+/g, ' ').trim() : '';
  if (details.length > DETAILS_MAX) return { ok: false, message: `Details must be ${DETAILS_MAX} characters or fewer` };
  if (rawReason === 'other' && details.length < DETAILS_MIN_OTHER) {
    return { ok: false, message: 'Please add a few words about your reason' };
  }
  return { ok: true, value: { reasonCode: rawReason as DeletionReason, details: details || null, source } };
}

/* ───────────── when an account may NOT be deleted (owner, 2026-12-10) ───────────── */

/**
 * A person cannot delete their own account once money is involved: a loan that is not closed, or a lender that has
 * approved (sanction, agreement signing, ready to pay out) or paid out. Earlier stages (filling details, offers, applied,
 * under review, rejected) can still be deleted.
 *   loan       a SwiftLoan Loan row that is active or defaulted
 *   disbursed  a lender (Aurix side or Yubi) reported the money paid out
 *   agreement  a lender approved it: sanctioned / agreement signing / signed / ready for disbursement
 */
export type DeletionBlockReason = 'loan' | 'disbursed' | 'agreement';

export interface DeletionFacts {
  loans: { status: string }[];
  lenderApplications: { status: string }[];
  yubiReferrals: { lastStatus: string | null }[];
}

export function deletionBlock(f: DeletionFacts): DeletionBlockReason | null {
  if (f.lenderApplications.some((l) => l.status === 'disbursed') || f.yubiReferrals.some((y) => yubiOutcome(y.lastStatus) === 'disbursed')) return 'disbursed';
  if (f.loans.some((l) => l.status !== 'closed')) return 'loan';
  if (f.lenderApplications.some((l) => l.status === 'approved') || f.yubiReferrals.some((y) => yubiOutcome(y.lastStatus) === 'approved')) return 'agreement';
  return null;
}

export const DELETION_BLOCK_MESSAGE: Record<DeletionBlockReason, string> = {
  disbursed: 'Your loan has been disbursed, so your account cannot be deleted. Please contact SwiftLoan support for help.',
  loan: 'You have a loan that is not closed yet, so your account cannot be deleted. Please contact SwiftLoan support for help.',
  agreement: 'Your loan is approved and at the agreement stage, so your account cannot be deleted now. Please contact SwiftLoan support for help.',
};

/** HTTP status for a refused deletion: 423 Locked (not 409, which the app reads as "already in use"). */
export const DELETION_BLOCKED_STATUS = 423;
