/**
 * Yubi Markets (YMPL) "Indiamart referrer" APIs — the alternative-offers
 * facility, run in PARALLEL to the Aurix (Knight Fintech) eligibility flow.
 *
 * Unlike a real LenderPartner adapter (see lenderOffers.ts), YMPL does NOT
 * return structured offers we can render as tiles. It issues a hosted web
 * journey: we register the applicant as a referral, mint a short-lived auth
 * token carrying a redirect URL, and the app opens that URL in an in-app
 * WebView. So YMPL is wired as its own thing, not as a `LenderOfferProvider`.
 *
 * Flow (per the Postman collection):
 *   1. Create Referral  POST /api/v1/referral      → { ymplReferralId, clientReferralId }
 *   2. Auth Token       POST /api/v1/auth/token    → { ...redirectUrl... }
 *   3. Get Status       POST /api/v1/referral/status
 *
 * Shared headers X-Api-Key / x-referrer-id are SECRETS — they live in env
 * (YUBI_API_KEY / YUBI_REFERRER_ID), never in the DB and never in the app
 * bundle, exactly like the Aurix audience secret. `clientReferralId` is a UUID
 * we generate and persist (PartnerReferral) as our idempotent handle.
 *
 * Everything here is best-effort and non-fatal: a YMPL failure must never break
 * the Aurix flow or the funnel. Callers fire create/token in parallel
 * (fire-and-forget) and the on-tap endpoint re-mints a fresh token.
 */
import { nextYubiHistory, yubiStatusAdvances } from './yubiStatus.js';
import { randomUUID } from 'node:crypto';
import type { User } from '@prisma/client';
import { prisma } from './prisma.js';
import { existingReferralFor } from './yubiPeopleDb.js';
import { scoped } from './log.js';
import { recordApiLog } from './apiLog.js';

const log = scoped('yubi');

const DEFAULT_TIMEOUT_MS = 15_000;

// Credentials and base URL come from env ONLY — there is deliberately no
// fallback in source (the UAT key from the Postman collection must not live in
// git, and a missing prod value must not silently send applicant data to UAT).
// Unset = the facility is disabled. Set YUBI_BASE_URL, YUBI_API_KEY and
// YUBI_REFERRER_ID (UAT or prod values) to enable it.

// YMPL format-validates these (and 400s otherwise). An Indian PIN never starts
// with 0. The email fallback domain is used only when the applicant has no
// email on file — a deterministic, RFC-valid lead address, overridable via env.
const PIN_RE = /^[1-9][0-9]{5}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEAD_EMAIL_DOMAIN = process.env.YUBI_LEAD_EMAIL_DOMAIN || 'leads.swiftloan.ai';

export interface YubiConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  referrerId: string;
  /** Where YMPL returns the applicant after their journey (back into our app). */
  returnRedirectionUrl: string;
}

export function yubiConfig(): YubiConfig {
  const baseUrl = (process.env.YUBI_BASE_URL || '').replace(/\/+$/, '');
  const apiKey = process.env.YUBI_API_KEY || '';
  const referrerId = process.env.YUBI_REFERRER_ID || '';
  // Enabled only when all three are configured; an operator can also hard-disable
  // with YUBI_ENABLED=false (e.g. if the partner contract lapses).
  const enabled = process.env.YUBI_ENABLED !== 'false' && !!baseUrl && !!apiKey && !!referrerId;
  const returnRedirectionUrl = process.env.YUBI_RETURN_URL || 'https://swiftloan.ai/partner/return';
  return { enabled, baseUrl, apiKey, referrerId, returnRedirectionUrl };
}

export function yubiEnabled(): boolean {
  return yubiConfig().enabled;
}

