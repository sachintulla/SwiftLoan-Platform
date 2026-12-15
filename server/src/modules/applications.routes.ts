import { Router } from 'express';
import { Prisma, type ApplicationStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { ah, HttpError } from '../middleware/error.js';
import { makeRef, makeRefs, withFreshRef } from '../utils/ref.js';
import { classifyAurixOutcome } from '../lib/aurixOutcome.js';
import { getLenderOfferProvider, takeAurixDebug, fetchAurixLeads, generateAurixTokenFromEnv, aurixProductType, aurixTokenForPartner, type RawLenderOffer } from '../lib/lenderOffers.js';
import { isAurixPartnerUrl, withAurixAuthToken } from '../lib/aurixHandoff.js';
import { mapFlatStatus, advancesStatus, internalStatusFor } from './aurixWebhook.routes.js';
import { trackJourney, JOURNEY_EVENTS } from '../lib/journey.js';
import { surfaceOf } from '../lib/surface.js';
import { sendOffersNotice } from '../lib/offersNotice.js';
import { callNoOffersNow } from '../lib/appDropoff.js';
import { kickoffRedirect, ensureRedirectUrl, yubiEnabled, markReferralApplied, getReferralStatus } from '../lib/yubiReferral.js';
import { createRevasureLead } from '../lib/revasureLead.js';
import { revasureSearchStatus, startRevasureOfferSearch } from '../lib/revasureOfferSearch.js';
import { AmountStepError, amountStepInfo, submitRevasureAmount } from '../lib/revasureAmount.js';
import { revasureFirst, REVASURE_OFFER_TYPE } from '../lib/revasureOffers.js';
import { offersInputSignature, pickReusable, reuseWindowMs, shouldReuseApplication } from '../lib/offersReuse.js';
import { loadPan, panFingerprint, applicationPanData } from '../lib/storedPan.js';
import { panHash } from '../lib/pii.js';
import { copyOffersFrom, storedOffers } from '../lib/offersReuseDb.js';
import { scoped } from '../lib/log.js';
import { isReviewPhone, reviewOffers } from '../lib/reviewLogin.js';
import { keptOffersFor, saveKeptOffers, keptOffersDelayMs } from '../lib/keptOffers.js';

const log = scoped('applications');

export const applicationsRouter = Router();
applicationsRouter.use(requireAuth);

// Real PAN structure, not just "10 characters" — the 4th character is a real
// holder-type code (P=Individual, C=Company, H=HUF, A=AOP, B=BOI,
// G=Government, J=Artificial Judicial Person, L=Local Authority, F=Firm,
// T=Trust), so this also rejects obvious placeholders like "AAAAAAAAAA" that
// a bare length check let through. Mirrors the app's own basicpan.tsx check.
const PAN_HOLDER_CODES = 'ABCFGHJLPT';
const panSchema = z
  .string()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'panNumber must be a valid PAN (e.g. AAAPL1234C)')
  .refine(p => PAN_HOLDER_CODES.includes(p[3]), 'panNumber must be a valid PAN (e.g. AAAPL1234C)');

/** Create a loan application (Step 1 — "Tell us about yourself"). */
applicationsRouter.post('/',
  validate(z.object({
    loanType: z.enum(['personal', 'business', 'home', 'education', 'vehicle']).default('personal'),
    amount: z.number().int().min(25000).max(1500000),
    tenureMonths: z.number().int().min(6).max(72).default(12),
    purpose: z.string().max(200).optional(),
    employment: z.enum(['salaried', 'self_employed', 'business_owner', 'gig_worker', 'student', 'retired', 'other']).optional(),
    monthlyIncome: z.number().int().min(0).max(999_999_999).optional(),
    residenceType: z.enum(['own', 'rented', 'family', 'company']).optional(),
  })),
  ah(async (req, res) => {
    const userId = req.user!.sub;
    // Same details as the latest application → hand that one back, never a new row (lib/offersReuse.ts shouldReuseApplication).
    // A loan that was paid out is never reused.
    const latest = await prisma.loanApplication.findFirst({ where: { userId, loan: null }, orderBy: { createdAt: 'desc' } });
    if (latest) {
      const profile = await prisma.user.findUnique({ where: { id: userId } });
      const signatureNow = offersInputSignature({ ...profile, panFp: await panFingerprint(userId) }, { ...latest, ...req.body });
      if (shouldReuseApplication(latest, req.body, signatureNow)) {
        log.info('application reused, details unchanged', { userId, applicationId: latest.id, ref: latest.ref });
        res.status(200).json({ application: latest, reused: true });
        return;
      }
    }
    const app = await withFreshRef(() => prisma.loanApplication.create({
      data: { ...req.body, ref: makeRef(), userId, status: 'draft' },
    }));
    log.info('application created', { userId: req.user!.sub, applicationId: app.id, ref: app.ref, amount: app.amount });
    res.status(201).json({ application: app });
  }));

/** List the user's applications. */
applicationsRouter.get('/', ah(async (req, res) => {
  const apps = await prisma.loanApplication.findMany({
    where: { userId: req.user!.sub },
    orderBy: { createdAt: 'desc' },
    include: { offers: true, loan: true, lenderApplications: { orderBy: { appliedAt: 'desc' } } },
  });
  // Surface Yubi/YMPL alt-offer applications (where the applicant tapped Proceed)
  // as their own entries in My Loans. PartnerReferral has no Prisma relation to
  // LoanApplication (plain FK), so attach by applicationId.
  const appliedReferrals = await prisma.partnerReferral.findMany({
    where: { userId: req.user!.sub, appliedAt: { not: null } },
    orderBy: { appliedAt: 'desc' },
  });
  const byApp = new Map<string, typeof appliedReferrals>();
  for (const r of appliedReferrals) {
    const list = byApp.get(r.applicationId) ?? [];
    list.push(r);
    byApp.set(r.applicationId, list);
  }
  // Revasure offers are listed first (lib/revasureOffers.ts revasureFirst).
  const withReferrals = apps.map(a => ({ ...a, offers: revasureFirst(a.offers), partnerReferrals: byApp.get(a.id) ?? [] }));
  res.json({ applications: withReferrals });
}));

