/**
 * Admin: credit card offer + card referral programme. Mounted at /api/admin/card.
 *   GET   /summary                              switches, rules and the counts for the top cards
 *   GET   /referrals ?status&search&referrerId  one row per friend
 *   PATCH /referrals/:id { status, reason }     a correction by hand (super admin)
 *   GET   /applications ?status&search          everyone who opened the card page, with the card's status
 *   PATCH /applications/:userId { status }      set one person's card status by hand
 *   POST  /applications/sheet { text, apply }   the partner's status sheet: preview, then apply
 *   GET   /payouts ?status&search               reward requests
 *   PATCH /payouts/:id { status, reference?, reason? }   checking / paid / rejected (super admin)
 *   GET   /blocks · POST /blocks { userId|phone, reason } · DELETE /blocks/:userId   switch one person off / on (super admin)
 *   GET   /people/:userId                       one person's card + referrals, for the customer page
 * The switches themselves are Timings settings (card.*): the page saves them through /api/admin/timings.
 * Every write is recorded by auditAdmin.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ah, HttpError } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { validate } from '../middleware/validate.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_ADMINISTER, CAN_WRITE } from '../middleware/adminAuth.js';
import { CARD_STATUSES, CARD_STATUS_LABELS, PAYOUT_STATUS_LABELS, REFERRAL_STATUS_LABELS } from '../lib/cardReferral.js';
import {
  adminBlocks, adminCardLeads, adminDecidePayout, adminDecideReferral, adminPayouts, adminPerson, adminReferrals, adminSummary,
  applyStatusSheet, findUserForAdmin, setBlocked, setCardStatus,
} from '../lib/cardReferralDb.js';

export const adminCardRouter = Router();
adminCardRouter.use(requireAdmin);
adminCardRouter.use(requireActiveAdmin);
adminCardRouter.use(auditAdmin);

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const who = (req: { admin?: { email?: string } }) => req.admin?.email ?? 'admin';

adminCardRouter.get('/summary', ah(async (_req, res) => {
  return ok(res, { ...(await adminSummary()), labels: { card: CARD_STATUS_LABELS, referral: REFERRAL_STATUS_LABELS, payout: PAYOUT_STATUS_LABELS } }, 'Card referrals');
}));

adminCardRouter.get('/referrals', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 25);
  const out = await adminReferrals({ status: str(req.query.status), search: str(req.query.search), referrerId: str(req.query.referrerId), skip, take });
  return ok(res, out.rows, 'Referrals', paginate(page, pageSize, out.total));
}));

adminCardRouter.patch('/referrals/:id', requireRole(...CAN_ADMINISTER), validate(z.object({ status: z.enum(['approved', 'not_approved']), reason: z.string().trim().min(3, 'Give a reason').max(200) })), ah(async (req, res) => {
  const out = await adminDecideReferral(String(req.params.id), req.body.status, req.body.reason, who(req));
  if (!out.ok) throw new HttpError(out.error === 'Referral not found' ? 404 : 409, out.error);
  return ok(res, { id: req.params.id, status: req.body.status }, 'Saved');
}));

adminCardRouter.get('/applications', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 25);
  const out = await adminCardLeads({ status: str(req.query.status), search: str(req.query.search), skip, take });
  return ok(res, out.rows, 'Card applications', paginate(page, pageSize, out.total));
}));

adminCardRouter.patch('/applications/:userId', requireRole(...CAN_WRITE), validate(z.object({ status: z.enum(CARD_STATUSES).exclude(['clicked']) })), ah(async (req, res) => {
  const user = await findUserForAdmin({ userId: String(req.params.userId) });
  if (!user) throw new HttpError(404, 'Customer not found');
  const out = await setCardStatus(user.id, req.body.status, 'admin', who(req));
  if (!out.changed) throw new HttpError(409, 'The card is already at that status or further on');
  return ok(res, { userId: user.id, status: req.body.status, referral: out.referral }, out.referral?.status === 'approved' ? 'Saved. The referral was approved.' : 'Saved');
}));

adminCardRouter.post('/applications/sheet', requireRole(...CAN_WRITE), validate(z.object({ text: z.string().min(1).max(2_000_000), apply: z.boolean().optional() })), ah(async (req, res) => {
  const out = await applyStatusSheet(req.body.text, req.body.apply === true, who(req));
  if (out.error) throw new HttpError(400, out.error);
  return ok(res, { applied: req.body.apply === true, counts: out.counts, rows: out.rows.slice(0, 500) }, req.body.apply ? 'Sheet applied' : 'Preview');
}));

adminCardRouter.get('/payouts', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 25);
  const out = await adminPayouts({ status: str(req.query.status), search: str(req.query.search), skip, take });
  return ok(res, out.rows, 'Reward payouts', paginate(page, pageSize, out.total));
}));

adminCardRouter.patch('/payouts/:id', requireRole(...CAN_ADMINISTER), validate(z.object({ status: z.enum(['checking', 'paid', 'rejected']), reference: z.string().trim().max(80).optional(), reason: z.string().trim().max(300).optional() })), ah(async (req, res) => {
  const out = await adminDecidePayout(String(req.params.id), req.body.status, { reference: req.body.reference, reason: req.body.reason }, who(req));
  if (!out.ok) throw new HttpError(out.status, out.error);
  return ok(res, { id: req.params.id, status: req.body.status }, 'Saved');
}));

adminCardRouter.get('/blocks', ah(async (_req, res) => ok(res, await adminBlocks(), 'Switched off')));

adminCardRouter.post('/blocks', requireRole(...CAN_ADMINISTER), validate(z.object({ userId: z.string().optional(), phone: z.string().optional(), reason: z.string().trim().min(3, 'Give a reason').max(300) })), ah(async (req, res) => {
  const user = await findUserForAdmin({ userId: req.body.userId, phone: req.body.phone });
  if (!user) throw new HttpError(404, 'No customer with that mobile number');
  await setBlocked(user.id, true, req.body.reason, who(req));
  return ok(res, { userId: user.id, phone: user.phone }, 'Referrals switched off for this person');
}));

adminCardRouter.delete('/blocks/:userId', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  await setBlocked(String(req.params.userId), false, '', who(req));
  return ok(res, { userId: req.params.userId }, 'Referrals switched back on for this person');
}));

adminCardRouter.get('/people/:userId', ah(async (req, res) => {
  const user = await findUserForAdmin({ userId: String(req.params.userId) });
  if (!user) throw new HttpError(404, 'Customer not found');
  return ok(res, await adminPerson(user.id), 'Card and referrals');
}));

export default adminCardRouter;
