// Emails to the CUSTOMER about their support ticket: "we got it", the team's reply, "resolved".
// (The mail to our own team about a new ticket is supportTickets.ts.)
//
// Three rules these keep:
//  1. The address was typed on a form and is not proven to be the customer's, so a mail carries only
//     the ticket's own words: never the phone number, the account, a loan or an application.
//  2. Every mail about one ticket has the same subject "[SL-T-00042] …" and names the first mail in
//     its headers, so it shows as one thread and an emailed answer can be matched to the ticket.
//  3. A mail nobody typed (the acknowledgement, "resolved") is marked auto-generated, so the other
//     side's out-of-office does not answer it.
//
// The builders are pure and tested (supportCustomerMail.test.ts).

import { fromAddress, mailEnv, sendMail, type MailMessage, type MailResult } from './mail.js';
import { ticketRef } from './supportTickets.js';
import { button, esc, mailBrand, mailLayout, p, quote, textFooter, ticketLine } from './mailLayout.js';
import { mailDomain, threadIds, ticketSubjectLine } from './supportThread.js';

export interface CustomerMailTicket {
  id: string;
  ticketNo: number;
  type: string;
  subject: string;
  /** First name to greet by (already tidied), or null. */
  name: string | null;
}

export interface BuiltMail {
  subject: string;
  text: string;
  html: string;
}

/**
 * The customer's Support page on the website, opened on one ticket when its id is given.
 * The app claims this same address (Android App Links, iOS Universal Links), so on a phone that has
 * the app the link opens the app's ticket screen; everywhere else it opens the website.
 */
export function supportPageUrl(ticketId?: string): string {
  const base = (mailEnv('WEBSITE_URL') || 'https://swiftloan.ai').replace(/\/+$/, '');
  const id = (ticketId ?? '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? `${base}/account/support?ticket=${id}` : `${base}/account/support`;
}

const hello = (name: string | null) => (name ? `Hi ${name},` : 'Hi,');

const WHY = 'You are getting this email because this address was given on a SwiftLoan support ticket. If that was not you, please ignore it.';

/** The end of every plain-text copy: sign-off, contacts, office address, and why they got it. */
const textEnd = () => ['', 'Regards,', ...textFooter(mailBrand()), '', WHY];

/** The designed copy: ticket line, the paragraphs, the button, the sign-off, in the shared layout. */
function html(t: CustomerMailTicket, blocks: string[]): string {
  const body = [ticketLine(ticketRef(t.ticketNo), t.subject), ...blocks, button('Open my ticket', supportPageUrl(t.id)), p('Regards,<br>SwiftLoan Support')].join('\n');
  return mailLayout(body, WHY);
}

/** "We got your ticket." Sent once, right after the ticket is raised. */
export function buildAckEmail(t: CustomerMailTicket): BuiltMail {
  const ref = ticketRef(t.ticketNo);
  const grievance = t.type === 'grievance';
  const what = grievance ? 'grievance' : 'support request';
  const when = grievance
    ? 'Our nodal officer will respond within 24 hours.'
    : 'Our team will get back to you shortly.';
  const link = supportPageUrl(t.id);
  const text = [
    hello(t.name),
    '',
    `We have received your ${what}.`,
    '',
    `Reference: ${ref}`,
    `Subject: ${t.subject}`,
    '',
    when,
    '',
    `To see this ticket or add more details, open your Support page: ${link}`,
    'You can also reply to this email.',
    ...textEnd(),
  ].join('\n');
  return {
    subject: ticketSubjectLine(t.ticketNo, t.subject),
    text,
    html: html(t, [
      p(esc(hello(t.name))),
      p(`We have received your ${what}. Your reference is <strong>${esc(ref)}</strong>.`),
      p(esc(when)),
      p('To see this ticket or add more details, open your Support page. You can also reply to this email.'),
    ]),
  };
}

/** The team's reply. `resolved` adds one line when the same action also closed the ticket. */
export function buildReplyEmail(t: CustomerMailTicket, reply: string, resolved = false): BuiltMail {
  const ref = ticketRef(t.ticketNo);
  const link = supportPageUrl(t.id);
  const after = resolved
    ? 'We have marked this ticket as resolved. If you still need help, add a message on your Support page or reply to this email.'
    : 'To answer, add a message on your Support page or reply to this email.';
  const text = [
    hello(t.name),
    '',
    `Our support team has replied to your ticket ${ref}:`,
    '',
    reply.trim(),
    '',
    after,
    link,
    ...textEnd(),
  ].join('\n');
  return {
    subject: ticketSubjectLine(t.ticketNo, t.subject, true),
    text,
    html: html(t, [p(esc(hello(t.name))), p('Our support team has replied to your ticket:'), quote(reply.trim()), p(esc(after))]),
  };
}

/** The ticket was marked resolved without a reply being written in the same step. */
export function buildResolvedEmail(t: CustomerMailTicket): BuiltMail {
  const ref = ticketRef(t.ticketNo);
  const link = supportPageUrl(t.id);
  const line = `Your ticket ${ref} has been marked as resolved.`;
  const more = 'If you still need help, add a message on your Support page or reply to this email.';
  const text = [hello(t.name), '', line, '', `Subject: ${t.subject}`, '', more, link, ...textEnd()].join('\n');
  return {
    subject: ticketSubjectLine(t.ticketNo, t.subject, true),
    text,
    html: html(t, [p(esc(hello(t.name))), p(`Your ticket <strong>${esc(ref)}</strong> has been marked as resolved.`), p(esc(more))]),
  };
}

export type CustomerMailKind = 'ack' | 'reply' | 'resolved';

/**
 * The whole message handed to the mail sender for one customer email. Pure.
 * `messageId` is the conversation message this mail is a copy of (none for the acknowledgement,
 * which is the first mail of the thread).
 */
export function customerMail(
  kind: CustomerMailKind,
  to: string,
  t: CustomerMailTicket,
  opts: { messageId?: string; reply?: string; resolved?: boolean; from?: string | null } = {},
): MailMessage & { messageId: string } {
  const built =
    kind === 'ack' ? buildAckEmail(t)
    : kind === 'resolved' ? buildResolvedEmail(t)
    : buildReplyEmail(t, opts.reply ?? '', opts.resolved);
  const ids = threadIds(t.id, mailDomain(opts.from), kind === 'ack' ? undefined : opts.messageId ?? kind);
  return {
    to,
    ...built,
    messageId: ids.messageId,
    ...(ids.inReplyTo ? { inReplyTo: ids.inReplyTo, references: ids.references } : {}),
    // A person typed a reply; nobody typed the other two.
    ...(kind === 'reply' ? {} : { autoGenerated: true }),
  };
}

/** Send one customer email. Never throws. Returns the Message-ID it was given. */
export async function sendCustomerMail(
  kind: CustomerMailKind,
  to: string,
  t: CustomerMailTicket,
  opts: { messageId?: string; reply?: string; resolved?: boolean } = {},
): Promise<MailResult & { messageId: string }> {
  const msg = customerMail(kind, to, t, { ...opts, from: fromAddress() });
  const result = await sendMail(msg);
  return { ...result, messageId: msg.messageId };
}