/** Get one application with offers + loan. */
applicationsRouter.get('/:id', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  // Read the search status BEFORE the offers: read after, a search finishing in between would report
  // "done" next to an offer list from before its last save, and the screens would stop checking too early.
  const revasureOffers = revasureSearchStatus(app.id);
  const full = await prisma.loanApplication.findUnique({
    where: { id: app.id },
    include: { offers: { include: { partner: true, emiOptions: true }, orderBy: { apr: 'asc' } }, loan: true, kyc: true, lenderApplications: { orderBy: { appliedAt: 'desc' } } },
  });
  // revasureOffers.state === 'searching' tells the screens to check again in a few seconds.
  res.json({ application: full ? { ...full, offers: revasureFirst(full.offers) } : full, revasureOffers });
}));

/**
 * Pull the lender's live status via Aurix's Fetch Lead API (v1.1). UAT only
 * for now (see fetchAurixLeads) — the app's "Refresh status" button calls
 * this instead of just re-reading our own DB-backed state.
 *
 * Sends every identifier we know (Lead ID = LoanApplication.leadId,
 * PartnerCustomerId = userId, OfferCode = the matched Offer's offerCode) —
 * the doc allows multiple identifiers for a single record. Status extraction
 * from the response is best-effort: KFT's `data:[{...}]` record shape isn't
 * documented, so this tries a handful of likely field names and otherwise
 * leaves current status untouched (never regresses, mirrors the webhook's
 * own forward-only guard).
 */
applicationsRouter.post('/:id/refresh-status', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  const full = await prisma.loanApplication.findUnique({
    where: { id: app.id },
    include: { offers: true, lenderApplications: true },
  });
  if (!full) throw new HttpError(404, 'Application not found');
  const user = await prisma.user.findUnique({ where: { id: full.userId } });
  if (!user) throw new HttpError(404, 'User not found');

  const la = full.lenderApplications.find(x => x.id === req.body?.lenderApplicationId) ?? null;
  const offer = full.offers.find(o => o.id === (la?.offerId ?? req.body?.offerId)) ?? null;

  // Everything from here down is a live third-party call — a validation
  // quirk on Aurix's end, an expired-token round-trip failing, or a
  // transient outage must not turn "check for an update" into a hard 500 for
  // the applicant. Degrade to "still shows whatever we already knew", the
  // same forward-only philosophy the webhook and prequalify's per-partner
  // loop already use elsewhere in this file.
  let record: Record<string, unknown> | null = null;
  let mappedStatus: ApplicationStatus | null = null;
  let refreshError: string | undefined;
  try {
    let token = user.aurixToken ?? '';
    const expired = !user.aurixTokenExpiresAt || user.aurixTokenExpiresAt.getTime() < Date.now();
    if (!token || expired) {
      token = await generateAurixTokenFromEnv(full.userId, user.phone);
      await prisma.user.update({
        where: { id: user.id },
        data: { aurixToken: token, aurixTokenExpiresAt: new Date(Date.now() + 30 * 60_000) },
      }).catch(() => {});
    }

    const result = await fetchAurixLeads(
      { partnerCustomerId: full.userId, applicationId: full.leadId, offerCode: offer?.offerCode, productType: aurixProductType(full.loanType) },
      token,
    );
    record = result.records[0] ?? null;
    if (record) {
      for (const key of ['status', 'Status', 'applicationStatus', 'ApplicationStatus', 'loanStatus', 'LoanStatus', 'leadStatus', 'LeadStatus']) {
        const v = (record as Record<string, unknown>)[key];
        if (typeof v === 'string' && v.trim()) { mappedStatus = mapFlatStatus(v); if (mappedStatus) break; }
      }
    }
  } catch (e) {
    refreshError = (e as Error)?.message || 'Could not reach the lender right now.';
    log.warn('refresh-status: lender call failed, returning last known status', { applicationId: full.id, error: refreshError });
  }
  log.info('refresh-status', {
    applicationId: full.id, userId: full.userId, leadId: full.leadId, offerCode: offer?.offerCode,
    hasRecord: !!record, mappedStatus, refreshError,
  });

  if (mappedStatus && advancesStatus(full.status, mappedStatus)) {
    await prisma.loanApplication.update({ where: { id: full.id }, data: { status: mappedStatus } });
    if (offer && advancesStatus(offer.lenderStatus, mappedStatus)) {
      await prisma.offer.update({ where: { id: offer.id }, data: { lenderStatus: mappedStatus } });
    }
    if (la && advancesStatus(la.status, mappedStatus)) {
      // Keep the app-side badge in step with what the lender now reports (see internalStatusFor).
      const internal = la.internalStatus === 'just_applied' ? internalStatusFor(mappedStatus) : null;
      await prisma.lenderApplication.update({ where: { id: la.id }, data: { status: mappedStatus, ...(internal ? { internalStatus: internal } : {}) } });
    }
  }
  // Status already moved on earlier but the badge never followed — heal it.
  if (la && la.internalStatus === 'just_applied' && internalStatusFor(la.status) && !(mappedStatus && advancesStatus(la.status, mappedStatus))) {
    await prisma.lenderApplication.update({ where: { id: la.id }, data: { internalStatus: internalStatusFor(la.status)! } });
  }

  const refreshed = await prisma.loanApplication.findUnique({
    where: { id: full.id },
    include: { offers: { include: { partner: true, emiOptions: true }, orderBy: { apr: 'asc' } }, loan: true, kyc: true, lenderApplications: { orderBy: { appliedAt: 'desc' } } },
  });
  res.json({ application: refreshed, aurixRaw: record, refreshError });
}));

