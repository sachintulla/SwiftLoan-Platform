import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ah, HttpError } from '../middleware/error.js';
import { publicUser } from './auth.routes.js';
import { presignAvatarUpload, s3Configured } from '../lib/s3.js';
import { scoped } from '../lib/log.js';
import { isAdult } from '../lib/age.js';
import { fail } from '../lib/http.js';
import { userPanData } from '../lib/storedPan.js';
import { parseDeletionFeedback } from '../lib/accountDeletion.js';
import { crmErasureOps } from '../lib/customerErasure.js';
import { prepareDeletionBackup } from '../lib/deletedAccountsDb.js';
import { deletionBlock, DELETION_BLOCK_MESSAGE, DELETION_BLOCKED_STATUS } from '../lib/accountDeletion.js';
import { emailChangePatch } from '../lib/emailVerification.js';

const log = scoped('users');

export const usersRouter = Router();
usersRouter.use(requireAuth);

/** Current user profile. */
usersRouter.get('/me', ah(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user: publicUser(user) });
}));

// Real PAN structure, not just "10 characters" — see applications.routes.ts's
// panSchema comment for the holder-type-code reasoning; duplicated here rather
// than shared, matching how phoneSchema is independently defined per module.
const PAN_HOLDER_CODES = 'ABCFGHJLPT';
const panSchema = z
  .string()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'panNumber must be a valid PAN (e.g. AAAPL1234C)')
  .refine(p => PAN_HOLDER_CODES.includes(p[3]), 'panNumber must be a valid PAN (e.g. AAAPL1234C)');

// Every free-text field capped — an authenticated (or PAN-verify-anonymous)
// caller can hit this endpoint directly, no app UI involved, so the app's own
// TextInput maxLength is UX only and enforces nothing by itself. Without a
// server-side bound here, a single field could carry an arbitrarily large
// string (up to the 1mb body-parser cap in app.ts) into the DB — inflated
// storage (worse for the PII columns, which are AES-256-GCM encrypted, so
// bloats the ciphertext too), and a stored payload nothing downstream (this
// API, the admin dashboard, Ruby's own context) ever expected a name/address
// field to carry. Limits are generous for real data, not tight enough to
// reject anyone: 60 for name-shaped fields, 100 for company/city/state-shaped
// ones, 300 for free-form address lines, 254 for email (RFC 5321's own cap).
const NAME_MAX = 60, MID_MAX = 100, ADDR_MAX = 300, EMAIL_MAX = 254;
// Loan amounts are capped at 15,00,000 elsewhere (applications.routes.ts);
// income/obligations/draft amount aren't loan amounts themselves but should
// never approach Postgres's 32-bit Int column limit (~2.1bn) either.
const MONEY_MAX = 999_999_999;
// A PAN-card name is always Latin script regardless of the app's own display
// language — letters, spaces, and the punctuation real names legitimately use
// (O'Brien, Anne-Marie, "A. Rahul"). No digits, emoji, or symbols. `.trim()`
// also closes the "saved with stray leading/trailing spaces" gap — the app's
// own onBlur handler already trims, but this is the boundary that actually
// matters for a caller that skips the app.
const NAME_RE = /^[A-Za-z '.-]+$/;
const nameField = (max: number) => z.string().trim().min(1).max(max).regex(NAME_RE, 'Only letters, spaces, apostrophes, hyphens and dots are allowed');
// Real monthly incomes for a loan applicant; rejects the 0 / 100 / 1000
// "technically a number but not a real income" cases outright.
const MONTHLY_INCOME_MIN = 5000;

const profilePatch = z.object({
  firstName: nameField(NAME_MAX).optional(),
  lastName: nameField(NAME_MAX).optional(),
  fullName: nameField(NAME_MAX * 2).optional(),
  email: z.string().email().max(EMAIL_MAX).optional(),
  dob: z.string().datetime().refine(v => isAdult(new Date(v)), 'You must be at least 18 years old.').optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  // Indian PIN codes are exactly 6 digits and never start with 0 (the first
  // digit is a postal zone, 1–9) — matches src/utils/inputLimits.ts's PINCODE_RE.
  pincode: z.string().regex(/^[1-9]\d{5}$/, 'pincode must be a valid 6-digit Indian PIN code').optional(),
  residenceType: z.enum(['own', 'rented', 'family', 'company']).optional(),
  employment: z.enum(['salaried', 'self_employed', 'business_owner', 'gig_worker', 'student', 'retired', 'other']).optional(),
  monthlyIncome: z.number().int().min(MONTHLY_INCOME_MIN, `monthlyIncome must be at least ${MONTHLY_INCOME_MIN}`).max(MONEY_MAX).optional(),
  company: z.string().max(MID_MAX).optional(),
  panNumber: panSchema.optional(),
  // Aurix applicant fields collected across the PAN / details / optional screens.
  qualification: z.string().max(MID_MAX).optional(),
  maritalStatus: z.string().max(MID_MAX).optional(),
  alternateMobile: z.string().max(15).optional(),
  alternateEmail: z.string().email().max(EMAIL_MAX).optional(),
  loanPurpose: z.string().max(MID_MAX).optional(),
  salaryMode: z.string().max(MID_MAX).optional(),
  professionalType: z.string().max(MID_MAX).optional(),
  companyEmail: z.string().email().max(EMAIL_MAX).optional(),
  businessEmail: z.string().email().max(EMAIL_MAX).optional(),
  addressLine1: z.string().max(ADDR_MAX).optional(),
  addressLine2: z.string().max(ADDR_MAX).optional(),
  landmark: z.string().max(MID_MAX).optional(),
  city: z.string().max(MID_MAX).optional(),
  district: z.string().max(MID_MAX).optional(),
  state: z.string().max(MID_MAX).optional(),
  monthlyObligations: z.number().int().nonnegative().max(MONEY_MAX).optional(),
  // The desired loan amount, gathered conversationally before a real
  // LoanApplication exists to hold it — see the schema comment on the column
  // itself. Plain rupees, matching LoanApplication.amount's own convention.
  draftLoanAmount: z.number().int().nonnegative().max(MONEY_MAX).optional(),
}).strict();

/** Update user information in the backend database. */
usersRouter.patch('/me', validate(profilePatch), ah(async (req, res) => {
  const data: any = { ...req.body };
  if (data.dob) data.dob = new Date(data.dob);
  // The PAN is never stored as sent: it goes into the encrypted column (lib/storedPan.ts).
  if (data.panNumber) Object.assign(data, userPanData(data.panNumber));
  delete data.panNumber;
  // A different email address is not verified: the flag belongs to the address it was earned for.
  if (data.email !== undefined) {
    const now = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { email: true } });
    Object.assign(data, emailChangePatch(now?.email, data.email));
  }
  try {
    const user = await prisma.user.update({ where: { id: req.user!.sub }, data });
    res.json({ user: publicUser(user) });
  } catch (e: any) {
    // email (and any other @unique applicant field) can collide with an existing
    // account — surface a clean 409 instead of a raw 500, so the whole profile
    // save (and the downstream Aurix payload) isn't silently lost.
    if (e?.code === 'P2002') {
      const field = Array.isArray(e?.meta?.target) ? e.meta.target[0] : (e?.meta?.target ?? 'value');
      throw new HttpError(409, `This ${field} is already in use by another account.`);
    }
    throw e;
  }
}));

