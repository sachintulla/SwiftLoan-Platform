/**
 * Admin support-ticket desk. Mounted at /api/admin/support.
 *
 * Tickets are raised by customers from the website's Support page (and the
 * mobile app) via /api/support/tickets; this is where the team works them.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { ah, HttpError } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_WRITE } from '../middleware/adminAuth.js';
import { validate } from '../middleware/validate.js';
import { scoped } from '../lib/log.js';
import { categoryLabel, ticketRef, sendTicketNotification, TICKET_CATEGORIES } from '../lib/supportTickets.js';
import { mailConfigured } from '../lib/mail.js';
import { MESSAGE_MAX, awaitingTeam } from '../lib/supportThread.js';
import { addTeamReply, changeStatus, emailMessageToCustomer, sendAcknowledgement } from '../lib/supportDesk.js';

const log = scoped('admin-support');

export const adminSupportRouter = Router();
adminSupportRouter.use(requireAdmin);
adminSupportRouter.use(requireActiveAdmin);
adminSupportRouter.use(auditAdmin);

const STATUSES = ['open', 'in_progress', 'resolved'] as const;

const userSelect = { id: true, fullName: true, phone: true, email: true } as const;

function shape<T extends { ticketNo: number; category: string }>(t: T) {
  return { ...t, ref: ticketRef(t.ticketNo), categoryLabel: categoryLabel(t.category) };
}

/** A list/detail row: adds whether the ticket is waiting for our answer. */
function row<T extends { ticketNo: number; category: string; status: 'open' | 'in_progress' | 'resolved'; lastMessageBy: 'customer' | 'team' | 'system' | null }>(t: T) {
  return { ...shape(t), awaitingReply: awaitingTeam(t) };
}

/** Unresolved tickets where the last word is the customer's (or nobody has answered yet). */
const AWAITING_REPLY = { status: { not: 'resolved' as const }, OR: [{ lastMessageBy: null }, { lastMessageBy: 'customer' as const }] };

// GET /api/admin/support?status=&type=&category=&search=&page=
adminSupportRouter.get('/', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 20);
  const q = req.query as Record<string, string | undefined>;

  const where: Record<string, unknown> = {};
  if (q.status && (STATUSES as readonly string[]).includes(q.status)) where.status = q.status;
  if (q.type === 'query' || q.type === 'grievance') where.type = q.type;
  if (q.category && (TICKET_CATEGORIES as readonly string[]).includes(q.category)) where.category = q.category;
  // "Waiting for us": the customer wrote last. Combined with any search through AND.
  if (q.awaiting === '1') where.AND = [AWAITING_REPLY];
  if (q.search) {
    const s = q.search.trim();
    // "SL-T-00042", "#42" or "42" → jump straight to the ticket number.
    const num = /^(?:sl-t-|#)?0*(\d{1,9})$/i.exec(s);
    where.OR = [
      ...(num ? [{ ticketNo: Number(num[1]) }] : []),
      { subject: { contains: s, mode: 'insensitive' } },
      { body: { contains: s, mode: 'insensitive' } },
      { user: { phone: { contains: s } } },
      { user: { fullName: { contains: s, mode: 'insensitive' } } },
      { user: { email: { contains: s, mode: 'insensitive' } } },
      { contactEmail: { contains: s, mode: 'insensitive' } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip,
      take,
      include: { user: { select: userSelect } },
    }),
    prisma.supportTicket.count({ where }),
  ]);
  return ok(res, rows.map(row), 'OK', paginate(page, pageSize, total));
}));

// GET /api/admin/support/summary — counts for the filter chips and nav badge.
adminSupportRouter.get('/summary', ah(async (_req, res) => {
  const grouped = await prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } });
  const by = Object.fromEntries(grouped.map((g) => [g.status, g._count._all])) as Record<string, number>;
  const [grievancesOpen, awaitingReply] = await Promise.all([
    prisma.supportTicket.count({ where: { type: 'grievance', status: { not: 'resolved' } } }),
    prisma.supportTicket.count({ where: AWAITING_REPLY }),
  ]);
  return ok(res, {
    open: by.open ?? 0,
    in_progress: by.in_progress ?? 0,
    resolved: by.resolved ?? 0,
    total: Object.values(by).reduce((a, b) => a + b, 0),
    /** Open + in progress — what still needs a human. */
    needsAction: (by.open ?? 0) + (by.in_progress ?? 0),
    grievancesOpen,
    /** Unresolved tickets where the customer wrote last. */
    awaitingReply,
    mailConfigured: mailConfigured(),
  });
}));