/** Update details / attach PAN (Step 2). */
applicationsRouter.patch('/:id',
  validate(z.object({
    amount: z.number().int().min(25000).max(1500000).optional(),
    tenureMonths: z.number().int().min(6).max(72).optional(),
    panNumber: panSchema.optional(),
    // The website never holds the PAN after verifying it: this asks the server to attach the user's own
    // (encrypted) PAN to the application instead.
    usePanOnFile: z.boolean().optional(),
  })),
  ah(async (req, res) => {
    await owned(req.user!.sub, req.params.id);
    // The PAN is never stored as sent: it goes into the encrypted column (lib/storedPan.ts).
    const { panNumber: sentPan, usePanOnFile, ...rest } = req.body as { panNumber?: string; usePanOnFile?: boolean; amount?: number; tenureMonths?: number };
    let panNumber = sentPan || (usePanOnFile ? await loadPan(req.user!.sub) : '');
    // A reused application (same details, see POST /) that already holds this PAN and has moved past "PAN pending" is
    // left as it is: re-attaching the same PAN must not send it back to pan_pending.
    const current = await prisma.loanApplication.findUnique({ where: { id: req.params.id }, select: { status: true } });
    if (panNumber && current && !['draft', 'pan_pending'].includes(current.status)
      && (await panFingerprint(req.user!.sub, req.params.id)) === panHash(panNumber)) panNumber = '';
    const app = await prisma.loanApplication.update({
      where: { id: req.params.id },
      data: { ...rest, ...(panNumber ? { ...applicationPanData(panNumber), status: 'pan_pending' as const } : {}) },
    });
    res.json({ application: app });
  }));

