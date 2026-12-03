// The support phone number customers see: website, app and emails all read it from here, and here
// reads it from ONE place, the SUPPORT_PHONE env variable. No number is written in any source file:
// with the variable unset, every screen simply leaves the phone line out.

import { mailEnv } from './mail.js';

export interface SupportPhone {
  /** As shown to a person: "+91 80654 81266". */
  display: string;
  /** For a tap-to-call link: "+918065481266". */
  tel: string;
}

/** Tidy a typed number. Pure. Null when it is not a usable phone number. */
export function parseSupportPhone(raw: string | undefined | null): SupportPhone | null {
  const s = String(raw ?? '').trim();
  if (!s || /[^0-9+()\s-]/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 13) return null;
  // An Indian number written with its country code reads best as "+91 80654 81266".
  if (digits.length === 12 && digits.startsWith('91')) {
    return { display: `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`, tel: `+${digits}` };
  }
  const plus = s.startsWith('+');
  return { display: s.replace(/\s+/g, ' '), tel: `${plus ? '+' : ''}${digits}` };
}

/** The configured support number, or null when SUPPORT_PHONE is unset or not a phone number. */
export function supportPhone(env: Record<string, string | undefined> = process.env): SupportPhone | null {
  return parseSupportPhone(mailEnv('SUPPORT_PHONE', env));
}
