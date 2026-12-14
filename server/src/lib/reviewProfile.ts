/**
 * Review profile for a test number (Admin → Test numbers).
 *
 * A store reviewer cannot receive an OTP and should not type a real PAN, so a super admin saves a PAN and the
 * personal details against a listed test number. At sign-in those details become the account's "details on file"
 * (the same record a lookup by mobile number fills), so tapping Apply skips the PAN step and opens Basic details
 * with everything filled in and the PAN masked.
 *
 * This file is pure (no database): building and checking a profile. The PAN is only ever held inside the
 * encrypted profile; the list shows a masked form.
 */
import type { DigitapDetails } from './digitap.js';

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GENDERS = ['male', 'female', 'other'] as const;
const EMPLOYMENTS = ['salaried', 'self_employed', 'business_owner', 'student', 'retired'] as const;

/** What an admin types. Everything is text as it comes from the form. */
export interface TypedProfile {
  pan?: string; firstName?: string; lastName?: string; dob?: string; gender?: string;
  addressLine1?: string; addressLine2?: string; city?: string; state?: string; pincode?: string;
  employment?: string; monthlyIncome?: number | string | null;
}

export type ProfileResult = { ok: true; details: DigitapDetails } | { ok: false; errors: string[] };

const clean = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return s || undefined;
};

/** A real calendar day in the past, for someone aged 18 to 100. */
export function validDob(dob: string, now = new Date()): boolean {
  if (!DATE_RE.test(dob)) return false;
  const d = new Date(`${dob}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dob) return false;
  const age = (now.getTime() - d.getTime()) / (365.25 * 864e5);
  return age >= 18 && age <= 100;
}

/** The profile's PAN as the list shows it. */
export const maskProfilePan = (pan: string) => `XXXXXX${pan.slice(6)}`;
/** A copied-from number as the list shows it. */
export const maskPhone = (phone: string) => `XXXXXX${phone.slice(-4)}`;

/**
 * Check a profile and return it in the stored shape. Required: PAN, first name, date of birth.
 * Never kept: email, alternate number, credit score (a reviewer's account must not be able to contact, or carry
 * the score of, the person whose details these are).
 */
export function buildProfile(input: TypedProfile, now = new Date()): ProfileResult {
  const errors: string[] = [];
  const pan = (clean(input.pan) ?? '').toUpperCase().replace(/\s/g, '');
  if (!PAN_RE.test(pan)) errors.push('Enter a valid PAN (5 letters, 4 digits, 1 letter).');
  const firstName = clean(input.firstName);
  const lastName = clean(input.lastName);
  if (!firstName) errors.push('Enter the first name.');
  const dob = clean(input.dob);
  if (!dob || !validDob(dob, now)) errors.push('Enter the date of birth as YYYY-MM-DD (age 18 or more).');
  const gender = clean(input.gender)?.toLowerCase();
  if (gender && !(GENDERS as readonly string[]).includes(gender)) errors.push('Gender must be male, female or other.');
  const pincode = clean(input.pincode);
  if (pincode && !/^[1-9]\d{5}$/.test(pincode)) errors.push('PIN code must be 6 digits.');
  const employment = clean(input.employment)?.toLowerCase();
  if (employment && !(EMPLOYMENTS as readonly string[]).includes(employment)) errors.push('Pick an employment type from the list.');
  let incomeMax: number | undefined;
  if (input.monthlyIncome !== undefined && input.monthlyIncome !== null && String(input.monthlyIncome).trim() !== '') {
    const n = Number(String(input.monthlyIncome).replace(/[,\s₹]/g, ''));
    if (!Number.isInteger(n) || n < 1000 || n > 10_000_000) errors.push('Monthly income must be a whole number of rupees.');
    else incomeMax = n;
  }
  if (errors.length) return { ok: false, errors };

  const details: DigitapDetails = {
    pan, firstName, lastName,
    fullName: [firstName, lastName].filter(Boolean).join(' '),
    dob,
    gender: gender as DigitapDetails['gender'],
    addressLine1: clean(input.addressLine1), addressLine2: clean(input.addressLine2),
    city: clean(input.city), state: clean(input.state), pincode,
    employment: employment as DigitapDetails['employment'],
    incomeMax,
  };
  for (const k of Object.keys(details) as (keyof DigitapDetails)[]) if (details[k] === undefined) delete details[k];
  return { ok: true, details };
}

/** What we hold about an existing customer, for "copy from a customer's number". Account values win over looked-up ones. */
export interface AccountSource {
  pan: string;
  user: {
    firstName?: string | null; lastName?: string | null; fullName?: string | null; dob?: Date | null; gender?: string | null;
    addressLine1?: string | null; addressLine2?: string | null; city?: string | null; state?: string | null; pincode?: string | null;
    employment?: string | null; monthlyIncome?: number | null;
  };
  lookedUp?: DigitapDetails | null;
}

/** A profile copied from an existing customer's account. The same checks as a typed one apply. */
export function profileFromAccount(src: AccountSource, now = new Date()): ProfileResult {
  const u = src.user;
  const d = src.lookedUp ?? {};
  const hasOwnAddress = !!(u.addressLine1 || u.city || u.pincode);
  const hasOwnName = !!(u.firstName || u.lastName);
  const split = (full?: string | null) => {
    const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
    return parts.length ? { first: parts.slice(0, -1).join(' ') || parts[0], last: parts.length > 1 ? parts[parts.length - 1] : undefined } : null;
  };
  const fromFull = split(u.fullName);
  return buildProfile({
    pan: src.pan,
    firstName: hasOwnName ? u.firstName ?? undefined : d.firstName ?? fromFull?.first,
    lastName: hasOwnName ? u.lastName ?? undefined : d.lastName ?? fromFull?.last,
    dob: u.dob ? u.dob.toISOString().slice(0, 10) : d.dob,
    gender: u.gender ?? d.gender,
    // The address is copied as one block: never one source's street with the other's city.
    addressLine1: hasOwnAddress ? u.addressLine1 ?? undefined : d.addressLine1,
    addressLine2: hasOwnAddress ? u.addressLine2 ?? undefined : d.addressLine2,
    city: hasOwnAddress ? u.city ?? undefined : d.city,
    state: hasOwnAddress ? u.state ?? undefined : d.state,
    pincode: hasOwnAddress ? u.pincode ?? undefined : d.pincode,
    employment: u.employment ?? d.employment,
    monthlyIncome: u.monthlyIncome ?? d.incomeMax ?? null,
  }, now);
}

/** Which parts of a profile are filled, for the admin list (never the values). */
export function profileFilled(d: DigitapDetails): string[] {
  const out: string[] = [];
  if (d.pan) out.push('PAN');
  if (d.firstName) out.push('name');
  if (d.dob) out.push('date of birth');
  if (d.gender) out.push('gender');
  if (d.addressLine1 || d.city || d.pincode) out.push('address');
  if (d.employment) out.push('employment');
  if (d.incomeMax != null) out.push('income');
  return out;
}