/** Pre-qualify: soft-pull + generate ranked partner offers (finding → offers). */
applicationsRouter.post('/:id/prequalify', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  const partners = await prisma.lenderPartner.findMany({ where: { active: true }, take: 3, orderBy: { baseApr: 'asc' } });
  if (partners.length === 0) throw new HttpError(503, 'No lending partners configured — run the seed script');

  // Alternative-offers facility (Yubi/YMPL). The offer API is the right moment:
  // the funnel has now collected the applicant's name, email and pincode that
  // YMPL requires. Runs Create Referral → Auth Token in sequence (see
  // ensureRedirectUrl) in PARALLEL with Aurix eligibility, pre-warming the
  // redirect URL so the "Alternative offers" tile opens instantly. Fire-and-
  // forget — independent of the Aurix result below; the on-tap endpoint re-mints
  // a fresh URL anyway (the token is short-lived, ~90s).
  // App-store reviewer account is sandboxed: sample offers, no partner call of any kind.
  const phone = (await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { phone: true } }))?.phone ?? '';
  const reviewer = isReviewPhone(phone);
  // A test number set to "keep the first real offers" (Admin → Test numbers, lib/keptOffers.ts): once it holds saved
  // offers, every check shows those and NO lender partner is asked again (each ask is a real credit enquiry).
  const kept = reviewer ? null : await keptOffersFor(phone);
  const useKept = !!kept && kept.offers.length > 0;
  if (!reviewer && !useKept) kickoffRedirect(app.id, req.user!.sub);

  // Revasure (third lender group) — a single Create-Lead POST, fired in PARALLEL
  // with the Aurix eligibility calls below. We DON'T await it here; we start the
  // promise now and await it just before the response, so it overlaps the slow
  // partner calls and adds little/no latency. Its result is recorded
  // (RevasureLead → admin dashboard) and returned to the app for a debug alert.
  const clientIp = ((req.headers['x-forwarded-for'] as string) || req.ip || '').toString();
  const revasurePromise = reviewer || useKept ? Promise.resolve(null) : createRevasureLead(app.id, req.user!.sub, clientIp).then((r) => {
    // Revasure's lenders are asked in the background (~30-75 s); their offers are saved as Offer rows
    // and the screens pick them up through GET /:id (`revasureOffers.state`). Never awaited here.
    startRevasureOfferSearch(app.id, req.user!.sub, r);
    return r;
  });

  // Only ask the lender again when the applicant has CHANGED something. Identical
  // details → identical offers, so reuse what we already hold (this application's own,
  // or a recent one of the same user's fetched with the same details) and skip the
  // paid lender call. A technical failure is never stored, so it can always be retried.
  const profile = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  // A keyed hash of the PAN stands in for the PAN itself in the fingerprint — the PAN never enters it.
  const signature = offersInputSignature({ ...profile, panFp: await panFingerprint(req.user!.sub, app.id) }, app);
  const siblings = await prisma.loanApplication.findMany({
    where: { userId: req.user!.sub, offersSignature: signature },
    select: { id: true, offersSignature: true, offersFetchedAt: true },
    orderBy: { offersFetchedAt: 'desc' },
    take: 10,
  });
  const reusable = reviewer || useKept ? null : pickReusable(siblings, app.id, signature, Date.now(), reuseWindowMs());
  if (reusable) {
    const offers = reusable.id === app.id ? await storedOffers(app.id) : await copyOffersFrom(app, reusable.id);
    if (offers) {
      if (reusable.id === app.id && offers.length > 0 && ['draft', 'pan_pending', 'prequalifying'].includes(app.status)) {
        await prisma.loanApplication.update({ where: { id: app.id }, data: { status: 'offers_ready', prequalifyReason: null } });
      }
      log.info('prequalify reused stored offers — details unchanged, lender not called', {
        applicationId: app.id, from: reusable.id, offerCount: offers.length,
      });
      // Still no offers with the same details: the no-offers call (if this person's run has not had it yet), fire-and-forget.
      if (offers.length === 0) void callNoOffersNow(req.user!.sub);
      const revasureReused = await revasurePromise.catch(() => null);
      res.json({ offers: revasureFirst(offers), reason: offers.length === 0 ? (app.prequalifyReason ?? 'not_eligible') : null, revasure: revasureReused, revasureOffers: revasureSearchStatus(app.id), reused: true });
      return;
    }
  }

  // Gather offers across partners. A provider whose single API call returns
  // many offers (Aurix → one per real lender) uses getOffers; others yield a
  // single offer. A partner that fails (provider down, no eligibility, a
  // validation reject from the real BRE) is skipped rather than failing the
  // whole run — we saw exactly this from Aurix's UAT ("No data found", "PAN
  // verification failed", etc.).
  const pending: Array<{ partner: (typeof partners)[number]; raw: RawLenderOffer }> = [];
  if (reviewer) {
    reviewOffers(app.amount, app.tenureMonths).forEach((raw, i) => pending.push({ partner: partners[i % partners.length], raw }));
  }
  if (useKept && kept) {
    // The saved lender answer, attached to the same lender partners. A short wait so the app's "finding offers"
    // step is seen, as it is on a real check.
    await new Promise((r) => setTimeout(r, keptOffersDelayMs()));
    const byName = new Map(partners.map((p) => [p.name, p]));
    for (const k of kept.offers) pending.push({ partner: byName.get(k.partnerName) ?? partners[0], raw: k.raw });
    log.info('prequalify used the offers kept for this test number, lender not called', { applicationId: app.id, offerCount: pending.length });
  }
  for (const p of reviewer || useKept ? [] : partners) {
    try {
      const provider = getLenderOfferProvider(p);
      const list = provider.getOffers ? await provider.getOffers(p, app) : [await provider.getOffer(p, app)];
      for (const raw of list) pending.push({ partner: p, raw });
    } catch (e) {
      log.warn('partner produced no offers', { applicationId: app.id, partner: p.name, error: (e as Error).message });
    }
  }

  // Recommend the single lowest-APR offer across everything (0/undefined APRs
  // never win).
  let bestIdx = -1;
  let bestApr = Infinity;
  pending.forEach((x, i) => { if (x.raw.apr > 0 && x.raw.apr < bestApr) { bestApr = x.raw.apr; bestIdx = i; } });
  if (bestIdx === -1 && pending.length) bestIdx = 0;

  // Delete-old + insert-new run as ONE transaction, immediately before the
  // response — not a bare deleteMany() up front (the old position, before the
  // slow Aurix/partner network calls above). Two prequalify calls close
  // together (a double-click, a retry, or — as actually happened once in dev
  // — React Strict Mode double-invoking this screen's effect) used to each
  // independently delete-then-insert, and a plain transaction around
  // delete+create does NOT fix this on its own: Postgres's DELETE only locks
  // rows that already exist at the time it runs, so a concurrent
  // transaction's INSERT of brand-new rows is never blocked by it — both
  // sides' 5 offers still landed (confirmed: still 10 after switching to a
  // bare $transaction([...]) array). The actual fix is a real serialization
  // point: SELECT ... FOR UPDATE on the parent LoanApplication row forces a
  // second concurrent prequalify for the SAME application to block until the
  // first one's delete+insert has fully committed, so its own delete
  // correctly sees and removes the first one's offers instead of racing past
  // them. Confirmed with two concurrent requests fired at the same
  // application: exactly 5 offers survive now, not 10.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "LoanApplication" WHERE id = ${app.id} FOR UPDATE`;
    // Refresh the offer set, but PRESERVE any offer the user has already applied
    // to. Mirrors the KFT Offers-API contract: once an offer is selected it stops
    // being returned on later calls, so a re-fetch must not wipe it —
    // `Offer.lenderApplications` is onDelete: Cascade, so deleting an applied
    // offer would silently drop the user's My Loans tracking. Only offers that
    // were never applied to are cleared.
    // Revasure offers are NOT cleared here: they are saved by their own background search
    // (lib/revasureOfferSearch.ts), which can finish before this point; wiping them left the
    // application with no Revasure offers although the search had reported "done".
    await tx.offer.deleteMany({
      // ("not Revasure" spelled with OR: a plain NOT would skip offers whose type is empty.)
      where: { applicationId: app.id, applied: false, lenderApplications: { none: {} }, OR: [{ offerType: null }, { offerType: { not: REVASURE_OFFER_TYPE } }] },
    });
    const rows = [];
    for (const [i, { partner: p, raw }] of pending.entries()) {
      // Offer row's amount/apr/emi/tenureMonths stay a denormalized copy of
      // the recommended tenure option so /handoff keeps reading those scalars.
      const recommendedOption = raw.emiOptions.find(o => o.recommended) ?? raw.emiOptions[0];
      rows.push(await tx.offer.create({
        data: {
          applicationId: app.id,
          partnerId: p.id,
          amount: raw.amount,
          apr: raw.apr,
          emi: recommendedOption?.monthlyEmi ?? 0,
          tenureMonths: recommendedOption?.tenureMonths ?? app.tenureMonths,
          processingFee: raw.processingFeeAmount,
          processingFeeAmount: raw.processingFeeAmount,
          gstOnProcessingFee: raw.gstOnProcessingFee,
          netDisbursalAmount: raw.netDisbursalAmount,
          badgeText: raw.badgeText ?? p.tagline,
          tag: p.tagline,
          recommended: i === bestIdx,
          // Aurix passthrough — persisted for the later tile step; harmless
          // nulls for the mock provider.
          offerCode: raw.offerCode ?? null,
          offerType: raw.offerType ?? null,
          roi: raw.roi ?? null,
          offerLikelihood: raw.offerLikelihood ?? null,
          redirectionUrl: raw.redirectionUrl ?? null,
          lenderName: raw.lenderName ?? null,
          lenderLogoUrl: raw.lenderLogoUrl ?? null,
          externalPartnerId: raw.externalPartnerId ?? null,
          ...(raw.rawOffer !== undefined ? { rawOffer: raw.rawOffer as Prisma.InputJsonValue } : {}),
          emiOptions: raw.emiOptions.length ? { create: raw.emiOptions } : undefined,
        },
        include: { emiOptions: true, partner: true },
      }));
    }
    return rows;
  });
  // "offers_ready" must mean real offers exist — it used to be set
  // unconditionally the moment this call finished, whether `created` held 3
  // offers or 0. Every downstream reader (the admin dashboard's stage
  // tracking, and the voice agent's api_context/userContext) trusts this
  // field over the actual offers array, so a wrongly-"ready" status doesn't
  // just look odd in the UI — it actively tells the agent offers exist when
  // none do, and it never proactively suggests applying because the data
  // says there's nothing to suggest.
  //
  // Zero offers is NOT always a technical failure. AurixOfferProvider.getOffers
  // returns [] (no throw) when Aurix's own eligible_offers call succeeds
  // (HTTP 200, Meta.Success: true) but its business decision is "not
  // eligible" — confirmed live, e.g. Meta.Message "...does not meet the
  // eligibility criteria of our available lending partners." That's a real,
  // informative lender decline, not an outage, and showing it as 'failed'
  // told the applicant something broke when nothing did. Only an actual
  // thrown error (network/HTTP failure, missing config) should read as
  // 'failed'; a clean success with zero offers reads as 'rejected'.
  // First real answer for a "keep offers" test number: save it for every later check.
  if (kept && !useKept && pending.length > 0) await saveKeptOffers(kept.id, pending);
  const aurixDebug = takeAurixDebug(app.id) as { httpStatus?: number; response?: any } | null;
  // What the zero-offer reply means (lib/aurixOutcome.ts). The applicant only ever gets a reason CODE
  // (the website renders our own copy for it) — the lender's wording goes to the log, never the UI.
  // A real refusal is 'rejected'; a duplicate number is not a decline ('failed'); a technical fault
  // is 'failed' with the generic retry prompt.
  const outcome = created.length === 0 ? classifyAurixOutcome(aurixDebug) : null;
  const aurixSucceededWithNoOffers = outcome?.kind === 'decision';
  const prequalifyReason = outcome ? outcome.reason : null;
  await prisma.loanApplication.update({
    where: { id: app.id },
    data: {
      status: created.length > 0 ? 'offers_ready' : outcome?.kind === 'decision' ? 'rejected' : 'failed',
      prequalifyReason,
      // Remember what the lender was asked, so the same details don't trigger another call.
      // Anything but a definite decline stays retryable and is NOT remembered.
      ...(created.length > 0 || (outcome?.kind === 'decision' && outcome.remember) ? { offersSignature: signature, offersFetchedAt: new Date() } : {}),
    },
  });

  // WS5: eligibility genuinely finished here (server-side truth). The client
  // previously only recorded "arrived at the offers screen", which is not the
  // same thing and misses everyone who never got that far.
  trackJourney(
    { userId: req.user!.sub },
    {
      channel: surfaceOf(req),
      name: JOURNEY_EVENTS.ELIGIBILITY_COMPLETED,
      metadata: { applicationId: app.id, offerCount: created.length },
    },
  ).catch(() => {});

  // Nobody should be left wondering whether offers arrived. A check that ends with none
  // is recorded as its own event (visible in the admin timeline and usable by stall
  // rules) and, when an admin has switched it on, the customer is sent a WhatsApp saying
  // so. Fire-and-forget: neither step can fail or slow the eligibility response.
  if (created.length === 0) {
    trackJourney(
      { userId: req.user!.sub },
      {
        channel: surfaceOf(req),
        name: JOURNEY_EVENTS.OFFERS_NOT_RECEIVED,
        metadata: { applicationId: app.id, offerCount: 0, reason: prequalifyReason ?? 'unknown' },
      },
    ).catch(() => {});
    void sendOffersNotice({ applicationId: app.id, userId: req.user!.sub, reason: prequalifyReason });
    // Ruby rings them now (owner, 6 Nov 2026), not on the next minute job. A technical failure is not "no offers" and gets no call
    // (the drop-off rules decide from the stored result). Fire-and-forget: never slows or fails the response.
    void callNoOffersNow(req.user!.sub);
  }

  if (outcome?.lenderMessage) log.info('prequalify lender message (not shown to applicant)', { applicationId: app.id, reason: outcome.reason, lenderMessage: outcome.lenderMessage });
  log.info('prequalified', { applicationId: app.id, userId: req.user!.sub, offerCount: created.length, partnersAttempted: partners.length, aurixSucceededWithNoOffers, outcome: outcome?.kind ?? 'offers' });
  // Revasure lead result (started in parallel above) — await now so its outcome
  // rides back in this response for the app's temporary debug alert.
  const revasure = await revasurePromise.catch(() => null);

  // `reason` is a code ('not_eligible' | 'duplicate' | 'technical'), never lender wording — the clients
  // render their own copy for it. The raw lender response stays on the server.
  res.json({ offers: created, reason: outcome?.reason ?? null, revasure, revasureOffers: revasureSearchStatus(app.id) });
}));