/** Get a presigned S3 PUT URL for a profile photo upload. */
usersRouter.post('/me/avatar/presign',
  validate(z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']) })),
  ah(async (req, res) => {
    if (!s3Configured()) throw new HttpError(503, 'Photo upload is not configured yet.');
    const { uploadUrl, publicUrl } = await presignAvatarUpload(req.user!.sub, req.body.contentType);
    res.json({ uploadUrl, publicUrl });
  }));

/** Confirm a photo upload (after the client PUTs the file to the presigned URL). */
usersRouter.patch('/me/avatar',
  validate(z.object({ avatarUrl: z.string().url() })),
  ah(async (req, res) => {
    // The URL must be one we just handed out for this exact user — an object
    // key under avatars/{userId}/ in our own bucket — never an arbitrary URL
    // the client makes up.
    const bucket = process.env.S3_BUCKET_NAME;
    const expectedPrefix = `https://${bucket}.s3.${process.env.AWS_REGION}.amazonaws.com/avatars/${req.user!.sub}/`;
    if (!req.body.avatarUrl.startsWith(expectedPrefix)) throw new HttpError(400, 'Invalid avatar URL.');
    const user = await prisma.user.update({ where: { id: req.user!.sub }, data: { avatarUrl: req.body.avatarUrl } });
    res.json({ user: publicUser(user) });
  }));

/** Remove the profile photo. PATCH /me can't do it: its schema is strict and has no avatarUrl. */
usersRouter.delete('/me/avatar', ah(async (req, res) => {
  const user = await prisma.user.update({ where: { id: req.user!.sub }, data: { avatarUrl: null } });
  res.json({ user: publicUser(user) });
}));

/** Set display language. */
usersRouter.patch('/me/language', validate(z.object({ lang: z.enum(['en', 'hi', 'te', 'hinglish', 'tenglish']) })),
  ah(async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.user!.sub }, data: { lang: req.body.lang } });
    res.json({ user: publicUser(user) });
  }));

/**
 * Set the language the user has spoken to the voice agent — distinct from
 * `/me/language` (the app's UI-copy language). The agent's `set_language`
 * voice tool calls this so the preference survives across calls/devices.
 */
usersRouter.patch('/me/voice-language', validate(z.object({ lang: z.enum(['en', 'hi', 'te', 'hinglish', 'tenglish']) })),
  ah(async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.user!.sub }, data: { voiceLang: req.body.lang } });
    res.json({ user: publicUser(user) });
  }));

