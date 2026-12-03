// A support ticket's conversation, database side: who said what, the status that follows from it,
// and the email that goes with it. The rules are in supportThread.ts (pure); the mail texts are in
// supportCustomerMail.ts (to the customer) and supportTickets.ts (to our team).
//
// Email never decides anything here: a message is saved first, the mail is sent after, and what
// happened to the mail is written next to the message so the desk can see it and send it again.

import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { sendCustomerMail, type CustomerMailKind } from './supportCustomerMail.js';
import { sendFollowUpNotification } from './supportTickets.js';
import { greetingName, statusAfter, type TicketStatus } from './supportThread.js';

const log = scoped('support-desk');

const short = (s: string | undefined) => (s ?? 'not sent').slice(0, 300);

/** Channel of a team reply that also resolved the ticket, and of our own "resolved" line. */
const REPLY_RESOLVED_CHANNEL = 'admin:resolve';
const RESOLVED_CHANNEL = 'system:resolved';

/** What the mail texts need to know about a ticket. */
async function mailTicket(ticketId: string) {
  const t = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    select: {
      id: true, ticketNo: true, type: true, subject: true, contactEmail: true,
      user: { select: { firstName: true, fullName: true, phone: true } },
    },
  });
  if (!t) return null;
  return { ...t, name: greetingName(t.user.firstName, t.user.fullName) };
}

/** "We got your ticket", to the customer. Records the outcome on the ticket. Never throws. */
export async function sendAcknowledgement(ticketId: string): Promise<{ sent: boolean; reason?: string }> {
  try {
    const t = await mailTicket(ticketId);
    if (!t) return { sent: false, reason: 'ticket not found' };
    if (!t.contactEmail) return { sent: false, reason: 'no email address on this ticket' };
    const r = await sendCustomerMail('ack', t.contactEmail, t);
    await prisma.supportTicket.update({
      where: { id: ticketId },
      data: r.sent ? { ackEmailSentAt: new Date(), ackEmailError: null } : { ackEmailError: short(r.reason) },
    });
    return { sent: r.sent, reason: r.reason };
  } catch (e) {
    log.error('acknowledgement failed', { ticketId, error: (e as Error).message });
    return { sent: false, reason: (e as Error).message };
  }
}

export interface MessageMailResult {
  /** The ticket has an address to send to. */
  hasEmail: boolean;
  sent: boolean;
  to: string | null;
  reason?: string;
}

/**
 * Email the customer their copy of one conversation message (a team reply, or our "resolved" line)
 * and write the outcome on that message. Used for the first send and for "send again". Never throws.
 */
export async function emailMessageToCustomer(messageId: string): Promise<MessageMailResult> {
  try {
    const m = await prisma.ticketMessage.findUnique({ where: { id: messageId } });
    // Only two kinds of message are ever mailed: a team reply, and our own "resolved" line.
    const mailable = m && (m.author === 'team' || (m.author === 'system' && m.channel === RESOLVED_CHANNEL));
    if (!m || !mailable) return { hasEmail: false, sent: false, to: null, reason: 'nothing to email for this message' };
    const t = await mailTicket(m.ticketId);
    if (!t) return { hasEmail: false, sent: false, to: null, reason: 'ticket not found' };
    if (!t.contactEmail) return { hasEmail: false, sent: false, to: null };

    const kind: CustomerMailKind = m.author === 'team' ? 'reply' : 'resolved';
    // A reply that also resolved the ticket says so in the same mail: one mail, not two.
    const resolved = kind === 'reply' && m.channel === REPLY_RESOLVED_CHANNEL;
    // "Send again" after a copy already went out gets its own Message-ID: a mailbox that has seen an
    // ID before may quietly drop the second copy, which is the opposite of what the desk asked for.
    const mailId = m.emailSentAt ? `${m.id}.again${Date.now().toString(36)}` : m.id;
    const r = await sendCustomerMail(kind, t.contactEmail, t, { messageId: mailId, reply: m.body, resolved });
    await prisma.ticketMessage.update({
      where: { id: m.id },
      data: r.sent
        ? { emailTo: t.contactEmail, emailSentAt: new Date(), emailError: null, emailMessageId: r.messageId }
        : { emailTo: t.contactEmail, emailError: short(r.reason) },
    });
    return { hasEmail: true, sent: r.sent, to: t.contactEmail, reason: r.reason };
  } catch (e) {
    log.error('customer mail failed', { messageId, error: (e as Error).message });
    return { hasEmail: true, sent: false, to: null, reason: (e as Error).message };
  }
}