/**
 * Alternative-offers facility (Yubi/YMPL) — called when the applicant taps the
 * "Alternative offers" / "More offers" tile. Ensures the referral exists and
 * mints a FRESH redirect URL (tokens are short-lived), returned for the app to
 * open in its in-app WebView. Always 200 with `available`: the tile degrades
 * gracefully (a toast) rather than erroring when YMPL is down or disabled.
 */
applicationsRouter.post('/:id/alt-offer', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  if (!yubiEnabled()) {
    res.json({ altOffer: { available: false, provider: 'ympl', status: 'disabled', redirectUrl: null } });
    return;
  }
  const { redirectUrl, status } = await ensureRedirectUrl(app.id, req.user!.sub, { onTap: true });
  // Return the applicant's own verified PAN so the WebView can prefill the one
  // remaining data field on YMPL's hosted journey (the only field not already
  // populated by our referral). Data-only — the app never auto-accepts the
  // consent or submits; that stays the user's explicit action.
  // Hand the WebView the details the funnel already collected — the SAME source
  // the Aurix offers payload reads (application.panNumber || user.panNumber, and
  // the user profile) — so YMPL's hosted journey needs no re-typing. Data-only:
  // used to prefill form fields, never to accept consent or submit.
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  const prefill = {
    pan: (await loadPan(req.user!.sub, app.id)) || null, // decrypted in memory for this response only
    firstName: user?.firstName || null,
    middleName: null as string | null,
    lastName: user?.lastName || null,
    fullName: user?.fullName || null,
    dob: user?.dob ? user.dob.toISOString().slice(0, 10) : null,
    gender: user?.gender || null,
    email: user?.email || null,
    mobile: user?.phone ? user.phone.replace(/\D/g, '').slice(-10) : null,
    pincode: user?.pincode || null,
    addressLine1: user?.addressLine1 || null,
    addressLine2: user?.addressLine2 || null,
    city: user?.city || null,
    state: user?.state || null,
    employmentType: user?.employment || null,
    companyName: user?.company || null,
    monthlyIncome: user?.monthlyIncome ?? null,
    loanAmount: app.amount ?? null,
  };
  // Whether this referral already has offers generated — if so the hosted
  // journey resumes straight to its offers page (auto-advancing past DOB etc.),
  // so the app keeps its branded loader up until offers show, hiding the flash.
  const { journeyStatus } = await getReferralStatus(app.id, req.user!.sub).catch(() => ({ journeyStatus: null as string | null }));
  const resumeToOffers = /OFFER|APPROV|DISBURS|SANCTION|SELECT|COMPLETE/i.test(String(journeyStatus || ''));
  res.json({
    altOffer: {
      available: !!redirectUrl,
      provider: 'ympl',
      status,
      redirectUrl,
      pan: prefill.pan, // kept for back-compat
      prefill,
      journeyStatus: journeyStatus ?? null,
      resumeToOffers,
    },
  });
}));

