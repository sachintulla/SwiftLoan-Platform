// An email our team writes to one customer from the admin dashboard: the rules that do not need the database
// (tested in adminEmail.test.ts). The database side is adminEmailDb.ts.
//
// It goes only to an address the customer has VERIFIED (emailVerification.ts), because, unlike a support-ticket
// mail, it is not an answer to something the customer just sent from that address.

import { headerSafe } from './mail.js';
import { esc, mailBrand, mailLayout, p, textFooter, type MailBrand } from './mailLayout.js';

export const SUBJECT_MIN = 3;
export const SUBJECT_MAX = 150;
export const BODY_MAX = 5000;
/** One admin may send this many emails in 10 minutes. */
export const PER_ADMIN_10_MIN = 20;
/** One customer may get this many emails from the team in 24 hours. */
export const PER_CUSTOMER_DAY = 5;

export const KIND_ADMIN_EMAIL = 'admin_email';

export interface SendFacts {
  hasAccount: boolean;
  email: string | null;
  verified: boolean;
  mailConfigured: boolean;
  /** The customer asked not to be contacted (Customer.currentStage = 'lost'). */
  doNotContact: boolean;
}

/** May the team email this customer, and if not, why (one plain sentence for the screen). */
export function sendVerdict(f: SendFacts): { canSend: boolean; reason: string | null } {
  const no = (reason: string) => ({ canSend: false, reason });
  if (!f.hasAccount) return no('This customer has no account yet.');
  if (!f.email) return no('No email address on this account.');
  if (!f.verified) return no('The customer has not verified this email address.');
  if (!f.mailConfigured) return no('Email is not set up on the server.');
  if (f.doNotContact) return no('This customer asked not to be contacted.');
  return { canSend: true, reason: null };
}

/** Over a sending limit? Null when the email may go. */
export function limitMessage(counts: { byAdmin10Min: number; toCustomerDay: number }): string | null {
  if (counts.toCustomerDay >= PER_CUSTOMER_DAY) return `This customer has already been sent ${PER_CUSTOMER_DAY} emails in the last 24 hours. Please try again tomorrow.`;
  if (counts.byAdmin10Min >= PER_ADMIN_10_MIN) return 'You have sent many emails in a short time. Please wait a few minutes and try again.';
  return null;
}

/** The typed subject and body, tidied; an error message when either is not acceptable. */
export function cleanDraft(rawSubject: unknown, rawBody: unknown): { ok: true; subject: string; body: string } | { ok: false; message: string } {
  const subject = typeof rawSubject === 'string' ? headerSafe(rawSubject).replace(/\s+/g, ' ') : '';
  const body = typeof rawBody === 'string' ? rawBody.replace(/\r\n?/g, '\n').trim() : '';
  if (subject.length < SUBJECT_MIN || subject.length > SUBJECT_MAX) return { ok: false, message: `The subject must be ${SUBJECT_MIN} to ${SUBJECT_MAX} characters long.` };
  if (!body) return { ok: false, message: 'Please write a message.' };
  if (body.length > BODY_MAX) return { ok: false, message: `The message can be at most ${BODY_MAX} characters long.` };
  return { ok: true, subject, body };
}

export const ADMIN_EMAIL_NOTE = 'You are getting this email because you verified this address on SwiftLoan.';
/** Under an email sent to an address an admin TYPED (not a customer's verified one): nothing claims they signed up. */
export const TYPED_EMAIL_NOTE = 'You are getting this email from SwiftLoan Support. If it was not meant for you, please ignore it.';
/** At most this many emails to one typed address in a day. */
export const PER_ADDRESS_DAY = 5;
export const NAME_MAX = 80;

/** The name typed beside a typed address: tidied, or null when empty. A name that is too long or has a line break is refused. */
export function cleanTypedName(raw: unknown): { ok: true; name: string | null } | { ok: false; message: string } {
  const name = String(raw ?? '').trim();
  if (!name) return { ok: true, name: null };
  if (name.length > NAME_MAX || /[\r\n<>]/.test(name)) return { ok: false, message: `The name can be at most ${NAME_MAX} characters, on one line.` };
  return { ok: true, name };
}

export interface BuiltMail {
  subject: string;
  text: string;
  html: string;
}

/** The mail itself. `name` is a first name already tidied (greetingName), or null. Everything typed is escaped. */
export function buildAdminEmail(name: string | null, subject: string, body: string, brand: MailBrand = mailBrand(), note: string = ADMIN_EMAIL_NOTE): BuiltMail {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const text = [hello, '', body, '', 'Regards,', ...textFooter(brand), '', note].join('\n');
  const html = mailLayout(
    [
      p(esc(hello)),
      `<div style="margin:0 0 14px">${esc(body).replace(/\n/g, '<br>')}</div>`,
      p('Regards,<br>SwiftLoan Support'),
    ].join('\n'),
    note,
    brand,
  );
  return { subject, text, html };
}
