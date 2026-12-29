/**
 * Deleted-account backup: the pure rules (tested in deletedAccounts.test.ts).
 *
 * Owner, 2026-12-10: before an account is deleted (app/website DELETE /users/me, or admin erasure) a full copy is
 * saved, encrypted, in `DeletedAccount`; kept permanently for now; super admins only. DB side: deletedAccountsDb.ts.
 *
 * Here: what never goes into the copy (secrets), the PAN mask (the only thing hidden), where the person left off in words,
 * the per-record counts shown in the list, and how a search box value is read.
 */

export const SNAPSHOT_VERSION = 1;

/** Keys dropped from the copy everywhere: login secrets and already-encrypted blobs (the PAN is stored decrypted as `pan`). */
const SECRET_KEYS = new Set([
  'passwordHash', 'aurixToken', 'aurixTokenExpiresAt', 'tokenHash', 'codeHash', 'refreshToken', 'accessToken',
  'panEnc', 'panNumber', 'dataEnc',
]);

/** Remove secrets from any value, at any depth. Dates become ISO strings (the copy is JSON). */
export function stripSecrets(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out;
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

/** Bare 10-digit Indian number, or null. */
export function tenDigits(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/\D/g, '');
  const m = /^(?:91|0)?([6-9]\d{9})$/.exec(d);
  return m ? m[1] : null;
}

export function maskPan(pan: string): string {
  const p = pan.trim().toUpperCase();
  return p.length >= 4 ? `${'X'.repeat(Math.max(0, p.length - 4))}${p.slice(-4)}` : 'XXXX';
}

const PAN_KEY = /^(pan|pan_?number|pan_?no|pan_?card)$/i;
const PAN_TEXT = /\b[A-Z]{5}\d{4}[A-Z]\b/g;

/**
 * The copy as the admin sees it (owner, 2026-12-10): EVERYTHING is shown except the PAN, which is always masked
 * (last 4 kept). Masks every PAN-named field at any depth (also inside lender bodies), and any PAN-shaped text in
 * other string values, e.g. a lender's raw answer or a call transcript.
 */
export function maskSnapshot(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => maskSnapshot(v, key));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskSnapshot(v, k);
    return out;
  }
  if (typeof value !== 'string' || !value) return value;
  if (key && PAN_KEY.test(key)) return maskPan(value);
  return value.replace(PAN_TEXT, (m) => maskPan(m));
}

/** Where someone left off, in words (keys are lib/dropoffSteps.ts DropoffStatus, plus `never_signed_in`). */
export const LEFT_OFF_LABEL: Record<string, string> = {
  never_signed_in: 'Never signed in (CRM record only)',
  not_started: 'Signed in, never verified the mobile number',
  otp_verified: 'Verified mobile number, stopped before PAN',
  pan_verified: 'PAN done, stopped at Basic details',
  application_filled: 'Filled details, stopped while finding offers',
  rejected: 'Checked eligibility, got no offers',
  offers_not_applied: 'Had offers, did not apply',
  failed: 'Offer check failed (technical)',
  applied: 'Applied with a lender',
  finished: 'Past offers, with the lender',
};

/** Why a lookup found no offers, in words (LoanApplication.prequalifyReason). */
export function noOffersReasonText(code: string | null | undefined): string | null {
  const c = String(code ?? '').trim().toLowerCase();
  if (!c) return null;
  if (c === 'duplicate') return 'Already registered with the lender';
  if (c === 'not_eligible') return 'Not eligible per lender rules';
  if (c === 'technical') return 'Technical error at the lender';
  return code!.replace(/_/g, ' ');
}

/** "Verified mobile number, stopped before PAN" for a drop-off status; null status = "never signed in" or "not started". */
export function leftOffOf(status: string | null, hasAccount: boolean): { key: string; label: string } {
  const key = status ?? (hasAccount ? 'not_started' : 'never_signed_in');
  return { key, label: LEFT_OFF_LABEL[key] ?? key.replace(/_/g, ' ') };
}

/** Each part of the copy and its label, in the order the detail page shows them. */
export const SNAPSHOT_SECTIONS: { key: string; label: string }[] = [
  { key: 'applications', label: 'Applications' },
  { key: 'loans', label: 'Loans' },
  { key: 'partnerReferrals', label: 'Yubi referrals' },
  { key: 'revasureLeads', label: 'Revasure leads' },
  { key: 'cardApplications', label: 'Credit card offer' },
  { key: 'cardReferrals', label: 'Card referrals' },
  { key: 'cardPayouts', label: 'Card reward payouts' },
  { key: 'kyc', label: 'KYC checks' },
  { key: 'consents', label: 'Consents' },
  { key: 'tickets', label: 'Support tickets' },
  { key: 'calls', label: 'Calls' },
  { key: 'conversations', label: 'Conversation summaries' },
  { key: 'messages', label: 'WhatsApp / SMS / email' },
  { key: 'outboundRequests', label: 'Queued messages and calls' },
  { key: 'leads', label: 'Website leads' },
  { key: 'customers', label: 'CRM customer' },
  { key: 'journeyEvents', label: 'Journey events' },
  { key: 'journeyReminders', label: 'Install reminders' },
  { key: 'appDropoffs', label: 'Drop-off runs' },
  { key: 'lenderNudges', label: '"You applied" runs' },
  { key: 'activityEvents', label: 'App / website activity' },
  { key: 'trackingSessions', label: 'Tracking sessions' },
  { key: 'onboardingSteps', label: 'Onboarding steps' },
];

/** How many rows each list in the copy holds (0s left out), for the list page. */
export function countsOf(snapshot: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { key } of SNAPSHOT_SECTIONS) {
    const v = snapshot[key];
    if (Array.isArray(v) && v.length > 0) out[key] = v.length;
  }
  return out;
}

/** The best name for the list: the account's, else a CRM/lead name. */
export function displayNameOf(...candidates: (string | null | undefined)[]): string | null {
  for (const c of candidates) {
    const s = String(c ?? '').replace(/\s+/g, ' ').trim();
    if (s) return s.slice(0, 120);
  }
  return null;
}

/** What the search box holds: a full phone, 4 digits (last-4 match), or text (name match). */
export type DeletedSearch = { kind: 'phone'; phone: string } | { kind: 'last4'; last4: string } | { kind: 'name'; text: string } | null;

export function readSearch(raw: unknown): DeletedSearch {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const phone = tenDigits(s);
  if (phone) return { kind: 'phone', phone };
  const digits = s.replace(/[\s-]/g, '');
  if (/^\d{4}$/.test(digits)) return { kind: 'last4', last4: digits };
  return { kind: 'name', text: s.slice(0, 80) };
}

export const DELETION_SOURCES = ['app', 'website', 'admin'] as const;
export type DeletionSource = (typeof DELETION_SOURCES)[number];