/**
 * Alternative-offers facility (Yubi/YMPL) — the applicant tapped "Proceed" on
 * YMPL's offers page (detected in the in-app WebView). Stamps the referral as
 * applied so it surfaces in My Loans with its date/time. Optional `lender` is
 * the one they proceeded with.
 */
applicationsRouter.post('/:id/alt-offer/applied',
  validate(z.object({ lender: z.string().max(120).optional() })),
  ah(async (req, res) => {
    const app = await owned(req.user!.sub, req.params.id);
    const ref = await markReferralApplied(app.id, req.user!.sub, req.body.lender ?? null);
    res.json({ applied: !!ref, appliedAt: ref?.appliedAt ?? null, lender: ref?.appliedLender ?? null });
  }));

/** List offers for an application. */
applicationsRouter.get('/:id/offers', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  const revasureOffers = revasureSearchStatus(app.id); // before the offers are read (see GET /:id)
  const offers = await prisma.offer.findMany({ where: { applicationId: app.id }, include: { partner: true, emiOptions: true }, orderBy: { apr: 'asc' } });
    // The app records "offers viewed" when its Offers screen opens; the website records it here, once per application.
  if (surfaceOf(req) === 'website' && offers.length > 0) {
    void (async () => {
      const seen = await prisma.journeyEvent.findFirst({
        where: { name: JOURNEY_EVENTS.OFFER_VIEWED, customer: { userId: req.user!.sub }, metadata: { path: ['applicationId'], equals: app.id } },
        select: { id: true },
      });
      if (!seen) await trackJourney({ userId: req.user!.sub }, { channel: 'website', name: JOURNEY_EVENTS.OFFER_VIEWED, metadata: { applicationId: app.id, offerCount: offers.length } });
    })().catch(() => {});
  }
  res.json({ offers: revasureFirst(offers), revasureOffers });
}));

/**
 * Revasure (AryseFin ONDC) offers: is the lender waiting for the customer to choose a loan amount?
 * { needsAmount, min, max, step }. The app shows its own amount screen when it is (lib/revasureAmount.ts).
 */
applicationsRouter.get('/:id/offers/:offerId/revasure-amount', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  const offer = await prisma.offer.findFirst({ where: { id: req.params.offerId, applicationId: app.id } });
  if (!offer) throw new HttpError(404, 'Offer not found');
  res.json(await amountStepInfo(offer));
}));

/** Send the chosen amount to the Revasure lender; returns the lender's updated offer. Takes ~10-30 s. */
applicationsRouter.post('/:id/offers/:offerId/revasure-amount',
  validate(z.object({ amount: z.number().int().positive() })),
  ah(async (req, res) => {
    const app = await owned(req.user!.sub, req.params.id);
    const offer = await prisma.offer.findFirst({ where: { id: req.params.offerId, applicationId: app.id } });
    if (!offer) throw new HttpError(404, 'Offer not found');
    const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { phone: true } });
    const mobile = (user?.phone || '').replace(/\D/g, '').slice(-10);
    try {
      await submitRevasureAmount(offer, req.body.amount, mobile);
    } catch (e) {
      if (e instanceof AmountStepError) {
        res.status(e.code === 'invalid_amount' ? 400 : e.code === 'not_needed' ? 409 : 502).json({ error: e.message, code: e.code });
        return;
      }
      throw e;
    }
    const updated = await prisma.offer.findUnique({ where: { id: offer.id }, include: { partner: true, emiOptions: true } });
    res.json({ offer: updated });
  }));

/** Select an offer (Step 3 → 4) — optionally the specific tenure the user picked. */
applicationsRouter.post('/:id/offers/:offerId/select',
  validate(z.object({ emiOptionId: z.string().uuid().optional() })),
  ah(async (req, res) => {
    const app = await owned(req.user!.sub, req.params.id);
    await prisma.offer.updateMany({ where: { applicationId: app.id }, data: { selected: false } });

    // If the user picked a specific tenure option, that becomes the Offer's
    // headline amount/emi/tenure — /handoff reads those scalars directly.
    let tenureOverride: { emi: number; tenureMonths: number } | undefined;
    if (req.body.emiOptionId) {
      const option = await prisma.offerEmiOption.findFirst({ where: { id: req.body.emiOptionId, offerId: req.params.offerId } });
      if (!option) throw new HttpError(404, 'EMI option not found for this offer');
      tenureOverride = { emi: option.monthlyEmi, tenureMonths: option.tenureMonths };
    }

    const offer = await prisma.offer.update({ where: { id: req.params.offerId }, data: { selected: true, ...tenureOverride } });
    // NOTE: we do NOT move the application to 'handoff' here. 'handoff' is a lender-reported
    // stage (Aurix webhook), not something a tap on our side can claim.

    // WS5: the real selection, with which offer — the screen-arrival proxy the
    // client used could not say which lender or rate was chosen.
    trackJourney(
      { userId: req.user!.sub },
      {
        channel: surfaceOf(req),
        name: JOURNEY_EVENTS.OFFER_SELECTED,
        metadata: {
          applicationId: app.id,
          offerId: offer.id,
          apr: offer.apr,
          amount: offer.amount,
          tenureMonths: offer.tenureMonths,
        },
      },
    ).catch(() => {});

    log.info('offer selected', { applicationId: app.id, offerId: offer.id, apr: offer.apr, amount: offer.amount });
    res.json({ offer });
  }));

