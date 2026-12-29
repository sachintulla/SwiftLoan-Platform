/**
 * Credit card offer + card referral programme, for the app and the website. Mounted at /api/card.
 *   GET  /offer                  what is switched on (public)
 *   POST /click  { placement? }  a tap on Apply: returns the partner link (signed in: also recorded against the person)
 *   GET  /referrals/me           the signed-in person's code, progress, friends and payouts
 *   POST /referrals/code  { code, via? }   join with a friend's code
 *   POST /referrals/payouts { upiId }      ask for the reward once enough friends have got the card
 * Rules: lib/cardReferral.ts. A referral is approved only by the partner's card status (admin side), never from here.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { ah, HttpError } from '../middleware/error.js';
import { ok } from '../lib/http.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { verifyAccess } from '../lib/jwt.js';
import { surfaceOf } from '../lib/surface.js';
import { CODE_REFUSAL_TEXT, PAYOUT_REFUSAL_TEXT } from '../lib/cardReferral.js';
import { applyCode, cardFeatures, cardRules, recordCardClick, referralSummary, requestPayout } from '../lib/cardReferralDb.js';

export const cardRouter = Router();

/** The signed-in person's id when a valid token came with the request, else null (these two routes are public). */
function optionalUserId(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try { return verifyAccess(header.slice(7)).sub; } catch { return null; }
}

cardRouter.get('/offer', ah(async (_req, res) => {
  const r = cardRules();
  return ok(res, { ...cardFeatures(), rewardPerFriend: r.rewardPerFriend, friendsPerPayout: r.friendsPerPayout, payoutAmount: r.rewardPerFriend * r.friendsPerPayout }, 'Card offer');
}));

cardRouter.post('/click', validate(z.object({ placement: z.string().max(40).optional() })), ah(async (req, res) => {
  const out = await recordCardClick({ userId: optionalUserId(req), surface: surfaceOf(req) === 'website' ? 'website' : 'app', placement: req.body.placement ?? null });
  if (!out) throw new HttpError(404, 'This offer is not available right now.');
  return ok(res, { url: out.url }, 'Card link');
}));

cardRouter.get('/referrals/me', requireAuth, ah(async (req, res) => {
  return ok(res, await referralSummary(req.user!.sub), 'Referrals');
}));

cardRouter.post('/referrals/code', requireAuth, validate(z.object({ code: z.string().min(1).max(40), via: z.enum(['code', 'link']).optional() })), ah(async (req, res) => {
  const out = await applyCode(req.user!.sub, req.body.code, req.body.via ?? 'code');
  if (!out.ok) return res.status(out.refusal === 'programme_off' ? 409 : 400).json({ success: false, data: { refusal: out.refusal }, message: CODE_REFUSAL_TEXT[out.refusal], error: CODE_REFUSAL_TEXT[out.refusal] });
  return ok(res, { referrerName: out.referrerName }, 'Code saved');
}));

cardRouter.post('/referrals/payouts', requireAuth, validate(z.object({ upiId: z.string().min(3).max(320) })), ah(async (req, res) => {
  const out = await requestPayout(req.user!.sub, req.body.upiId);
  if (!out.ok) return res.status(out.refusal === 'bad_upi' ? 400 : 409).json({ success: false, data: { refusal: out.refusal }, message: PAYOUT_REFUSAL_TEXT[out.refusal], error: PAYOUT_REFUSAL_TEXT[out.refusal] });
  return ok(res, { id: out.id, amount: out.amount, summary: await referralSummary(req.user!.sub) }, 'Reward requested');
}));

export default cardRouter;
