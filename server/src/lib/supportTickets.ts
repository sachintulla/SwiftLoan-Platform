// Support-ticket domain: categories, the public reference, and the emails to OUR TEAM
// (a new ticket, a customer writing again). Emails to the customer are supportCustomerMail.ts.

import { mailEnv, sendMail, type MailResult } from './mail.js';
import { button, esc, facts, mailLayout, p, quote, ticketLine } from './mailLayout.js';

export const TICKET_CATEGORIES = ['repayments', 'documents', 'privacy', 'disbursement', 'fees', 'application', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  repayments: 'Repayments (EMI & prepayment)',
  documents: 'Documents (KYC & proofs)',
  privacy: 'Privacy & data',
  disbursement: 'Disbursement (when funds arrive)',
  fees: 'Fees & charges',
  application: 'My application',
  other: 'Something else',
};

export function categoryLabel(c: string): string {
  return CATEGORY_LABELS[c as TicketCategory] ?? c;
}

/** Public ticket reference, e.g. SL-T-00042. */
export function ticketRef(ticketNo: number): string {
  return `SL-T-${String(ticketNo).padStart(5, '0')}`;
}

export { esc };

export interface TicketMailInput {
  ticketNo: number;
  id: string;
  type: string;
  category: string;
  subject: string;
  body: string | null;
  status: string;
  createdAt: Date;
  user: { id: string; fullName: string | null; phone: string; email: string | null };
  application?: { ref: string; amount: number; status: string } | null;
  /** The email the customer gave for this ticket (replies from the dashboard go there). */
  contactEmail?: string | null;
}

const emailList = (name: string) => mailEnv(name).split(',').map((s) => s.trim()).filter(Boolean);

/** Recipients of new-ticket mail. */
export function supportRecipients(): string[] {
  return emailList('SUPPORT_NOTIFY_TO');
}

/**
 * Who gets a team support alert (new ticket, customer replied / reopened): To = SUPPORT_NOTIFY_TO, CC = SUPPORT_NOTIFY_CC
 * (owner, 2026-12-10: the people listed there are copied on every alert). An address in both is sent once, in To; CC alone
 * (no To set) is used as the To list. Needed because the alert is sent FROM support@, and Gmail files mail an account sends
 * to itself only under Sent, so SUPPORT_NOTIFY_TO=support@ alone reaches nobody's inbox.
 */