/** Notification preferences. */
usersRouter.patch('/me/notifications',
  validate(z.object({ loanUpdates: z.boolean().optional(), securityAlerts: z.boolean().optional(), promoOffers: z.boolean().optional() })),
  ah(async (req, res) => {
    const { loanUpdates, securityAlerts, promoOffers } = req.body;
    const user = await prisma.user.update({
      where: { id: req.user!.sub },
      data: {
        ...(loanUpdates !== undefined ? { notifyLoanUpdates: loanUpdates } : {}),
        ...(securityAlerts !== undefined ? { notifySecurityAlerts: securityAlerts } : {}),
        ...(promoOffers !== undefined ? { notifyPromoOffers: promoOffers } : {}),
      },
    });
    res.json({ user: publicUser(user) });
  }));

/** Record a consent (terms / soft-pull / data-sharing / communications). */
usersRouter.post('/me/consents',
  validate(z.object({ type: z.enum(['terms', 'soft_pull', 'data_sharing', 'communications']), granted: z.boolean() })),
  ah(async (req, res) => {
    const consent = await prisma.consent.create({ data: { userId: req.user!.sub, type: req.body.type, granted: req.body.granted } });
    log.info('consent recorded', { userId: req.user!.sub, type: consent.type, granted: consent.granted });
    res.status(201).json({ consent });
  }));

/**
 * Delete account (right to erasure).
 *
 * Body (all optional for the shipped app, REQUIRED reason for the website — see lib/accountDeletion.ts):
 *   { reason, details?, source? }
 * The reason is stored anonymously (AccountDeletionFeedback has no user id or phone) so it
 * survives the erasure as product feedback only.
 */
/** Whether this person may delete their own account right now (no money involved yet). */
async function deletionBlockFor(userId: string) {
  const [loans, lenderApplications, yubiReferrals] = await Promise.all([
    prisma.loan.findMany({ where: { userId }, select: { status: true } }),
    prisma.lenderApplication.findMany({ where: { application: { userId } }, select: { status: true } }),
    prisma.partnerReferral.findMany({ where: { userId }, select: { lastStatus: true } }),
  ]);
  return deletionBlock({ loans, lenderApplications, yubiReferrals });
}

/** GET /users/me/deletion-check: lets the website/app say "you can't delete" before the person fills the form. */
usersRouter.get('/me/deletion-check', ah(async (req, res) => {
  const reason = await deletionBlockFor(req.user!.sub);
  res.json({ allowed: !reason, reason, message: reason ? DELETION_BLOCK_MESSAGE[reason] : null });
}));

usersRouter.delete('/me', ah(async (req, res) => {
  const userId = req.user!.sub;
  const parsed = parseDeletionFeedback(req.body);
  if (!parsed.ok) return fail(res, 400, parsed.message);

  // Owner, 2026-12-10: no self-deletion once a loan is approved (agreement stage) or disbursed, or a loan is still open.
  const blocked = await deletionBlockFor(userId);
  if (blocked) {
    log.warn('account deletion refused', { userId, reason: blocked });
    return res.status(DELETION_BLOCKED_STATUS).json({ error: DELETION_BLOCK_MESSAGE[blocked], code: 'deletion_blocked', reason: blocked });
  }

  // Read these BEFORE the delete — they are gone afterwards.
  const [application, activeLoan] = await Promise.all([
    prisma.loanApplication.findFirst({ where: { userId }, select: { id: true } }),
    prisma.loan.findFirst({ where: { userId, status: { not: 'closed' } }, select: { id: true } }), // active or defaulted
  ]);

  // Right to erasure (DPDP): deleting the User cascades its relational children
  // (applications → offers → lender applications, loans, kyc, consents, tokens).
  // The partner-lead models are plain-FK (no relation, no cascade), and the CRM
  // side (Customer → journey events, calls, conversation summaries, campaign
  // contacts, outbound requests, message log, leads) is linked by phone / a plain
  // userId — delete all of it explicitly first, the same set the admin erasure removes.
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
  const customers = await prisma.customer.findMany({
    where: { OR: [{ userId }, ...(me?.phone ? [{ phone: me.phone }] : [])] },
    select: { id: true },
  });
  // Deleted-account backup (owner, 2026-12-10): a sealed copy is saved FIRST in the same transaction, so
  // no copy = no delete. Super admins read it in Admin -> Deleted accounts.
  const backup = await prepareDeletionBackup(
    { userId, customerIds: customers.map(c => c.id), phone: me?.phone },
    { source: parsed.value?.source ?? 'app', reasonCode: parsed.value?.reasonCode ?? null, reasonDetails: parsed.value?.details ?? null },
  );
  await prisma.$transaction([
    backup.create,
    ...(parsed.value
      ? [prisma.accountDeletionFeedback.create({
          data: { ...parsed.value, hadApplication: !!application, hadActiveLoan: !!activeLoan },
        })]
      : []),
    ...crmErasureOps({ customerIds: customers.map(c => c.id), phone: me?.phone, userId }),
    prisma.partnerReferral.deleteMany({ where: { userId } }), // Yubi
    prisma.revasureLead.deleteMany({ where: { userId } }),    // Revasure
    prisma.user.delete({ where: { id: userId } }),
  ]);
  log.warn('account deleted (incl. partner leads)', { userId, reason: parsed.value?.reasonCode ?? null, source: parsed.value?.source ?? 'app' });
  res.json({ ok: true });
}));
