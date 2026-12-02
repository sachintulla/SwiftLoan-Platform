/**
 * Optional email verification for the signed-in customer. Mounted at /api/users/me/email.
 * Rules: lib/emailVerification.ts; database side: lib/emailVerificationDb.ts.
 *
 *   POST /api/users/me/email/verify/request  { email? }  -> { email, expiresInSeconds } | { email, alreadyVerified: true }
 *   POST /api/users/me/email/verify/confirm  { code }    -> { email, verified: true }
 */
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { ah, HttpError } from '../middleware/error.js';
import { confirmEmailCode, requestEmailCode } from '../lib/emailVerificationDb.js';
import { MSG } from '../lib/emailVerification.js';

export const emailVerifyRouter = Router();
emailVerifyRouter.use(requireAuth);

emailVerifyRouter.post('/verify/request', ah(async (req, res) => {
  const typed = (req.body as { email?: unknown } | undefined)?.email;
  if (typed !== undefined && typed !== null && typeof typed !== 'string') throw new HttpError(400, MSG.invalidEmail);
  res.json(await requestEmailCode(req.user!.sub, typed));
}));

emailVerifyRouter.post('/verify/confirm', ah(async (req, res) => {
  const code = String((req.body as { code?: unknown } | undefined)?.code ?? '').trim();
  // Anything that is not six digits cannot be a code we sent; it is not counted as a wrong try.
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, MSG.wrongCode);
  res.json(await confirmEmailCode(req.user!.sub, code));
}));