/**
 * Apply to a specific lender's offer. This marks the offer as a tracked
 * per-lender application (the Offer.id is its application id) and gives it its
 * own `lenderStatus`, independent of the parent application's eligibility
 * status. A user can apply to more than one lender on the same eligibility run;
 * each applied offer is tracked separately and shown as its own card in
 * My Loans. Idempotent — re-applying to the same lender just refreshes it and
 * returns the existing per-lender application.
 */
applicationsRouter.post('/:id/offers/:offerId/apply', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  const existing = await prisma.offer.findFirst({ where: { id: req.params.offerId, applicationId: app.id }, include: { partner: true } });
  if (!existing) throw new HttpError(404, 'Offer not found for this application');

  // Duplicate guard: a user may apply to the same lender more than once ONLY
  // with a DIFFERENT loan amount. Same lender + same amount is a duplicate — we
  // return the existing application instead of creating another, so the app can
  // send the user to that application's tracker. (Different-amount applications
  // to the same lender are allowed and each tracked separately.)
  const lenderKey = existing.lenderName ?? existing.partner?.name ?? null;
  const dupe = await prisma.lenderApplication.findFirst({
    where: {
      application: { userId: req.user!.sub },
      amount: existing.amount,
      ...(lenderKey ? { lenderName: lenderKey } : { offerId: existing.id }),
    },
    orderBy: { appliedAt: 'desc' },
  });
  if (dupe) {
    return res.json({
      duplicate: true,
      lenderApplication: dupe,
      lenderApplicationId: dupe.id,
      applicationId: dupe.applicationId,
      message: 'You’ve already applied to this lender for this amount.',
    });
  }

  // Each apply creates a NEW LenderApplication, so the same lender can be
  // applied to more than once (with a different amount) — each with its own
  // tracked status and My Loans card. We snapshot the offer economics because
  // they can change later.
  const lenderApp = await prisma.lenderApplication.create({
    data: {
      applicationId: app.id,
      offerId: existing.id,
      lenderName: existing.lenderName ?? existing.partner?.name ?? null,
      lenderLogoUrl: existing.lenderLogoUrl ?? existing.partner?.logoUrl ?? null,
      amount: existing.amount,
      apr: existing.apr,
      emi: existing.emi,
      tenureMonths: existing.tenureMonths,
      processingFeeAmount: existing.processingFeeAmount ?? 0,
      redirectionUrl: existing.redirectionUrl,
      // Tapped Apply — the lender hasn't reported anything yet. 'handoff' is reserved for the
      // lender's own report (webhook), so this stays 'offers_ready' ("in progress") until then.
      status: 'offers_ready',
    },
  });

  // `selected` still points at the offer being handed off (the native /handoff
  // path reads it); `applied` flags the offer as "has ≥1 application" for tiles.
  await prisma.offer.updateMany({ where: { applicationId: app.id }, data: { selected: false } });
  await prisma.offer.update({
    where: { id: existing.id },
    data: { selected: true, applied: true, appliedAt: existing.appliedAt ?? new Date(), lenderStatus: existing.lenderStatus ?? 'offers_ready' },
  }).catch(() => {});

  // The parent application is NOT nudged to 'handoff' here: only the lender's webhook advances it.

  trackJourney(
    { userId: req.user!.sub },
    {
      channel: surfaceOf(req),
      name: JOURNEY_EVENTS.OFFER_SELECTED,
      metadata: { applicationId: app.id, offerId: existing.id, lenderApplicationId: lenderApp.id, lenderName: lenderApp.lenderName, apr: lenderApp.apr, applied: true },
    },
  ).catch(() => {});

  // The link to open: for an Aurix offer, the customer's own X-Aurix-Token is added (`authtoken`), so Aurix's page
  // skips its mobile + OTP screen (they already verified with us). Only this response carries it — the stored links
  // stay plain. No token (Aurix unreachable, reviewer sandbox) = the plain link, i.e. Aurix's own OTP screen.
  let redirectionUrl = existing.redirectionUrl;
  if (existing.partner && isAurixPartnerUrl(redirectionUrl)) {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { id: true, phone: true, aurixToken: true, aurixTokenExpiresAt: true } });
      if (user && !isReviewPhone(user.phone ?? '')) redirectionUrl = withAurixAuthToken(redirectionUrl, await aurixTokenForPartner(existing.partner, user));
    } catch (e) {
      log.warn('aurix hand-off token unavailable — opening the plain link (Aurix will ask for OTP)', { applicationId: app.id, error: (e as Error).message });
    }
  }

  // lenderApplication.id is the per-application id the client now tracks.
  res.json({ lenderApplication: lenderApp, lenderApplicationId: lenderApp.id, redirectionUrl });
}));

/**
 * Record the app-side outcome of a lender application's web-flow hand-off. This
 * sets `internalStatus` (just_applied → success | failed | error) — the app's
 * OWN view of what happened in the lender web flow, shown as its own state in My
 * Loans. It does NOT touch the webhook-driven lender `status`, EXCEPT that a
 * failed/error outcome also marks the lender `status` 'failed' (the lender never
 * calls back for a client-side dead-end), while a `success` outcome leaves the
 * lender status alone (the lender still decides under_review/approved/…).
 * Never overrides a terminal outcome the lender already reported.
 */
