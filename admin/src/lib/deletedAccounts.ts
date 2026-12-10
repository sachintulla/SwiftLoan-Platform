// Words for the Deleted accounts pages (super admins only). Pure, tested in deletedAccounts.test.ts.
// The server keeps the sealed copies (server/src/lib/deletedAccounts*.ts); this file only labels what it returns.
import { dateStr, dateTimeStr, inr } from './format';

export const SOURCE_LABEL: Record<string, string> = {
  app: 'Customer, in the app',
  website: 'Customer, on the website',
  admin: 'An admin',
};

export const SOURCE_FILTERS = [
  { key: '', label: 'All' },
  { key: 'app', label: 'App' },
  { key: 'website', label: 'Website' },
  { key: 'admin', label: 'Admin' },
] as const;

// Same codes as server/src/lib/accountDeletion.ts DELETION_REASONS.
export const REASON_LABEL: Record<string, string> = {
  no_longer_needed: 'No longer needs a loan',
  privacy: 'Privacy or data concerns',
  too_many_contacts: 'Too many calls or messages',
  better_option: 'Found a better option',
  poor_experience: 'Poor experience or offers',
  duplicate_account: 'Has another account',
  other: 'Other',
};

export function reasonText(code: string | null | undefined, details?: string | null): string {
  if (!code) return details?.trim() || 'No reason given';
  const label = REASON_LABEL[code] ?? code;
  return details?.trim() ? `${label}: ${details.trim()}` : label;
}

// Same order and words as the server's SNAPSHOT_SECTIONS.
export const SECTION_LABEL: Record<string, string> = {
  applications: 'Applications',
  loans: 'Loans',
  partnerReferrals: 'Yubi referrals',
  revasureLeads: 'Revasure leads',
  kyc: 'KYC checks',
  consents: 'Consents',
  tickets: 'Support tickets',
  calls: 'Calls',
  conversations: 'Conversation summaries',
  messages: 'WhatsApp / SMS / email',
  outboundRequests: 'Queued messages and calls',
  leads: 'Website leads',
  customers: 'CRM customer',
  journeyEvents: 'Journey events',
  journeyReminders: 'Install reminders',
  appDropoffs: 'Drop-off runs',
  lenderNudges: '"You applied" runs',
  activityEvents: 'App / website activity',
  trackingSessions: 'Tracking sessions',
  onboardingSteps: 'Onboarding steps',
};
export const SECTION_ORDER = Object.keys(SECTION_LABEL);

/** "Calls (5) · Applications (2)", the biggest parts first, at most `max` parts. */
export function countsText(counts: Record<string, number> | null | undefined, max = 3): string {
  const parts = Object.entries(counts ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([k, n]) => `${SECTION_LABEL[k] ?? k} (${n})`);
  return parts.length ? parts.join(' · ') : 'No records';
}

