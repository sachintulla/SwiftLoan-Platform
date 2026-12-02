// A support ticket as a conversation: the rules that do not need the database.
//
// The ticket's own `body` is the opening message; every later message is a TicketMessage row.
// Pure and tested (supportThread.test.ts). The database side is supportDesk.ts.

import { ticketRef } from './supportTickets.js';

export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type MessageAuthor = 'customer' | 'team' | 'system';

/** How long one message in a conversation may be (the website's box has the same limit). */
export const MESSAGE_MAX = 2000;

/** A customer may add this many messages across all their tickets… */
export const CUSTOMER_MESSAGES_PER_10_MIN = 10;
/** …and this many in a day. Far more than a real conversation needs; stops a script. */
export const CUSTOMER_MESSAGES_PER_DAY = 50;

export type ThreadEvent =
  | { kind: 'customer_message' }
  | { kind: 'team_reply'; resolve?: boolean };

/**
 * The status a ticket has after something is said on it.
 *  - The customer writes on a resolved ticket: it opens again (they still need help).
 *  - The team replies to a new ticket: it is being worked on.
 *  - The team replies and resolves: resolved.
 * Anything else leaves the status alone (a follow-up note on a resolved ticket keeps it resolved).
 */
export function statusAfter(current: TicketStatus, event: ThreadEvent): TicketStatus {
  if (event.kind === 'customer_message') return current === 'resolved' ? 'open' : current;
  if (event.resolve) return 'resolved';
  return current === 'open' ? 'in_progress' : current;
}

/**
 * The subject of every email about one ticket: "[SL-T-00042] EMI debited twice".
 * The reference in brackets is what ties a customer's emailed answer back to the ticket.
 */
export function ticketSubjectLine(ticketNo: number, subject: string, reply = false): string {
  const clean = subject.replace(/[\r\n]+/g, ' ').trim();
  return `${reply ? 'Re: ' : ''}[${ticketRef(ticketNo)}] ${clean}`.slice(0, 200);
}

/** The domain our Message-IDs are made under: the sending address's own, else swiftloan.ai. */
export function mailDomain(from: string | null | undefined): string {
  const d = (from ?? '').split('@')[1]?.trim().toLowerCase();
  return d && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : 'swiftloan.ai';
}

/**
 * Message-IDs for one ticket. The first mail (the acknowledgement) is the root; every later mail
 * names the root in In-Reply-To / References, so a mail client shows the ticket as one thread.
 * They are worked out from the ticket, never stored, so a mail sent after a failed one still threads.
 */
export function threadIds(ticketId: string, domain: string, messageId?: string) {
  const root = `<ticket.${ticketId}@${domain}>`;
  if (!messageId) return { messageId: root, root };
  return { messageId: `<ticket.${ticketId}.${messageId}@${domain}>`, root, inReplyTo: root, references: [root] };
}

/** A typed email address, tidied; null when it is not one. */
export function cleanEmail(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || s.length > 254) return null;
  return /^[^\s@<>(),;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

/** The first name to greet someone by, in normal capitals; null when we have no usable name. */
export function greetingName(firstName?: string | null, fullName?: string | null): string | null {
  const word = (firstName ?? '').trim().split(/\s+/)[0] || (fullName ?? '').trim().split(/\s+/)[0];
  if (!word || !/^\p{L}[\p{L}'.-]*$/u.test(word)) return null;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export interface ThreadMessage {
  id: string;
  author: MessageAuthor;
  body: string;
  createdAt: Date;
}

/**
 * What the customer may see of a conversation: what they wrote and what the team answered.
 * Our own bookkeeping lines (status changes) and every other column (who answered, whether the
 * email went out) stay with us.
 */
export function customerThread<T extends ThreadMessage>(messages: T[]): { id: string; author: 'customer' | 'team'; body: string; createdAt: Date }[] {
  return messages
    .filter((m) => m.author !== 'system')
    .map((m) => ({ id: m.id, author: m.author as 'customer' | 'team', body: m.body, createdAt: m.createdAt }));
}

/** True when the last word on an unresolved ticket is the customer's: it is waiting for us. */
export function awaitingTeam(t: { status: TicketStatus; lastMessageBy: MessageAuthor | null }): boolean {
  if (t.status === 'resolved') return false;
  return t.lastMessageBy === null || t.lastMessageBy === 'customer';
}
