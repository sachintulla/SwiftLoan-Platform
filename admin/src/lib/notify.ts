// The Send Notification page and the "Email" send on a customer's Alerts tab, as plain data: the tabs, the limits,
// what the request carries and the words on screen. Pure, so it is tested without a browser (notify.test.ts).
// The server decides who may be emailed (GET /api/admin/email/customers/:id); this file only words its answer.

/* ───────────────────────────── tabs ───────────────────────────── */

export type NotifyTab = 'auto' | 'whatsapp' | 'sms' | 'email';
/** The three kinds POST /api/notify sends. */
export type MessageChannel = Exclude<NotifyTab, 'email'>;

export const NOTIFY_TABS: { key: NotifyTab; label: string; hint: string }[] = [
  { key: 'auto', label: 'WhatsApp or SMS', hint: 'Tries WhatsApp first. If WhatsApp cannot be sent, the same message goes by SMS.' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Sent on WhatsApp only.' },
  { key: 'sms', label: 'SMS', hint: 'Sent by SMS only. An SMS in India is delivered only when its text matches a registered template.' },
  { key: 'email', label: 'Email', hint: 'Sent from SwiftLoan Support, to the email a customer has verified or to an address you type.' },
];

export const DEFAULT_NOTIFY_TAB: NotifyTab = 'auto';
const TAB_KEYS = NOTIFY_TABS.map((t) => t.key) as string[];

export const isNotifyTab = (v: unknown): v is NotifyTab => typeof v === 'string' && TAB_KEYS.includes(v);
export const isMessageTab = (tab: NotifyTab): tab is MessageChannel => tab !== 'email';
export const notifyTabLabel = (tab: NotifyTab): string => NOTIFY_TABS.find((t) => t.key === tab)?.label ?? tab;

/** The tab named in the address (?tab=email). Anything else opens the first tab. */
export function parseNotifyTab(input: string | URLSearchParams | null | undefined): NotifyTab {
  const sp = typeof input === 'string' ? new URLSearchParams(input.startsWith('?') ? input.slice(1) : input) : input ?? new URLSearchParams();
  const tab = (sp.get('tab') ?? '').trim().toLowerCase();
  return isNotifyTab(tab) ? tab : DEFAULT_NOTIFY_TAB;
}

/** The address for a tab, keeping whatever else is in it. The first tab needs no parameter. */
export function notifyTabSearch(current: string, tab: NotifyTab): string {
  const sp = new URLSearchParams(current.startsWith('?') ? current.slice(1) : current);
  if (tab === DEFAULT_NOTIFY_TAB) sp.delete('tab'); else sp.set('tab', tab);
  const q = sp.toString();
  return q ? `?${q}` : '';
}

/* ───────────────────────────── who may send ───────────────────────────── */

export const ONLY_ADMINS = 'Only admins can send.';
export const canSendRole = (role: string | null | undefined): boolean => role === 'admin' || role === 'super_admin';

/* ───────────────────────────── WhatsApp / SMS ───────────────────────────── */

export const MESSAGE_MAX = 4096;

export interface MessageDraft {
  /** The picked customer, when there is one. */
  customerId: string | null;
  /** A typed mobile number, used only when nobody is picked. */
  phone: string;
  text: string;
  templateName: string;
}

/** Digits only, at most ten: what the phone box keeps while someone types. */
export const phoneDigits = (v: string): string => v.replace(/\D/g, '').slice(0, 10);

/** Why a WhatsApp / SMS cannot be sent yet, as one sentence; null when it can. */
export function messageProblem(d: MessageDraft): string | null {
  if (!d.customerId) {
    const phone = d.phone.trim();
    if (!phone) return 'Pick a customer or type a mobile number.';
    if (!/^\d{10}$/.test(phone)) return 'The mobile number needs 10 digits.';
  }
  if (!d.text.trim() && !d.templateName.trim()) return 'Write a message or give a template name.';
  if (d.text.length > MESSAGE_MAX) return `The message can be at most ${MESSAGE_MAX} characters.`;
  return null;
}

/** The body POST /api/notify takes: the same fields this page has always sent. */
export function notifyRequestBody(channel: MessageChannel, d: MessageDraft): Record<string, unknown> {
  const body: Record<string, unknown> = { channel };
  if (d.customerId) body.customerId = d.customerId; else body.phone = d.phone.trim();
  if (d.text.trim()) body.text = d.text.trim();
  if (d.templateName.trim()) body.templateName = d.templateName.trim();
  body.kind = 'admin';
  return body;
}

const CHANNEL_WORD: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS' };

/** "Sent by WhatsApp. Reference WCA123. See how it went in Alerts." */
export function messageSentText(channel: string, messageId: string | null | undefined): string {
  const word = CHANNEL_WORD[channel] ?? channel;
  return `Sent by ${word}.${messageId ? ` Reference ${messageId}.` : ''} See how it went in Alerts.`;
}

export interface MessagePreview {
  /** What the customer's phone would show, when it is known. */
  text: string | null;
  /** The template that will be used, when one is named. */
  template: string | null;
  /** A line under the preview that says what is not shown. */
  note: string | null;
}

/** What to show in the preview for a WhatsApp / SMS draft. */
export function messagePreview(channel: MessageChannel, d: Pick<MessageDraft, 'text' | 'templateName'>): MessagePreview {
  const text = d.text.trim() || null;
  const template = d.templateName.trim() || null;
  let note: string | null = null;
  if (!text && template) {
    note = channel === 'sms'
      ? 'The wording is the registered SMS template with this ID.'
      : 'The wording is held by WhatsApp under this template name.';
  } else if (!text) {
    note = 'Your message will show here as you type.';
  }
  return { text, template, note };
}

/* ───────────────────────────── email ───────────────────────────── */

export const SUBJECT_MIN = 3;
export const SUBJECT_MAX = 150;
export const BODY_MIN = 1;
export const BODY_MAX = 5000;

/** What GET /api/admin/email/customers/:customerId answers. */
export interface EmailInfo {
  customerId: string;
  userId: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  verified: boolean;
  canSend: boolean;
  reason: string | null;
}

export interface EmailDraft { subject: string; body: string }
export const EMPTY_EMAIL: EmailDraft = { subject: '', body: '' };

export interface EmailCheck { ok: boolean; subject: string | null; body: string | null }

/** Whether the subject and message fit the limits. Each problem is one plain sentence; an untouched box has none. */
export function checkEmailDraft(d: EmailDraft): EmailCheck {
  const subject = d.subject.trim();
  const body = d.body.trim();
  let subjectProblem: string | null = null;
  let bodyProblem: string | null = null;
  if (subject.length > 0 && subject.length < SUBJECT_MIN) subjectProblem = `The subject needs at least ${SUBJECT_MIN} characters.`;
  else if (subject.length > SUBJECT_MAX) subjectProblem = `The subject can be at most ${SUBJECT_MAX} characters.`;
  if (body.length > BODY_MAX) bodyProblem = `The message can be at most ${BODY_MAX} characters.`;
  const ok = subject.length >= SUBJECT_MIN && subject.length <= SUBJECT_MAX && body.length >= BODY_MIN && body.length <= BODY_MAX;
  return { ok, subject: subjectProblem, body: bodyProblem };
}

/** The body the send endpoint takes. */
export const emailRequestBody = (d: EmailDraft): { subject: string; body: string } => ({ subject: d.subject.trim(), body: d.body.trim() });

/** "12/150" */
export const counter = (length: number, max: number): string => `${length}/${max}`;

/** The first name for the greeting: "sachin kumar" → "Sachin". Null when we have no usable name. */
export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  // A name that is really a phone number or a placeholder is not a name.
  if (!first || !/\p{L}/u.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** "Hi Sachin," — or "Hi," when we do not know the name. */
export function greeting(name: string | null | undefined): string {
  const first = firstName(name);
  return first ? `Hi ${first},` : 'Hi,';
}

export const EMAIL_SIGN_OFF = ['Regards,', 'SwiftLoan Support'] as const;

export interface EmailPreview {
  subject: string;
  greeting: string;
  /** The message split into paragraphs; each paragraph keeps its own line breaks. */
  paragraphs: string[];
  signOff: readonly string[];
  empty: boolean;
}

/** The email as the customer will read it. */
export function emailPreview(name: string | null | undefined, d: EmailDraft): EmailPreview {
  const body = d.body.replace(/\r\n?/g, '\n').trim();
  const paragraphs = body ? body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : [];
  return {
    subject: d.subject.trim() || 'No subject yet',
    greeting: greeting(name),
    paragraphs,
    signOff: EMAIL_SIGN_OFF,
    empty: paragraphs.length === 0,
  };
}

export const UNVERIFIED_HELP = 'Customers verify their email in their Profile on the website or the app. It is optional for them.';
export const PICK_CUSTOMER_FOR_EMAIL = 'Pick a customer above to send an email. An email cannot be sent to a mobile number alone.';
const CHECK_FAILED = 'Could not check this customer’s email. Try again.';

/** The customer has an address on file that they have not confirmed: the one case that gets the extra help line. */
export const isUnverifiedCase = (info: EmailInfo | null | undefined): boolean => !!info && !info.canSend && !!info.email && !info.verified;

export interface EmailGate {
  /** Send is off. */
  blocked: boolean;
  /** Why, in one sentence. Null while it is allowed, or while the answer is still loading. */
  reason: string | null;
  /** Also show UNVERIFIED_HELP. */
  unverified: boolean;
  loading: boolean;
}

/** Whether an email may go to this customer, from the server's answer. */
export function emailGate(c: { hasCustomer: boolean; info: EmailInfo | null | undefined; failed: boolean }): EmailGate {
  if (!c.hasCustomer) return { blocked: true, reason: PICK_CUSTOMER_FOR_EMAIL, unverified: false, loading: false };
  if (!c.info) {
    return c.failed
      ? { blocked: true, reason: CHECK_FAILED, unverified: false, loading: false }
      : { blocked: true, reason: null, unverified: false, loading: true };
  }
  if (c.info.canSend) return { blocked: false, reason: null, unverified: false, loading: false };
  return { blocked: true, reason: c.info.reason || 'An email cannot be sent to this customer.', unverified: isUnverifiedCase(c.info), loading: false };
}

/** The Email button beside Push / SMS / WhatsApp / Call: off with a short note under it, like the other four. */
export function emailButtonState(c: { role: string | null | undefined; info: EmailInfo | null | undefined; failed: boolean }): { disabled: boolean; note: string } {
  if (c.role === undefined) return { disabled: true, note: 'Checking' };
  if (!canSendRole(c.role)) return { disabled: true, note: 'Needs an admin or super admin' };
  const gate = emailGate({ hasCustomer: true, info: c.info, failed: c.failed });
  if (gate.loading) return { disabled: true, note: 'Checking' };
  if (gate.blocked) return { disabled: true, note: (gate.reason ?? '').replace(/\.$/, '') };
  return { disabled: false, note: '' };
}

/** "Verified" (green) / "Not verified" (amber) / "No email" (grey), for the badge beside the address. */
export function emailBadge(info: EmailInfo | null | undefined): { label: string; tone: 'green' | 'amber' | 'grey' } | null {
  if (!info) return null;
  if (!info.email) return { label: 'No email', tone: 'grey' };
  return info.verified ? { label: 'Verified', tone: 'green' } : { label: 'Not verified', tone: 'amber' };
}

export const emailConfirmText = (address: string): string => `Send this email to ${address}?`;
export const emailSentText = (address: string): string => `Email sent to ${address}.`;

/** One sentence for a refused or failed email send (400 not allowed, 429 too many, 502 mail server). */
export function emailFailureText(status: number | undefined, message: string | undefined): string {
  const said = (message ?? '').trim();
  const usable = said && !/^HTTP \d+$/.test(said) ? (/[.!?]$/.test(said) ? said : `${said}.`) : '';
  if (status === 429) return `Email not sent. ${usable || 'Too many emails were sent just now. Try again later.'}`;
  if (status === 502) return `Email not sent. ${usable || 'The mail server did not accept it. Try again.'}`;
  if (status === 404) return 'Email not sent. Sending email is not available on the server yet.';
  return `Email not sent. ${usable || 'Something went wrong. Try again.'}`;
}

/* ───────── an email address the admin types (no customer needed) ───────── */

export type EmailMode = 'customer' | 'typed';
export const EMAIL_MODES: { key: EmailMode; label: string }[] = [
  { key: 'customer', label: 'Customer picked above' },
  { key: 'typed', label: 'Type an email address' },
];
export const TYPED_NAME_MAX = 80;
export const TYPED_HELP = 'This email goes to the address you type. It does not need to be a customer, and the address does not need to be verified.';

const EMAIL_RE = /^[^\s@<>(),;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
export const isEmailAddress = (v: string): boolean => v.trim().length <= 254 && EMAIL_RE.test(v.trim());

export interface TypedTo { email: string; name: string }
export const EMPTY_TYPED: TypedTo = { email: '', name: '' };

/** Why a typed address cannot be used yet; null when it can. Nothing is said while the box is still empty. */
export function typedToProblem(t: TypedTo): string | null {
  if (!t.email.trim()) return 'Type the email address to send to.';
  if (!isEmailAddress(t.email)) return 'Please enter a valid email address.';
  if (t.name.trim().length > TYPED_NAME_MAX) return `The name can be at most ${TYPED_NAME_MAX} characters.`;
  return null;
}

/** The request for POST /api/admin/email/direct/send. */
export function typedEmailBody(t: TypedTo, d: EmailDraft): { email: string; name?: string; subject: string; body: string } {
  const name = t.name.trim();
  return { email: t.email.trim().toLowerCase(), ...(name ? { name } : {}), ...emailRequestBody(d) };
}

/** Which way the Email tab starts: the picked customer when there is one, else a typed address. */
export const defaultEmailMode = (hasCustomer: boolean): EmailMode => (hasCustomer ? 'customer' : 'typed');