async function httpJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  let result: { ok: boolean; status: number; body: any; error?: string };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: any = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    result = { ok: res.ok, status: res.status, body: parsed, error: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (e: any) {
    const aborted = e?.name === 'AbortError';
    result = { ok: false, status: 0, body: null, error: aborted ? `timed out after ${timeoutMs}ms` : String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
  // Record this outbound call (swiftloan-api → Yubi) for the internal /logs page.
  // Fire-and-forget + redacted; never affects the returned result.
  recordApiLog({
    direction: 'outbound', source: 'swiftloan-api', target: 'yubi', method: 'POST', url,
    status: result.status || null, durationMs: Date.now() - startedAt,
    requestBody: body, responseBody: result.body, error: result.error ?? null,
  });
  return result;
}

function authHeaders(cfg: YubiConfig): Record<string, string> {
  return {
    'X-Api-Key': cfg.apiKey,
    'x-referrer-id': cfg.referrerId,
    'idempotency-key': randomUUID(),
  };
}

/** Dig a redirect URL out of an auth-token response regardless of exact shape. */
export function extractRedirectUrl(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidates = [
    raw.redirectUrl, raw.redirectionUrl, raw.redirect_url, raw.url, raw.journeyUrl,
    raw.data?.redirectUrl, raw.data?.redirectionUrl, raw.data?.redirect_url, raw.data?.url,
    raw.result?.redirectUrl, raw.result?.redirectionUrl, raw.result?.url,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//i.test(c)) return c;
  }
  return null;
}

/**
 * YMPL only accepts names matching ^[a-zA-Z\s\-']*$ and 400s otherwise (seen on prod
 * 2026-11-25: a dot or a non-Latin letter in the surname). Keep the allowed characters,
 * drop the rest, and collapse the spaces left behind.
 */
export function yubiCleanName(s: string | null | undefined): string {
  return (s || '').replace(/[^a-zA-Z\s\-']/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Best-effort applicant name split for YMPL's first/middle/last fields, every part
 * cleaned to the characters YMPL accepts.
 */
export function splitName(user: Pick<User, 'firstName' | 'lastName' | 'fullName'>): { firstName: string; middleName?: string; lastName: string } {
  const first = yubiCleanName(user.firstName);
  const last = yubiCleanName(user.lastName);
  if (first || last) {
    return { firstName: first || last, lastName: last || first };
  }
  const parts = yubiCleanName(user.fullName).split(' ').filter(Boolean);
  if (parts.length === 0) return { firstName: 'Applicant', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], middleName: parts.length > 2 ? parts.slice(1, -1).join(' ') : undefined, lastName: parts[parts.length - 1] };
}

/** The lead-domain address used when the applicant's own email is missing or refused by YMPL. */
export function yubiFallbackEmail(mobile: string): string {
  return `u${mobile || 'x'}@${LEAD_EMAIL_DOMAIN}`;
}

/**
 * True when a YMPL 400 names `field` among its errors, e.g.
 * {"errors":[{"field":"individualDetails.email", "description":"… RFC 5321 …"}]}.
 */
export function yubiRejectedField(body: unknown, field: string): boolean {
  const errors = (body as any)?.errors;
  if (!Array.isArray(errors)) return false;
  return errors.some((e) => e && typeof e === 'object' && (e.field === field || String(e.description ?? '').includes(`$.${field}:`)));
}

type Referral = Awaited<ReturnType<typeof prisma.partnerReferral.findFirst>>;

/**
 * Ensure a PartnerReferral exists for this application and is registered with
 * YMPL (Create Referral). Idempotent: returns the existing row if already
 * referred. Best-effort — on failure it still persists a row (status 'failed')
 * so the on-tap path can retry, and never throws.
 */
export async function ensureReferral(applicationId: string, userId: string, opts: { fresh?: boolean } = {}): Promise<Referral> {
  const cfg = yubiConfig();
  if (!cfg.enabled) return null;

  let ref = await prisma.partnerReferral.findFirst({ where: { applicationId, provider: 'ympl' } });
  if (ref?.ymplReferralId) return ref; // already registered

  // ONE referral per person (owner, 2026-12-07): someone Yubi already holds is never sent again. A new application
  // reuses the referral they have (1,498 people had been sent 2 to 30 times; of 450 sent again after a "no", 7 got
  // any further). `fresh` is only for the person's own tap when the referral they have can no longer be opened.
  if (!opts.fresh) {
    const existing = await existingReferralFor(userId);
    if (existing) return existing;
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return ref;

  // One clientReferralId per application, reused across retries.
  if (!ref) {
    ref = await prisma.partnerReferral.create({
      data: { applicationId, userId, provider: 'ympl', clientReferralId: randomUUID(), status: 'created' },
    });
  }

  const name = splitName(user);
  const mobile = (user.phone || '').replace(/\D/g, '').slice(-10);
  const rawEmail = user.email || user.companyEmail || user.businessEmail || '';
  // YMPL format-validates both fields (email RFC 5321, pincode ^[1-9][0-9]{5}$)
  // and 400s on a bad one. A pincode we simply don't have yet → DEFER (status
  // 'pending_data', no API call, no 'failed'); the on-tap / prequalify retry
  // fires once the funnel has collected it. Email: use the real one when valid,
  // else a deterministic lead-domain fallback so the referral can still proceed.
  const email = EMAIL_RE.test(rawEmail) ? rawEmail : yubiFallbackEmail(mobile);
  const pincode = user.pincode || '';
  if (!PIN_RE.test(pincode) || mobile.length !== 10) {
    log.info('referral deferred — awaiting valid pincode/mobile', { applicationId, hasPincode: !!pincode, mobileLen: mobile.length });
    return prisma.partnerReferral.update({
      where: { id: ref.id },
      data: { status: 'pending_data', lastError: 'awaiting valid pincode/mobile' },
    });
  }

  const payload = {
    clientReferralId: ref.clientReferralId,
    referralType: 'INDIVIDUAL',
    sector: 'PERSONAL_LOANS',
    individualDetails: {
      firstName: name.firstName,
      ...(name.middleName ? { middleName: name.middleName } : {}),
      lastName: name.lastName,
      mobile,
      email,
    },
    addressDetails: [
      { addressType: 'RESIDENTIAL_CURRENT', pincode },
    ],
  };

  let res = await httpJson(`${cfg.baseUrl}/referral`, authHeaders(cfg), payload);
  // YMPL's email check is stricter than a format check: it refused typos such as
  // "…@gmail.comj" / "….con" (prod, 2026-11-25), so those customers never reached Yubi.
  // The email is not what YMPL matches the person on (that is the mobile), so retry ONCE
  // with the lead-domain address instead of failing the referral.
  const fallbackEmail = yubiFallbackEmail(mobile);
  if (!res.ok && res.status === 400 && email !== fallbackEmail && yubiRejectedField(res.body, 'individualDetails.email')) {
    log.info('create referral: email refused, retrying with the lead-domain address', { applicationId });
    res = await httpJson(`${cfg.baseUrl}/referral`, authHeaders(cfg), {
      ...payload,
      individualDetails: { ...payload.individualDetails, email: fallbackEmail },
    });
  }
  if (!res.ok) {
    log.warn('create referral failed', { applicationId, status: res.status, error: res.error });
    return prisma.partnerReferral.update({
      where: { id: ref.id },
      data: { status: 'failed', lastError: res.error || `HTTP ${res.status}`, rawCreate: res.body ?? undefined },
    });
  }

  const ymplReferralId: string | null = res.body?.ymplReferralId ?? res.body?.data?.ymplReferralId ?? null;
  log.info('referral created', { applicationId, ymplReferralId });
  return prisma.partnerReferral.update({
    where: { id: ref.id },
    data: { status: 'referred', ymplReferralId, lastError: null, rawCreate: res.body ?? undefined },
  });
}

/**
 * Ensure a referral exists, then mint a fresh auth token and persist its
 * redirect URL. Returns the redirect URL (or null on any failure). This is the
 * authoritative on-tap path (tokens are short-lived, so we always re-mint).
 */
export async function ensureRedirectUrl(
  applicationId: string, userId: string, opts: { fresh?: boolean; onTap?: boolean } = {},
): Promise<{ redirectUrl: string | null; status: string }> {
  const cfg = yubiConfig();
  if (!cfg.enabled) return { redirectUrl: null, status: 'disabled' };

  const ref = await ensureReferral(applicationId, userId, { fresh: opts.fresh });
  if (!ref?.clientReferralId) return { redirectUrl: null, status: 'failed' };
  // Not registered with YMPL yet (deferred for missing pincode, or create
  // failed) — don't call /auth/token, it would 404. Surface the pending state.
  if (!ref.ymplReferralId) return { redirectUrl: null, status: ref.status || 'pending_data' };

  const res = await httpJson(`${cfg.baseUrl}/auth/token`, authHeaders(cfg), {
    clientReferralId: ref.clientReferralId,
    returnRedirectionUrl: cfg.returnRedirectionUrl,
  });
  if (!res.ok) {
    log.warn('auth token failed', { applicationId, status: res.status, error: res.error });
    // A REUSED referral (made for an earlier application) that Yubi will not open any more: when the person
    // themself tapped, send a fresh referral for this application once, so the tap still opens Yubi. The
    // background pre-warm never does this (it must not send the person again).
    if (ref.applicationId !== applicationId && opts.onTap && !opts.fresh) {
      log.info('reused referral would not open, sending a fresh one', { applicationId });
      return ensureRedirectUrl(applicationId, userId, { fresh: true, onTap: true });
    }
    // A reused row keeps its own state: one failed token must not mark the person's Yubi record "failed".
    if (ref.applicationId === applicationId) {
      await prisma.partnerReferral.update({
        where: { id: ref.id },
        data: { status: 'failed', lastError: res.error || `HTTP ${res.status}`, rawAuth: res.body ?? undefined },
      }).catch(() => {});
    }
    return { redirectUrl: null, status: 'failed' };
  }

  const redirectUrl = extractRedirectUrl(res.body);
  if (!redirectUrl) {
    log.warn('auth token had no redirect url', { applicationId });
    await prisma.partnerReferral.update({
      where: { id: ref.id },
      data: { status: 'failed', lastError: 'no redirect url in response', rawAuth: res.body ?? undefined },
    }).catch(() => {});
    return { redirectUrl: null, status: 'failed' };
  }

  log.info('auth token minted', { applicationId });
  await prisma.partnerReferral.update({
    where: { id: ref.id },
    data: { status: 'token_issued', redirectUrl, returnRedirectionUrl: cfg.returnRedirectionUrl, lastError: null, rawAuth: res.body ?? undefined },
  }).catch(() => {});
  return { redirectUrl, status: 'token_issued' };
}

/** Fire-and-forget: register the referral in parallel with the Aurix flow. */
export function kickoffReferral(applicationId: string, userId: string): void {
  if (!yubiEnabled()) return;
  ensureReferral(applicationId, userId).catch(e => log.warn('kickoff referral error', { applicationId, error: String(e?.message ?? e) }));
}

/** Fire-and-forget: pre-warm the auth token in parallel with Aurix offers. */
export function kickoffRedirect(applicationId: string, userId: string): void {
  if (!yubiEnabled()) return;
  ensureRedirectUrl(applicationId, userId).catch(e => log.warn('kickoff redirect error', { applicationId, error: String(e?.message ?? e) }));
}

/**
 * The referral that stands for this application: its own when Yubi accepted it, otherwise the one the person already
 * has (a new application reuses it: see ensureReferral), otherwise its own unsent row.
 */
async function referralOf(applicationId: string, userId: string): Promise<Referral> {
  const own = await prisma.partnerReferral.findFirst({ where: { applicationId, userId, provider: 'ympl' } });
  if (own?.ymplReferralId) return own;
  return (await existingReferralFor(userId)) ?? own;
}

/**
 * Get Status (POST /api/v1/referral/status) for one referral row — returns the referral's journey stage
 * (NEW_LEAD, …) and any journeys. Best-effort; persists `lastStatus`. `asked` is false when nothing was sent to Yubi.
 */
export async function refreshReferral(ref: NonNullable<Referral>): Promise<{ journeyStatus: string | null; raw: unknown; asked: boolean }> {
  const cfg = yubiConfig();
  // No ymplReferralId = YMPL never created this referral (its create failed or was deferred),
  // so asking for its status can only answer 404 "Referral not found". Don't ask.
  if (!cfg.enabled || !ref.clientReferralId || !ref.ymplReferralId) return { journeyStatus: ref.lastStatus ?? null, raw: null, asked: false };
  const res = await httpJson(`${cfg.baseUrl}/referral/status`, authHeaders(cfg), { clientReferralId: ref.clientReferralId });
  const journeyStatus: string | null = res.ok ? (res.body?.journeyStatus ?? null) : null;
  if (journeyStatus) {
    // Same rules as the webhook (lib/yubiStatus.ts): keep the full answer and the step, and never move the status
    // backwards (this poll answered an older step after a webhook had already said "disbursed").
    const moves = yubiStatusAdvances(ref.lastStatus, journeyStatus);
    await prisma.partnerReferral.update({
      where: { id: ref.id },
      data: {
        rawStatus: (res.body ?? {}) as object,
        statusHistory: nextYubiHistory(ref, journeyStatus, new Date(), 'poll') as object[],
        ...(moves ? { lastStatus: journeyStatus } : {}),
      },
    }).catch(() => {});
    if (!moves) return { journeyStatus: ref.lastStatus ?? journeyStatus, raw: res.body, asked: true };
  }
  return { journeyStatus, raw: res.body, asked: true };
}

/** Get Status for the referral that stands for this application (see referralOf). */
export async function getReferralStatus(applicationId: string, userId: string): Promise<{ journeyStatus: string | null; raw: unknown }> {
  const ref = await referralOf(applicationId, userId);
  if (!ref) return { journeyStatus: null, raw: null };
  const { journeyStatus, raw } = await refreshReferral(ref);
  return { journeyStatus, raw };
}

/**
 * Mark the referral as "applied" — called when the applicant taps Proceed on
 * YMPL's offers page (detected in the in-app WebView). Stamps appliedAt (once),
 * records the lender they proceeded with, and refreshes the status. This is what
 * surfaces the referral as an application in My Loans.
 */
export async function markReferralApplied(applicationId: string, userId: string, lender?: string | null) {
  const ref = await referralOf(applicationId, userId);
  if (!ref) return null;
  const updated = await prisma.partnerReferral.update({
    where: { id: ref.id },
    data: {
      appliedAt: ref.appliedAt ?? new Date(), // stamp once; don't move the first-applied time
      ...(lender ? { appliedLender: lender } : {}),
    },
  });
  // Refresh journeyStatus in the background (don't block the response).
  getReferralStatus(applicationId, userId).catch(() => {});
  return updated;
}
