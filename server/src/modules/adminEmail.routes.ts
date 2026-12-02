/**
 * Emails our team writes to one customer from the admin dashboard. Mounted at /api/admin/email.
 * Only to an address the customer has verified. Rules: lib/adminEmail.ts; database side: lib/adminEmailDb.ts.
 * Every email is listed in Admin → Alerts as type Email.
 */
import { Router } from 'express';
import { ah } from '../middleware/error.js';
import { fail, ok } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_WRITE } from '../middleware/adminAuth.js';
import { cleanDraft, cleanTypedName } from '../lib/adminEmail.js';
import { cleanEmail } from '../lib/supportThread.js';
import { mailConfigured } from '../lib/mail.js';
import { emailLimit, emailTarget, sendAdminEmail, sendTypedEmail, typedEmailLimit, typedTarget } from '../lib/adminEmailDb.js';

export const adminEmailRouter = Router();
adminEmailRouter.use(requireAdmin);
adminEmailRouter.use(requireActiveAdmin);
adminEmailRouter.use(auditAdmin);

// GET /api/admin/email/customers/:customerId
// -> { customerId, userId, name, phone, email, verified, canSend, reason }
adminEmailRouter.get('/customers/:customerId', ah(async (req, res) => {
  const t = await emailTarget(String(req.params.customerId));
  if (!t) return fail(res, 404, 'Customer not found');
  const { firstName: _firstName, ...shown } = t;
  return ok(res, shown, 'Email');
}));

// POST /api/admin/email/customers/:customerId/send  { subject, body }
// -> { sent, to, reason? }. One email, to the verified address only.
adminEmailRouter.post('/customers/:customerId/send', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const draft = cleanDraft(req.body?.subject, req.body?.body);
  if (!draft.ok) return fail(res, 400, draft.message);
  const t = await emailTarget(String(req.params.customerId));
  if (!t) return fail(res, 404, 'Customer not found');
  if (!t.canSend || !t.email) return fail(res, 400, t.reason ?? 'This customer cannot be emailed.');
  const limit = await emailLimit(req.admin!.sub, t.customerId);
  if (limit) return fail(res, 429, limit);
  const result = await sendAdminEmail(t, { id: req.admin!.sub, email: req.admin!.email }, draft.subject, draft.body);
  if (!result.sent) {
    return res.status(502).json({ success: false, data: result, message: 'The email could not be sent. Please try again.', error: 'The email could not be sent. Please try again.' });
  }
  return ok(res, result, 'Email sent');
}));

// GET /api/admin/email/status -> { mailConfigured }. Lets the page say up front when no email can go out.
adminEmailRouter.get('/status', ah(async (_req, res) => ok(res, { mailConfigured: mailConfigured() }, 'Email')));

// POST /api/admin/email/direct/send  { email, name?, subject, body }
// An email to an address the admin TYPED: it does not need a customer or a verified address, so the mail says
// only that it comes from SwiftLoan Support. -> { sent, to, reason? }
adminEmailRouter.post('/direct/send', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const email = cleanEmail(req.body?.email);
  if (!email) return fail(res, 400, 'Please enter a valid email address.');
  const name = cleanTypedName(req.body?.name);
  if (!name.ok) return fail(res, 400, name.message);
  const draft = cleanDraft(req.body?.subject, req.body?.body);
  if (!draft.ok) return fail(res, 400, draft.message);
  const t = await typedTarget(email);
  if (t.reason) return fail(res, 400, t.reason);
  const limit = await typedEmailLimit(req.admin!.sub, email);
  if (limit) return fail(res, 429, limit);
  const result = await sendTypedEmail(t, name.name, { id: req.admin!.sub, email: req.admin!.email }, draft.subject, draft.body);
  if (!result.sent) {
    return res.status(502).json({ success: false, data: result, message: 'The email could not be sent. Please try again.', error: 'The email could not be sent. Please try again.' });
  }
  return ok(res, result, 'Email sent');
}));
