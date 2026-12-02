import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ah, HttpError } from '../middleware/error.js';
import { scoped } from '../lib/log.js';
import { TICKET_CATEGORIES, ticketRef, sendTicketNotification } from '../lib/supportTickets.js';
import { surfaceOf } from '../lib/surface.js';
import { cleanEmail, customerThread, CUSTOMER_MESSAGES_PER_10_MIN, CUSTOMER_MESSAGES_PER_DAY, MESSAGE_MAX } from '../lib/supportThread.js';
import { addCustomerMessage, notifyTeamOfFollowUp, sendAcknowledgement } from '../lib/supportDesk.js';

const log = scoped('support');

export const supportRouter = Router();
supportRouter.use(requireAuth);

/**
 * What the customer gets back for a ticket. Named columns only: our own bookkeeping (whether a mail
 * went out, who answered, the desk's status lines) is never selected for them.
 */
const CUSTOMER_TICKET = {
  id: true, ticketNo: true, type: true, category: true, subject: true, body: true, status: true, applicationId: true,
  adminNote: true, contactEmail: true, createdAt: true, updatedAt: true, resolvedAt: true,
  messages: { orderBy: { createdAt: 'asc' as const }, select: { id: true, author: true, body: true, createdAt: true } },
} as const;

/** Shape returned to the customer: adds the public reference and the conversation they may see. */
function present<T extends { ticketNo: number; messages?: { id: string; author: 'customer' | 'team' | 'system'; body: string; createdAt: Date }[] }>(t: T) {
  return { ...t, ref: ticketRef(t.ticketNo), messages: customerThread(t.messages ?? []) };
}

const MAX_PER_10_MIN = 3;
const MAX_PER_DAY = 10;

supportRouter.post('/tickets',
  validate(z.object({
    type: z.enum(['query', 'grievance']).default('query'),
    category: z.enum(TICKET_CATEGORIES).default('other'),
    subject: z.string().trim().min(3).max(200),
    // Optional for backward compatibility (the mobile app's createTicket sends only a subject);
    // the website form requires a real description client-side.
    body: z.string().trim().max(5000).optional(),
    applicationId: z.string().uuid().optional(),
    // Where to email our replies. Optional: most customers sign in with a phone number only.
    email: z.string().trim().max(254).optional(),
  })),
  ah(async (req, res) => {
    const userId = req.user!.sub;

    // Cheap spam guard — a customer rarely needs more than a couple of open tickets.
    const now = Date.now();
    const [recent, today] = await Promise.all([
      prisma.supportTicket.count({ where: { userId, createdAt: { gte: new Date(now - 10 * 60_000) } } }),
      prisma.supportTicket.count({ where: { userId, createdAt: { gte: new Date(now - 24 * 3600_000) } } }),
    ]);
    if (recent >= MAX_PER_10_MIN || today >= MAX_PER_DAY) {
      throw new HttpError(429, 'You have raised several tickets recently. Please wait a little before raising another.');
    }

    // The linked application must be the caller's own.
    let application: { ref: string; amount: number; status: string } | null = null;
    if (req.body.applicationId) {
      const app = await prisma.loanApplication.findFirst({
        where: { id: req.body.applicationId, userId },
        select: { ref: true, amount: true, status: true },
      });
      if (!app) throw new HttpError(404, 'Application not found');
      application = app;
    }

    // A typed address must be a real one; with none typed, use the account's own.
    const typed = req.body.email ? cleanEmail(req.body.email) : null;
    if (req.body.email && !typed) throw new HttpError(400, 'Please enter a valid email address, or leave it empty.');
    const contactEmail = typed ?? cleanEmail((await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email);

    const ticket = await prisma.supportTicket.create({
      data: {
        userId,
        contactEmail,
        source: surfaceOf(req),
        type: req.body.type,
        category: req.body.category,
        subject: req.body.subject,
        body: req.body.body,
        applicationId: req.body.applicationId ?? null,
      },
      select: CUSTOMER_TICKET,
    });
    log.info('ticket created', { id: ticket.id, ref: ticketRef(ticket.ticketNo), userId, type: ticket.type, category: ticket.category });

    // Respond first; the notification email must never delay or fail the request.
    res.status(201).json({ ticket: present(ticket) });

    void (async () => {
      try {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, fullName: true, phone: true, email: true },
        });
        if (!user) return;
        const result = await sendTicketNotification({
          ticketNo: ticket.ticketNo,
          id: ticket.id,
          type: ticket.type,
          category: ticket.category,
          subject: ticket.subject,
          body: ticket.body,
          status: ticket.status,
          createdAt: ticket.createdAt,
          user,
          application,
          contactEmail,
        });
        await prisma.supportTicket.update({
          where: { id: ticket.id },
          data: result.sent ? { emailSentAt: new Date(), emailError: null } : { emailError: (result.reason ?? 'not sent').slice(0, 300) },
        });
      } catch (e) {
        log.error('ticket notification failed', { id: ticket.id, error: (e as Error).message });
      }
    })();
    // "We got your ticket", to the customer (records its own outcome; never throws).
    void sendAcknowledgement(ticket.id);
  }));

supportRouter.get('/tickets', ah(async (req, res) => {
  const tickets = await prisma.supportTicket.findMany({
    where: { userId: req.user!.sub },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: CUSTOMER_TICKET,
  });
  res.json({ tickets: tickets.map(present) });
}));

supportRouter.get('/tickets/:id', ah(async (req, res) => {
  const t = await prisma.supportTicket.findFirst({
    where: { id: String(req.params.id), userId: req.user!.sub },
    select: CUSTOMER_TICKET,
  });
  if (!t) throw new HttpError(404, 'Ticket not found');
  res.json({ ticket: present(t) });
}));

// The customer adds a message to their own ticket (more details, or an answer to our reply).
// Writing on a resolved ticket opens it again.
supportRouter.post('/tickets/:id/messages',
  validate(z.object({ body: z.string().trim().min(1).max(MESSAGE_MAX) })),
  ah(async (req, res) => {
    const userId = req.user!.sub;
    const ticket = await prisma.supportTicket.findFirst({
      where: { id: String(req.params.id), userId },
      select: { id: true, status: true },
    });
    if (!ticket) throw new HttpError(404, 'Ticket not found');

    const now = Date.now();
    const mine = { author: 'customer' as const, ticket: { userId } };
    const [recent, today] = await Promise.all([
      prisma.ticketMessage.count({ where: { ...mine, createdAt: { gte: new Date(now - 10 * 60_000) } } }),
      prisma.ticketMessage.count({ where: { ...mine, createdAt: { gte: new Date(now - 24 * 3600_000) } } }),
    ]);
    if (recent >= CUSTOMER_MESSAGES_PER_10_MIN || today >= CUSTOMER_MESSAGES_PER_DAY) {
      throw new HttpError(429, 'You have sent several messages recently. Please wait a little before sending another.');
    }

    const { reopened } = await addCustomerMessage(ticket, req.body.body, surfaceOf(req));
    const fresh = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, select: CUSTOMER_TICKET });
    res.status(201).json({ ticket: present(fresh) });

    // After answering: tell the team. A mail problem must never fail the customer's message.
    void notifyTeamOfFollowUp(ticket.id, req.body.body, reopened);
  }));