async function recordLenderOutcome(
  userSub: string,
  applicationId: string,
  offerId: string,
  outcome: 'success' | 'failed' | 'error',
  reason: string | undefined,
  lenderApplicationId: string | undefined,
  res: import('express').Response,
) {
  const app = await owned(userSub, applicationId);
  const offer = await prisma.offer.findFirst({ where: { id: offerId, applicationId: app.id } });
  if (!offer) throw new HttpError(404, 'Offer not found for this application');
  // Target the specific lender application the client handed off (if it passed
  // its id), else the most recent one for this offer. Nothing to record if none
  // was created (user abandoned before applying).
  const target = lenderApplicationId
    ? await prisma.lenderApplication.findFirst({ where: { id: lenderApplicationId, applicationId: app.id } })
    : await prisma.lenderApplication.findFirst({ where: { offerId: offer.id, applicationId: app.id }, orderBy: { appliedAt: 'desc' } });
  if (!target) {
    return res.json({ unchanged: true, notApplied: true });
  }
  // Never override a terminal outcome the lender already reported.
  if (['approved', 'disbursed', 'rejected', 'closed'].includes(target.status)) {
    return res.json({ lenderApplication: target, unchanged: true });
  }
  const isBad = outcome === 'failed' || outcome === 'error';
  const cleanReason = reason?.slice(0, 500);
  const updated = await prisma.lenderApplication.update({
    where: { id: target.id },
    data: {
      internalStatus: outcome,
      // Only a bad outcome touches the lender status (client-side dead-end the
      // webhook won't report); success leaves it for the webhook to advance.
      ...(isBad ? { status: 'failed', failureReason: cleanReason || 'The lender web flow could not be completed.' } : {}),
    },
  });
  if (isBad) {
    trackJourney(
      { userId: userSub },
      { channel: 'app', name: JOURNEY_EVENTS.LOAN_REJECTED, metadata: { applicationId: app.id, offerId: offer.id, lenderApplicationId: updated.id, lenderName: updated.lenderName, failed: true, outcome, reason: cleanReason } },
    ).catch(() => {});
  }
  return res.json({ lenderApplication: updated });
}

/**
 * App-side outcome of the lender web flow: success | failed | error. Sets
 * `internalStatus` (and, for failed/error, the lender `status` to 'failed').
 */
applicationsRouter.post('/:id/offers/:offerId/outcome',
  validate(z.object({
    outcome: z.enum(['success', 'failed', 'error']),
    reason: z.string().max(500).optional(),
    lenderApplicationId: z.string().optional(),
  })),
  ah(async (req, res) => {
    await recordLenderOutcome(req.user!.sub, req.params.id, req.params.offerId, req.body.outcome, req.body.reason, req.body.lenderApplicationId, res);
  }));

/**
 * Back-compat alias: mark a per-lender application failed. Equivalent to
 * /outcome with outcome='failed'.
 */
applicationsRouter.post('/:id/offers/:offerId/fail',
  validate(z.object({ reason: z.string().max(500).optional(), lenderApplicationId: z.string().optional() })),
  ah(async (req, res) => {
    await recordLenderOutcome(req.user!.sub, req.params.id, req.params.offerId, 'failed', req.body.reason, req.body.lenderApplicationId, res);
  }));

/** Secure handoff → disburse: create the loan + repayment schedule. */
applicationsRouter.post('/:id/handoff', ah(async (req, res) => {
  const app = await owned(req.user!.sub, req.params.id);
  if (app.loan) throw new HttpError(409, 'Loan already created for this application');
  const offer = await prisma.offer.findFirst({ where: { applicationId: app.id, selected: true }, include: { partner: true } });
  if (!offer) throw new HttpError(400, 'Select an offer before handoff');

  const firstEmi = new Date(); firstEmi.setMonth(firstEmi.getMonth() + 1);
  const loan = await withFreshRef(() => prisma.loan.create({
    data: {
      ref: makeRef(), userId: req.user!.sub, applicationId: app.id,
      partnerName: offer.partner.name, principal: offer.amount, apr: offer.apr,
      tenureMonths: offer.tenureMonths, emiAmount: offer.emi, outstanding: offer.amount,
      firstEmiDate: firstEmi, status: 'active',
    },
  }));
  // Generate the repayment schedule (references all different, and drawn again if one is already taken).
  await withFreshRef(() => {
    const refs = makeRefs(offer.tenureMonths, 'PAY');
    const rows = refs.map((ref, i) => {
      const due = new Date(firstEmi); due.setMonth(due.getMonth() + i);
      return { loanId: loan.id, ref, amount: offer.emi, dueDate: due, status: 'scheduled' as const };
    });
    return prisma.repayment.createMany({ data: rows });
  });
  await prisma.loanApplication.update({ where: { id: app.id }, data: { status: 'disbursed' } });

  // WS5: application submitted then disbursed. Approval/rejection arrives from
  // the lender API later (out of scope per the brief) — when it does, emit
  // LOAN_APPROVED / LOAN_REJECTED from wherever that status lands.
  trackJourney(
    { userId: req.user!.sub },
    {
      channel: surfaceOf(req),
      name: JOURNEY_EVENTS.APPLICATION_SUBMITTED,
      metadata: { applicationId: app.id },
    },
  )
    .then(() =>
      trackJourney(
        { userId: req.user!.sub },
        {
          channel: 'system',
          name: JOURNEY_EVENTS.LOAN_DISBURSED,
          metadata: { applicationId: app.id, loanId: loan.id, principal: loan.principal },
        },
      ),
    )
    .catch(() => {});

  log.info('loan disbursed', { applicationId: app.id, loanId: loan.id, userId: req.user!.sub, principal: loan.principal });
  res.status(201).json({ loan });
}));

async function owned(userId: string, id: string) {
  const app = await prisma.loanApplication.findUnique({ where: { id }, include: { loan: true } });
  if (!app || app.userId !== userId) throw new HttpError(404, 'Application not found');
  return app;
}
