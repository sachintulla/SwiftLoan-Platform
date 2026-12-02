// Database side of the emails our team writes in the admin dashboard (rules: adminEmail.ts).
// Every email, sent or failed, is recorded as a MessageDelivery row (channel `email`, kind `admin_email`, the subject
// in `template`, the text in `meta`), which is what Admin → Alerts lists as type Email.
import { prisma } from './prisma.js';
import { fromAddress, mailConfigured, sendMail } from './mail.js';
import { recordSend } from './messageDelivery.js';
import { greetingName } from './supportThread.js';
import { scoped } from './log.js';
import { buildAdminEmail, limitMessage, sendVerdict, KIND_ADMIN_EMAIL, PER_ADDRESS_DAY, PER_ADMIN_10_MIN, TYPED_EMAIL_NOTE } from './adminEmail.js';
import { mailBrand } from './mailLayout.js';

const log = scoped('admin-email');

export interface EmailTarget {
  customerId: string;
  userId: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  verified: boolean;
  canSend: boolean;
  reason: string | null;
}

const ACCOUNT = { id: true, email: true, emailVerified: true, firstName: true, lastName: true, fullName: true } as const;

/**
 * Who this customer is for an email. The account is found the same way as on the customer page: by the
 * customer's PHONE first, then by the linked userId. Null when there is no such customer.
 */
export async function emailTarget(customerId: string): Promise<(EmailTarget & { firstName: string | null }) | null> {
  const c = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true, phone: true, userId: true, currentStage: true } });
  if (!c) return null;
  const u =
    (c.phone ? await prisma.user.findUnique({ where: { phone: c.phone }, select: ACCOUNT }) : null) ??
    (c.userId ? await prisma.user.findUnique({ where: { id: c.userId }, select: ACCOUNT }) : null);
  const accountName = u ? (u.fullName || [u.firstName, u.lastName].filter(Boolean).join(' ')).trim() : '';
  const name = c.name?.trim() || accountName || null;
  const email = u?.email?.trim() || null;
  const verified = !!(u && email && u.emailVerified);
  const verdict = sendVerdict({ hasAccount: !!u, email, verified, mailConfigured: mailConfigured(), doNotContact: c.currentStage === 'lost' });
  return {
    customerId: c.id, userId: u?.id ?? null, name, phone: c.phone ?? null, email, verified, ...verdict,
    firstName: greetingName(u?.firstName, name),
  };
}

/** The sending limit that is reached, if any (emails that failed are not counted). */
export async function emailLimit(adminId: string, customerId: string, now = new Date()): Promise<string | null> {
  const base = { channel: 'email', kind: KIND_ADMIN_EMAIL, status: { not: 'failed' } };
  const [byAdmin10Min, toCustomerDay] = await Promise.all([
    prisma.messageDelivery.count({ where: { ...base, createdAt: { gte: new Date(now.getTime() - 10 * 60_000) }, meta: { path: ['adminId'], equals: adminId } } }),
    prisma.messageDelivery.count({ where: { ...base, customerId, createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } } }),
  ]);
  return limitMessage({ byAdmin10Min, toCustomerDay });
}

/** Send one email to the customer's verified address and record it. The caller has checked `canSend` and the limits. */
export async function sendAdminEmail(
  t: EmailTarget & { firstName: string | null },
  admin: { id: string; email: string },
  subject: string,
  body: string,
): Promise<{ sent: boolean; to: string; reason?: string }> {
  const to = t.email as string;
  const built = buildAdminEmail(t.firstName, subject, body);
  const result = await sendMail({ to, ...built, replyTo: fromAddress() ?? undefined });
  await recordSend({
    channel: 'email',
    phone: t.phone ?? '',
    customerId: t.customerId,
    template: subject,
    kind: KIND_ADMIN_EMAIL,
    ok: result.sent,
    status: 'sent',
    error: result.reason ?? null,
    meta: { text: body, to, adminId: admin.id, trigger: { by: `Sent by ${admin.email}` } },
  });
  log.info('admin email', { customerId: t.customerId, adminId: admin.id, sent: result.sent });
  return { sent: result.sent, to, ...(result.sent ? {} : { reason: result.reason ?? 'The email could not be sent.' }) };
}

/* ───────── an address the admin typed (not tied to a customer's verified email) ───────── */

export interface TypedTarget {
  email: string;
  /** The account this address belongs to, if any: the email then also shows on that customer's Alerts tab. */
  phone: string | null;
  customerId: string | null;
  /** Why it may not be sent; null = allowed. */
  reason: string | null;
}

/** What we know about a typed address. It is refused only when mail is not set up, or its owner asked not to be contacted. */
export async function typedTarget(email: string): Promise<TypedTarget> {
  const u = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, phone: true } });
  const c = u
    ? (await prisma.customer.findFirst({ where: { phone: u.phone }, select: { id: true, currentStage: true } })) ??
      (await prisma.customer.findFirst({ where: { userId: u.id }, select: { id: true, currentStage: true } }))
    : null;
  const reason = !mailConfigured()
    ? 'Email is not set up on the server.'
    : c?.currentStage === 'lost'
      ? 'This customer asked not to be contacted.'
      : null;
  return { email, phone: u?.phone ?? null, customerId: c?.id ?? null, reason };
}

/** The limit reached for a typed address, if any (failed emails are not counted). */
export async function typedEmailLimit(adminId: string, email: string, now = new Date()): Promise<string | null> {
  const base = { channel: 'email', kind: KIND_ADMIN_EMAIL, status: { not: 'failed' } };
  const [byAdmin, toAddress] = await Promise.all([
    prisma.messageDelivery.count({ where: { ...base, createdAt: { gte: new Date(now.getTime() - 10 * 60_000) }, meta: { path: ['adminId'], equals: adminId } } }),
    prisma.messageDelivery.count({ where: { ...base, createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) }, meta: { path: ['to'], equals: email } } }),
  ]);
  if (byAdmin >= PER_ADMIN_10_MIN) return 'You have sent many emails in the last few minutes. Please wait a little and try again.';
  if (toAddress >= PER_ADDRESS_DAY) return 'This address has already been emailed several times today. Please try again tomorrow.';
  return null;
}

/** Send one email to a typed address and record it (Alerts lists it as type Email). */
export async function sendTypedEmail(
  t: TypedTarget,
  name: string | null,
  admin: { id: string; email: string },
  subject: string,
  body: string,
): Promise<{ sent: boolean; to: string; reason?: string }> {
  const built = buildAdminEmail(greetingName(name, name), subject, body, mailBrand(), TYPED_EMAIL_NOTE);
  const result = await sendMail({ to: t.email, ...built, replyTo: fromAddress() ?? undefined });
  await recordSend({
    channel: 'email',
    phone: t.phone ?? '',
    customerId: t.customerId,
    template: subject,
    kind: KIND_ADMIN_EMAIL,
    ok: result.sent,
    status: 'sent',
    error: result.reason ?? null,
    meta: { text: body, to: t.email, toName: name, typed: true, adminId: admin.id, trigger: { by: `Sent by ${admin.email}` } },
  });
  log.info('admin email to a typed address', { adminId: admin.id, sent: result.sent, knownCustomer: !!t.customerId });
  return { sent: result.sent, to: t.email, ...(result.sent ? {} : { reason: result.reason ?? 'The email could not be sent.' }) };
}
