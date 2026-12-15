/**
 * Admin "Test numbers" API, mounted at /api/admin/test-numbers.
 *   GET    /            the listed numbers + whether the shared code is configured on this server
 *   POST   /            { phone, label? }   add a number (super_admin only)
 *   PATCH  /:id         { active?, label? } switch a number on/off or rename it (super_admin only)
 *   DELETE /:id         remove a number (super_admin only)
 *   PUT    /:id/profile { fromPhone } | { pan, firstName, … }  save the number's review profile (super_admin only)
 *   DELETE /:id/profile clear it (super_admin only)
 *   POST   /:id/offers/copy { fromPhone }  copy a customer's real offers onto the number, lender links removed (super_admin only)
 *   DELETE /:id/offers  forget the offers kept for the number, so its next check asks the lender again (super_admin only)
 * `keepOffers` (PATCH) = keep the first real offers the number gets and show them on every later check.
 * `sandbox` (PATCH) = sample data only for that number: no lender, bureau or PAN-provider call, no follow-ups.
 * A profile's PAN is stored encrypted and never returned; the list carries the masked form only.
 * The shared code itself (env TEST_LOGIN_OTP) is never returned. Writes are recorded by auditAdmin.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { ah, HttpError } from '../middleware/error.js';
import { ok } from '../lib/http.js';
import { validate } from '../middleware/validate.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_ADMINISTER } from '../middleware/adminAuth.js';
import { testLoginOtp } from '../lib/testLogin.js';
import type { TypedProfile } from '../lib/reviewProfile.js';
import { forgetKeptOffers, copyKeptOffersFrom } from '../lib/keptOffers.js';
import { refreshReviewNumbers, saveTypedProfile, saveProfileFromCustomer, clearProfile } from '../lib/reviewNumbers.js';

export const adminTestNumbersRouter = Router();
adminTestNumbersRouter.use(requireAdmin);
adminTestNumbersRouter.use(requireActiveAdmin);
adminTestNumbersRouter.use(auditAdmin);

const phoneSchema = z
  .string()
  .transform((p) => p.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .pipe(
    z
      .string()
      .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number')
      .refine((p) => !/^(\d)\1{9}$/.test(p), 'Enter a valid 10-digit Indian mobile number'),
  );
const labelSchema = z.string().trim().max(80).optional();

adminTestNumbersRouter.get('/', ah(async (_req, res) => {
  const rows = await prisma.testLoginNumber.findMany({ orderBy: { createdAt: 'desc' } });
  const users = await prisma.user.findMany({ where: { phone: { in: rows.map((r) => r.phone) } }, select: { id: true, phone: true } });
  const logins = await prisma.refreshToken.groupBy({ by: ['userId'], where: { userId: { in: users.map((u) => u.id) } }, _max: { createdAt: true } });
  const lastByUser = new Map(logins.map((l) => [l.userId, l._max.createdAt]));
  const lastLogin = new Map(users.map((u) => [u.phone, lastByUser.get(u.id) ?? null]));
  return ok(res, {
    otpConfigured: testLoginOtp() !== null,
    numbers: rows.map((r) => ({ ...r, lastLoginAt: lastLogin.get(r.phone) ?? null })),
  }, 'Test numbers');
}));

adminTestNumbersRouter.post('/', requireRole(...CAN_ADMINISTER), validate(z.object({ phone: phoneSchema, label: labelSchema })), ah(async (req, res) => {
  const { phone, label } = req.body as { phone: string; label?: string };
  const existing = await prisma.testLoginNumber.findUnique({ where: { phone } });
  if (existing) throw new HttpError(409, 'That number is already on the list');
  const row = await prisma.testLoginNumber.create({ data: { phone, label: label || null, createdBy: req.admin?.email ?? null } });
  return ok(res, row, 'Added');
}));

adminTestNumbersRouter.patch('/:id', requireRole(...CAN_ADMINISTER), validate(z.object({ active: z.boolean().optional(), sandbox: z.boolean().optional(), keepOffers: z.boolean().optional(), label: labelSchema })), ah(async (req, res) => {
  const { active, sandbox, keepOffers, label } = req.body as { active?: boolean; sandbox?: boolean; keepOffers?: boolean; label?: string };
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  const updated = await prisma.testLoginNumber.update({
    where: { id },
    data: { ...(active !== undefined ? { active } : {}), ...(sandbox !== undefined ? { sandbox } : {}), ...(keepOffers !== undefined ? { keepOffers } : {}), ...(label !== undefined ? { label: label || null } : {}) },
  });
  await refreshReviewNumbers();
  return ok(res, updated, 'Saved');
}));

adminTestNumbersRouter.delete('/:id', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  await prisma.testLoginNumber.delete({ where: { id } });
  await refreshReviewNumbers();
  return ok(res, { removed: row.phone }, 'Removed');
}));

const text = (max: number) => z.string().trim().max(max).optional();
const profileSchema = z.union([
  z.object({ fromPhone: phoneSchema }).strict(),
  z.object({
    pan: z.string().trim().min(10).max(12),
    firstName: z.string().trim().min(1).max(60), lastName: text(60),
    dob: z.string().trim().max(10), gender: text(10),
    addressLine1: text(120), addressLine2: text(120), city: text(60), state: text(60), pincode: text(6),
    employment: text(20), monthlyIncome: z.union([z.number(), z.string().trim().max(12)]).optional().nullable(),
  }).strict(),
]);

adminTestNumbersRouter.put('/:id/profile', requireRole(...CAN_ADMINISTER), validate(profileSchema), ah(async (req, res) => {
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  const body = req.body as { fromPhone?: string } & Record<string, unknown>;
  if (body.fromPhone && body.fromPhone === row.phone) throw new HttpError(400, 'Copy from a different number than the test number itself.');
  const result = body.fromPhone ? await saveProfileFromCustomer(id, body.fromPhone) : await saveTypedProfile(id, body as TypedProfile);
  if (!result.ok) throw new HttpError(400, result.errors.join(' '));
  return ok(res, { name: result.name, maskedPan: result.maskedPan, filled: result.filled }, 'Review profile saved');
}));

adminTestNumbersRouter.post('/:id/offers/copy', requireRole(...CAN_ADMINISTER), validate(z.object({ fromPhone: phoneSchema })), ah(async (req, res) => {
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  const { fromPhone } = req.body as { fromPhone: string };
  if (fromPhone === row.phone) throw new HttpError(400, 'Copy from a different number than the test number itself.');
  const result = await copyKeptOffersFrom(id, fromPhone);
  if (!result.ok) throw new HttpError(400, result.error);
  return ok(res, { count: result.count, lenders: result.lenders }, 'Offers copied');
}));

adminTestNumbersRouter.delete('/:id/offers', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  await forgetKeptOffers(id);
  return ok(res, { forgot: row.phone }, 'Saved offers forgotten');
}));

adminTestNumbersRouter.delete('/:id/profile', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const id = String(req.params.id);
  const row = await prisma.testLoginNumber.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Number not found');
  await clearProfile(id);
  return ok(res, { cleared: row.phone }, 'Review profile cleared');
}));