export function supportAlertRecipients(): { to: string[]; cc: string[] } {
  const to = supportRecipients();
  const inTo = new Set(to.map((a) => a.toLowerCase()));
  const seen = new Set<string>();
  const cc = emailList('SUPPORT_NOTIFY_CC').filter((a) => {
    const k = a.toLowerCase();
    if (inTo.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return to.length ? { to, cc } : { to: cc, cc: [] };
}

function adminLink(id: string): string {
  const base = (mailEnv('ADMIN_DASHBOARD_URL') || 'http://localhost:4001').replace(/\/+$/, '');
  return `${base}/support?ticket=${encodeURIComponent(id)}`;
}

function inr(n: number): string {
  return '₹' + Math.round(n).toLocaleString('en-IN');
}

function istStamp(d: Date): string {
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
}

/** Build subject + text + html for a new-ticket notification. Pure — no I/O. */
export function buildTicketEmail(t: TicketMailInput): { subject: string; text: string; html: string } {
  const ref = ticketRef(t.ticketNo);
  const kind = t.type === 'grievance' ? 'Grievance' : 'Support request';
  const subject = `[SwiftLoan] New ${kind.toLowerCase()} ${ref} — ${categoryLabel(t.category).split(' (')[0]}: ${t.subject}`.slice(0, 200);
  const name = t.user.fullName || 'Not provided';
  const email = t.contactEmail || t.user.email || 'Not provided';
  const link = adminLink(t.id);
  const message = t.body?.trim() || '(No message provided)';

  const rows: [string, string][] = [
    ['Ticket', ref],
    ['Type', kind],
    ['Category', categoryLabel(t.category)],
    ['Status', t.status.replace('_', ' ')],
    ['Raised', istStamp(t.createdAt)],
  ];
  const customer: [string, string][] = [
    ['Name', name],
    ['Mobile', `+91 ${t.user.phone}`],
    ['Email', email],
    ['User ID', t.user.id],
  ];
  const app: [string, string][] = t.application
    ? [
        ['Application', t.application.ref],
        ['Amount', inr(t.application.amount)],
        ['Application status', t.application.status.replace(/_/g, ' ')],
      ]
    : [];

  const text = [
    `New ${kind.toLowerCase()} raised on SwiftLoan`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'CUSTOMER',
    ...customer.map(([k, v]) => `${k}: ${v}`),
    ...(app.length ? ['', 'LINKED APPLICATION', ...app.map(([k, v]) => `${k}: ${v}`)] : []),
    '',
    `SUBJECT: ${t.subject}`,
    '',
    'MESSAGE',
    message,
    '',
    `Open in admin dashboard: ${link}`,
  ].join('\n');

  const html = mailLayout([
    ticketLine(ref, t.subject),
    p(`<strong>New ${esc(kind.toLowerCase())}</strong> raised on SwiftLoan.`),
    quote(message),
    facts('Ticket', rows),
    facts('Customer', customer),
    facts('Linked application', app),
    button('Open in admin dashboard', link),
  ].join('\n'), `Sent automatically by SwiftLoan. Reply from the admin dashboard so your answer is saved on the ticket${t.contactEmail ? ' and emailed to the customer' : ' (no email address on this ticket: the customer sees it on their Support page)'}.`);

  return { subject, text, html };
}

/** Email the support team about a new ticket. Never throws. */
export async function sendTicketNotification(t: TicketMailInput): Promise<MailResult> {
  const { to, cc } = supportAlertRecipients();
  if (to.length === 0) return { sent: false, reason: 'SUPPORT_NOTIFY_TO not set' };
  const { subject, text, html } = buildTicketEmail(t);
  // Reply-To stays the customer's address, as before: a reply typed in the inbox still reaches them.
  // (It is not saved on the ticket; the dashboard reply is, which is what the footer asks for.)
  const replyTo = t.contactEmail || t.user.email;
  return sendMail({ to, cc, subject, text, html, autoGenerated: true, ...(replyTo ? { replyTo } : {}) });
}

export interface FollowUpMailInput {
  ticketNo: number;
  id: string;
  type: string;
  subject: string;
  /** What the customer just added to the conversation. */
  message: string;
  /** True when their message opened a resolved ticket again. */
  reopened: boolean;
  user: { fullName: string | null; phone: string };
  /** Where our replies to this ticket are emailed (the ticket's own address), if anywhere. */
  contactEmail: string | null;
}

/** Subject + text + html telling the team a customer wrote again on a ticket. Pure — no I/O. */
export function buildFollowUpEmail(t: FollowUpMailInput): { subject: string; text: string; html: string } {
  const ref = ticketRef(t.ticketNo);
  const kind = t.type === 'grievance' ? 'grievance' : 'ticket';
  const what = t.reopened ? `Customer reopened ${kind} ${ref}` : `Customer replied on ${kind} ${ref}`;
  const subject = `[SwiftLoan] ${what}: ${t.subject}`.slice(0, 200);
  const who = `${t.user.fullName || 'Name not provided'} · +91 ${t.user.phone}`;
  const link = adminLink(t.id);
  const text = [what, '', `Subject: ${t.subject}`, `Customer: ${who}`, '', 'MESSAGE', t.message.trim(), '', `Reply in the admin dashboard: ${link}`].join('\n');
  const html = mailLayout([
    ticketLine(ref, t.subject),
    p(`<strong>${esc(what)}</strong>`),
    p(esc(who)),
    quote(t.message.trim()),
    button('Reply in the admin dashboard', link),
  ].join('\n'), `Sent automatically by SwiftLoan. Reply from the dashboard so the answer is saved on the ticket${t.contactEmail ? ' and emailed to the customer' : ' (this ticket has no email address: the customer sees it on their Support page)'}.`);

  return { subject, text, html };
}

/** Email the support team that a customer wrote again. Never throws. */
export async function sendFollowUpNotification(t: FollowUpMailInput): Promise<MailResult> {
  const { to, cc } = supportAlertRecipients();
  if (to.length === 0) return { sent: false, reason: 'SUPPORT_NOTIFY_TO not set' };
  return sendMail({ to, cc, ...buildFollowUpEmail(t), autoGenerated: true });
}