/** The customer adds a message to their own ticket. A resolved ticket opens again. */
export async function addCustomerMessage(ticket: { id: string; status: TicketStatus }, body: string, channel: 'website' | 'app') {
  const now = new Date();
  const status = statusAfter(ticket.status, { kind: 'customer_message' });
  const reopened = status !== ticket.status;
  const [message] = await prisma.$transaction([
    prisma.ticketMessage.create({ data: { ticketId: ticket.id, author: 'customer', channel, body } }),
    prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status, lastMessageAt: now, lastMessageBy: 'customer', ...(reopened ? { resolvedAt: null } : {}) },
    }),
  ]);
  log.info('customer message', { ticketId: ticket.id, messageId: message.id, channel, reopened });
  return { message, status, reopened };
}

/** Tell our team a customer wrote again. Fire-and-forget from the route; never throws. */
export async function notifyTeamOfFollowUp(ticketId: string, message: string, reopened: boolean): Promise<void> {
  try {
    const t = await mailTicket(ticketId);
    if (!t) return;
    await sendFollowUpNotification({
      ticketNo: t.ticketNo, id: t.id, type: t.type, subject: t.subject, message, reopened,
      user: { fullName: t.user.fullName, phone: t.user.phone }, contactEmail: t.contactEmail,
    });
  } catch (e) {
    log.error('follow-up notification failed', { ticketId, error: (e as Error).message });
  }
}

/**
 * The team answers. The message is saved, the ticket's status follows (a new ticket becomes "in
 * progress"; with `resolve` it is resolved), and the customer is emailed their copy.
 */
export async function addTeamReply(ticket: { id: string; status: TicketStatus }, adminId: string, body: string, resolve = false) {
  const now = new Date();
  const status = statusAfter(ticket.status, { kind: 'team_reply', resolve });
  const [message] = await prisma.$transaction([
    prisma.ticketMessage.create({
      // The channel remembers that this reply also resolved the ticket, so "send again" writes the same mail.
      data: { ticketId: ticket.id, author: 'team', channel: resolve ? REPLY_RESOLVED_CHANNEL : 'admin', body, adminId },
    }),
    prisma.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status,
        adminNote: body,
        lastMessageAt: now,
        lastMessageBy: 'team',
        ...(status === 'resolved' ? { resolvedAt: now } : {}),
      },
    }),
  ]);
  const email = await emailMessageToCustomer(message.id);
  log.info('team reply', { ticketId: ticket.id, messageId: message.id, adminId, status, emailed: email.sent });
  return { messageId: message.id, status, email };
}

const STATUS_WORDS: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };

/**
 * The team changes the status by hand. The change is written into the conversation (for the desk
 * only), and marking a ticket resolved emails the customer once.
 */
export async function changeStatus(ticket: { id: string; status: TicketStatus }, adminId: string, to: TicketStatus) {
  if (to === ticket.status) return { changed: false as const, email: null };
  const [message] = await prisma.$transaction([
    prisma.ticketMessage.create({
      data: { ticketId: ticket.id, author: 'system', channel: to === 'resolved' ? RESOLVED_CHANNEL : 'system', adminId, body: `Status changed from ${STATUS_WORDS[ticket.status]} to ${STATUS_WORDS[to]}` },
    }),
    prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: to, resolvedAt: to === 'resolved' ? new Date() : null } }),
  ]);
  const email = to === 'resolved' ? await emailMessageToCustomer(message.id) : null;
  log.info('status changed', { ticketId: ticket.id, from: ticket.status, to, adminId, emailed: email?.sent ?? false });
  return { changed: true as const, email };
}