export function sizeText(bytes: number | null | undefined): string {
  const b = Math.max(0, bytes ?? 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

/** Profile fields worth showing first, in this order; any other field follows. */
export const PROFILE_FIRST = [
  'fullName', 'firstName', 'lastName', 'phone', 'email', 'pan', 'dob', 'gender', 'employment', 'monthlyIncome', 'company',
  'addressLine1', 'addressLine2', 'landmark', 'city', 'district', 'state', 'pincode', 'alternateMobile', 'creditScore',
  'createdAt',
];

/** Turn a camelCase field name into words: "monthlyIncome" → "Monthly income". */
const FIELD_WORDS: Record<string, string> = {
  pan: 'PAN', dob: 'Date of birth', pincode: 'PIN code', panOnFile: 'PAN on file', aadhaarLast4: 'Aadhaar (last 4)',
  creditScore: 'Credit score (Digitap)', voiceLang: 'Voice language', lang: 'App language', id: 'Old account id',
};
export function fieldLabel(key: string): string {
  if (FIELD_WORDS[key]) return FIELD_WORDS[key];
  const words = key.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** A plain value for a field cell; objects are shown as JSON elsewhere. */
export function valueText(v: unknown, key = ''): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return key === 'dob' ? dateStr(v.slice(0, 10)) : dateTimeStr(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number' && /(income|amount|obligations|principal|outstanding)/i.test(key)) return inr(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** The profile's fields in display order, skipping empty ones and nested objects. */
export function profileRows(profile: Record<string, unknown> | null | undefined): [string, unknown][] {
  if (!profile) return [];
  const keys = Object.keys(profile).filter((k) => profile[k] != null && profile[k] !== '' && typeof profile[k] !== 'object');
  const first = PROFILE_FIRST.filter((k) => keys.includes(k));
  const rest = keys.filter((k) => !PROFILE_FIRST.includes(k)).sort();
  return [...first, ...rest].map((k) => [k, profile[k]]);
}

/** Why a lookup found no offers, in words (same words as the server's noOffersReasonText). */
export function noOffersReasonText(code: string | null | undefined): string | null {
  const c = String(code ?? '').trim().toLowerCase();
  if (!c) return null;
  if (c === 'duplicate') return 'Already registered with the lender';
  if (c === 'not_eligible') return 'Not eligible per lender rules';
  if (c === 'technical') return 'Technical error at the lender';
  return String(code).replace(/_/g, ' ');
}

export interface AppRow {
  id: string; ref: string; amount: number | null; status: string; reason: string | null; offers: number;
  lenders: { name: string; status: string; note: string | null }[]; createdAt: string | null; updatedAt: string | null;
}

/** The applications in a saved copy, newest first, with each lender the person applied to. */
export function applicationRows(snapshot: Record<string, unknown> | null | undefined): AppRow[] {
  const apps = Array.isArray(snapshot?.applications) ? (snapshot!.applications as Record<string, any>[]) : [];
  return apps
    .map((a) => {
      const offers: Record<string, any>[] = Array.isArray(a.offers) ? a.offers : [];
      const lenderApps: Record<string, any>[] = Array.isArray(a.lenderApplications) ? a.lenderApplications : [];
      return {
        id: String(a.id ?? a.ref ?? ''),
        ref: String(a.ref ?? '—'),
        amount: typeof a.amount === 'number' ? a.amount : null,
        status: String(a.status ?? ''),
        reason: noOffersReasonText(a.prequalifyReason) ?? (a.failureReason ? String(a.failureReason) : null),
        offers: offers.length,
        lenders: lenderApps.map((l) => ({
          name: String(l.lenderName ?? offers.find((o) => o.id === l.offerId)?.lenderName ?? 'Lender'),
          status: String(l.status ?? ''),
          note: (l.failureReason ?? l.lenderNote ?? null) as string | null,
        })),
        createdAt: (a.createdAt as string) ?? null,
        updatedAt: (a.updatedAt as string) ?? null,
      };
    })
    .sort((x, y) => String(y.updatedAt ?? '').localeCompare(String(x.updatedAt ?? '')));
}

/* ───────────── journey stepper, status colours, initials (redesign, 2026-12-10) ───────────── */

export const JOURNEY_STEPS = ['Mobile verified', 'PAN verified', 'Basic details', 'Offers', 'Applied'] as const;

/**
 * Where the person stood on the 5 steps, from the saved left-off key.
 * `done` = steps finished; `at` = the step they were on when they stopped (null = all done);
 * `problem` = they stopped because something went wrong there (no offers, a failed check).
 */
export function journeyStage(leftOffKey: string | null | undefined): { done: number; at: number | null; problem: boolean } {
  switch (leftOffKey) {
    case 'otp_verified': return { done: 1, at: 1, problem: false };
    case 'pan_verified': return { done: 2, at: 2, problem: false };
    case 'application_filled': return { done: 3, at: 3, problem: false };
    case 'failed': return { done: 3, at: 3, problem: true };
    case 'rejected': return { done: 3, at: 3, problem: true };
    case 'offers_not_applied': return { done: 4, at: 4, problem: false };
    case 'applied':
    case 'finished': return { done: 5, at: null, problem: false };
    default: return { done: 0, at: 0, problem: false };
  }
}

export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'grey' | 'teal';

// Same tones as the server's CUSTOMER_STATUSES (and the admin's global status colours).
const CUSTOMER_TONE: Record<string, Tone> = {
  pan_verified: 'amber', filling_details: 'amber', checking_offers: 'amber',
  no_offers: 'red', rejected: 'red', offers_failed: 'red', lender_rejected: 'red', lender_failed: 'red', lost: 'red',
  offers_ready: 'blue', under_review: 'blue', applied: 'teal', approved: 'green', disbursed: 'green',
};
export function customerTone(key: string | null | undefined): Tone {
  return (key && CUSTOMER_TONE[key]) || 'grey';
}

const APP_TONE: Record<string, Tone> = {
  draft: 'grey', pan_pending: 'amber', prequalifying: 'amber', offers_ready: 'blue', handoff: 'teal', under_review: 'blue',
  approved: 'green', disbursed: 'green', closed: 'green', rejected: 'red', failed: 'red',
};
export function applicationTone(status: string | null | undefined): Tone {
  return (status && APP_TONE[status]) || 'grey';
}

/** "SP" for "Sample Person"; "#" when there is no name. */
export function initialsOf(name: string | null | undefined): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '#';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** "+91 90000 00101" for a 10-digit number; anything else as it is. */
export function phoneText(phone: string | null | undefined): string {
  const d = String(phone ?? '').replace(/\D/g, '');
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : (phone || '—');
}

/** Profile fields grouped the way people read them. Fields not listed go to "Other". */
export const PROFILE_GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Personal', keys: ['fullName', 'firstName', 'lastName', 'dob', 'gender', 'maritalStatus', 'qualification', 'lang', 'voiceLang'] },
  { title: 'Contact', keys: ['phone', 'email', 'alternateMobile', 'alternateEmail', 'phoneVerified', 'emailVerified'] },
  { title: 'Identity and credit', keys: ['pan', 'panOnFile', 'aadhaarLast4', 'creditScore'] },
  { title: 'Work and income', keys: ['employment', 'professionalType', 'company', 'companyEmail', 'businessEmail', 'monthlyIncome', 'salaryMode', 'monthlyObligations', 'loanPurpose', 'draftLoanAmount'] },
  { title: 'Address', keys: ['addressLine1', 'addressLine2', 'landmark', 'city', 'district', 'state', 'pincode', 'residenceType'] },
];
const HIDDEN_PROFILE = new Set(['id', 'createdAt', 'updatedAt', 'avatarUrl']);

export function profileGroups(profile: Record<string, unknown> | null | undefined): { title: string; rows: [string, unknown][] }[] {
  if (!profile) return [];
  const has = (k: string) => profile[k] != null && profile[k] !== '' && typeof profile[k] !== 'object';
  const used = new Set<string>();
  const out = PROFILE_GROUPS.map((g) => {
    const rows = g.keys.filter(has).map((k) => { used.add(k); return [k, profile[k]] as [string, unknown]; });
    return { title: g.title, rows };
  });
  const rest = Object.keys(profile).filter((k) => has(k) && !used.has(k) && !HIDDEN_PROFILE.has(k)).sort();
  out.push({ title: 'Other', rows: rest.map((k) => [k, profile[k]] as [string, unknown]) });
  return out.filter((g) => g.rows.length > 0);
}