// GET /api/admin/support/:id
adminSupportRouter.get('/:id', ah(async (req, res) => {
  const t = await prisma.supportTicket.findUnique({
    where: { id: String(req.params.id) },
    include: { user: { select: { ...userSelect, createdAt: true } } },
  });
  if (!t) throw new HttpError(404, 'Ticket not found');
  const application = t.applicationId
    ? await prisma.loanApplication.findUnique({
        where: { id: t.applicationId },
        select: { id: true, ref: true, amount: true, status: true, tenureMonths: true, createdAt: true },
      })
    : null;
  // The conversation, with the name of the admin behind each team message.
  const messages = await prisma.ticketMessage.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: 'asc' } });
  const adminIds = [...new Set(messages.map((m) => m.adminId).filter((x): x is string => !!x))];
  const admins = adminIds.length
    ? await prisma.adminUser.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } })
    : [];
  const adminName = new Map(admins.map((a) => [a.id, a.name]));
  const thread = messages.map((m) => ({
    id: m.id, author: m.author, channel: m.channel, body: m.body, createdAt: m.createdAt,
    adminName: m.adminId ? adminName.get(m.adminId) ?? null : null,
    emailTo: m.emailTo, emailSentAt: m.emailSentAt, emailError: m.emailError,
  }));
  // Other tickets from the same customer — context for the agent.
  const others = await prisma.supportTicket.findMany({
    where: { userId: t.userId, id: { not: t.id } },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, ticketNo: true, category: true, subject: true, status: true, createdAt: true },
  });
  return ok(res, { ...row(t), messages: thread, application, otherTickets: others.map(shape) });
}));

// PATCH /api/admin/support/:id  { status }
// Marking a ticket resolved emails the customer (when the ticket has an address).
adminSupportRouter.patch('/:id',
  requireRole(...CAN_WRITE),
  validate(z.object({ status: z.enum(STATUSES) })),
  ah(async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.supportTicket.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!existing) throw new HttpError(404, 'Ticket not found');
    const { email } = await changeStatus(existing, req.admin!.sub, req.body.status);
    const t = await prisma.supportTicket.findUniqueOrThrow({ where: { id }, include: { user: { select: userSelect } } });
    log.info('ticket updated', { id, ref: ticketRef(t.ticketNo), from: existing.status, to: t.status });
    return ok(res, { ...row(t), email }, 'Ticket updated');
  }));

// POST /api/admin/support/:id/reply  { body, resolve? }
// The team's answer: saved in the conversation, shown on the customer's Support page, and emailed
// to the ticket's address. The email's outcome comes back so the desk knows whether it went.
adminSupportRouter.post('/:id/reply',
  requireRole(...CAN_WRITE),
  validate(z.object({ body: z.string().trim().min(1).max(MESSAGE_MAX), resolve: z.boolean().optional() })),
  ah(async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.supportTicket.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!existing) throw new HttpError(404, 'Ticket not found');
    const result = await addTeamReply(existing, req.admin!.sub, req.body.body, req.body.resolve === true);
    return ok(res, result, 'Reply saved');
  }));

// POST /api/admin/support/:id/messages/:messageId/resend — email the customer's copy of a reply again.
adminSupportRouter.post('/:id/messages/:messageId/resend', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const m = await prisma.ticketMessage.findFirst({
    where: { id: String(req.params.messageId), ticketId: String(req.params.id) },
    select: { id: true },
  });
  if (!m) throw new HttpError(404, 'Message not found');
  const email = await emailMessageToCustomer(m.id);
  if (!email.hasEmail) throw new HttpError(400, email.reason ?? 'This ticket has no email address');
  if (!email.sent) throw new HttpError(502, `Email not sent: ${email.reason ?? 'unknown error'}`);
  return ok(res, email, 'Email sent');
}));

// POST /api/admin/support/:id/resend-ack — send the customer's "we got your ticket" email again.
adminSupportRouter.post('/:id/resend-ack', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const id = String(req.params.id);
  const t = await prisma.supportTicket.findUnique({ where: { id }, select: { id: true, contactEmail: true } });
  if (!t) throw new HttpError(404, 'Ticket not found');
  if (!t.contactEmail) throw new HttpError(400, 'This ticket has no email address');
  const r = await sendAcknowledgement(id);
  if (!r.sent) throw new HttpError(502, `Email not sent: ${r.reason ?? 'unknown error'}`);
  return ok(res, { sent: true }, 'Email sent');
}));

// POST /api/admin/support/:id/resend-email — retry the notification mail.
adminSupportRouter.post('/:id/resend-email', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const id = String(req.params.id);
  const t = await prisma.supportTicket.findUnique({ where: { id }, include: { user: { select: userSelect } } });
  if (!t) throw new HttpError(404, 'Ticket not found');
  const application = t.applicationId
    ? await prisma.loanApplication.findUnique({ where: { id: t.applicationId }, select: { ref: true, amount: true, status: true } })
    : null;
  const result = await sendTicketNotification({
    ticketNo: t.ticketNo, id: t.id, type: t.type, category: t.category, subject: t.subject, body: t.body,
    status: t.status, createdAt: t.createdAt, user: t.user, application, contactEmail: t.contactEmail,
  });
  await prisma.supportTicket.update({
    where: { id },
    data: result.sent ? { emailSentAt: new Date(), emailError: null } : { emailError: (result.reason ?? 'not sent').slice(0, 300) },
  });
  if (!result.sent) throw new HttpError(502, `Email not sent: ${result.reason ?? 'unknown error'}`);
  return ok(res, { sent: true }, 'Email sent');
}));
