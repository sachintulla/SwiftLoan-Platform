/**
 * Revasure "Create Lead" integration — a THIRD lender group, run in PARALLEL to
 * Aurix (Knight Fintech) eligibility and Yubi (YMPL) at prequalify.
 *
 * Revasure's Create Lead (POST {base}/api/inbound/leads) answers with a lead id and an
 * `offer_url`: the page where that customer's ONDC lender offers live. The offers
 * themselves are fetched in the background and saved as our own Offer rows by
 * lib/revasureOfferSearch.ts, so the app and website show them like Aurix offers.
 *
 * The bearer token / basket id are SECRETS — env (REVASURE_TOKEN /
 * REVASURE_BASKET_ID), never the DB or app bundle, like the Aurix/Yubi secrets.
 * The UAT base URL / basket id are the fallback; the token has NO fallback
 * (unset = integration disabled) so no credential lives in source.
 *
 * Fields Revasure needs that our funnel doesn't collect (father's name, spouse's name,
 * a separate work pincode) are filled with format-valid placeholders, so the POST never
 * fails validation for them. Everything here is best-effort and non-fatal: a Revasure
 * failure must never break prequalify.
 */
import { loadPan, type SafeApplication, type SafeUser } from './storedPan.js';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { recordApiLog } from './apiLog.js';

const log = scoped('revasure');

const DEFAULT_TIMEOUT_MS = 12_000;

// UAT (staging) defaults (non-secret). The bearer token is env-only: REVASURE_TOKEN.
const UAT_BASE = 'https://staging-app.revasure.biz';
const UAT_BASKET_ID = 'b_1t436is';

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export interface RevasureConfig {
  enabled: boolean;
  baseUrl: string;
  basketId: string;
  token: string;
  product: string;
}

// We POST PII (PAN, DOB, income…) to Revasure, so plaintext HTTP to a REMOTE
// host is refused — otherwise that data crosses the network unencrypted (a
// DPDP safeguards + SOC 2 confidentiality failure). HTTPS is always allowed;
// a loopback host (local mock) is allowed; a remote http:// base is allowed
// ONLY with an explicit REVASURE_ALLOW_INSECURE=true opt-in (the vendor's UAT
// box is http-only — set it for UAT, never in production).
function transportAllowed(baseUrl: string): boolean {
  if (/^https:\/\//i.test(baseUrl)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(baseUrl)) return true;
  return process.env.REVASURE_ALLOW_INSECURE === 'true';
}

export function revasureConfig(): RevasureConfig {
  const baseUrl = (process.env.REVASURE_BASE_URL || UAT_BASE).replace(/\/+$/, '');
  const basketId = process.env.REVASURE_BASKET_ID || UAT_BASKET_ID;
  const token = process.env.REVASURE_TOKEN || '';
  const product = process.env.REVASURE_PRODUCT || 'Personal Loan';
  const enabled =
    process.env.REVASURE_ENABLED !== 'false' && !!baseUrl && !!basketId && !!token && transportAllowed(baseUrl);
  return { enabled, baseUrl, basketId, token, product };
}

export function revasureEnabled(): boolean {
  return revasureConfig().enabled;
}

/** Summary handed back to the prequalify response for the app's debug alert. */
export interface RevasureResult {
  provider: 'revasure';
  ok: boolean;
  // success = 201 created; duplicate = 409 already-received (benign);
  // ineligible = 409 business decline; failed = validation/auth/server/network;
  // low_income = not eligible: the applicant's stated monthly income is below Revasure's
  // minimum, so the lead is saved with this status and not sent (Revasure would refuse it);
  // skipped = a lead was already sent for this number, so we did not send another.
  status: 'success' | 'duplicate' | 'ineligible' | 'low_income' | 'failed' | 'disabled' | 'skipped';
  httpStatus: number | null;
  leadId: string | null;
  message: string | null;
  /** The page Revasure gives for this lead (the customer's offers live behind it). */
  offerUrl?: string | null;
}

async function postLead(
  cfg: RevasureConfig,
  body: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${cfg.baseUrl}/api/inbound/leads`;
  const startedAt = Date.now();
  let result: { ok: boolean; status: number; body: any; error?: string };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: any = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    result = { ok: res.ok, status: res.status, body: parsed, error: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (e: any) {
    const msg = e?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : (e?.message || 'network error');
    result = { ok: false, status: 0, body: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
  // Record this outbound call (swiftloan-api → Revasure) for the internal /logs page.
  // Fire-and-forget + redacted; never affects the returned result.
  recordApiLog({
    direction: 'outbound', source: 'swiftloan-api', target: 'revasure', method: 'POST', url,
    status: result.status || null, durationMs: Date.now() - startedAt,
    requestBody: body, responseBody: result.body, error: result.error ?? null,
  });
  return result;
}

// ── Field helpers: derive from what we have, else seed a safe, valid default ──

function digits10(phone?: string | null): string {
  const d = (phone || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}
/** Revasure's gender code: "1" male, "2" female, "3" other. */
function genderCode(gender?: string | null): '1' | '2' | '3' {
  const g = (gender || '').trim().toLowerCase();
  if (g === 'female' || g === 'f') return '2';
  if (g === 'other') return '3';
  return '1'; // default / male / unknown
}
/** Revasure's employment code: "1" salaried, "2" self-employed, "3" business. */
function employmentCode(employment?: string | null): '1' | '2' | '3' {
  const e = (employment || '').toLowerCase();
  if (/business|propriet/.test(e)) return '3';
  if (/self|gig|freelan/.test(e)) return '2';
  return '1';
}
/** How income is received: "0" cash, "1" cheque, "2" bank transfer (the default). Sent as text. */
function paymentTypeCode(salaryMode?: string | null): '0' | '1' | '2' {
  const m = (salaryMode || '').toLowerCase();
  if (/cash/.test(m)) return '0';
  if (/cheque|check/.test(m)) return '1';
  return '2';
}
/** "1" married, "2" unmarried (default), "3" divorced, "4" widowed. */
function maritalCode(status?: string | null): '1' | '2' | '3' | '4' {
  const m = (status || '').toLowerCase();
  if (/widow/.test(m)) return '4';
  if (/divorc|separat/.test(m)) return '3';
  if (/unmarried|single|never/.test(m)) return '2';
  if (/married/.test(m)) return '1';
  return '2';
}
function isoDate(d?: Date | null): string {
  return d ? d.toISOString().slice(0, 10) : '1990-01-01'; // YYYY-MM-DD; seed if unknown
}
function clamp(n: number | null | undefined, lo: number, hi: number, seed: number): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : seed;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}
function validIp(ip?: string | null): string {
  const first = (ip || '').split(',')[0].trim().replace(/^::ffff:/, '');
  return IPV4_RE.test(first) ? first : '49.36.0.1'; // seed a valid public IPv4
}
function pin6(v?: string | null): number | null {
  const d = (v || '').replace(/\D/g, '');
  return d.length === 6 ? Number(d) : null;
}
/** Revasure refuses some punctuation ("text contains characters that are not allowed"): keep it plain. */
function plainText(v: string, max: number): string {
  return v.replace(/[^\p{L}\p{N} ,.\-/#()&']/gu, ' ').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim().slice(0, max);
}
function maskPan(pan: string): string {
  return pan.length === 10 ? `${pan.slice(0, 5)}****${pan.slice(-1)}` : '****';
}

function maskTail(v: unknown, keep = 4): string {
  const t = String(v ?? '');
  return t.length <= keep ? '*'.repeat(t.length) : `${'*'.repeat(t.length - keep)}${t.slice(-keep)}`;
}
function maskEmail(v: unknown): string {
  const m = /^(.)[^@]*(@.+)$/.exec(String(v ?? ''));
  return m ? `${m[1]}***${m[2]}` : '';
}
function initials(v: unknown): string {
  return String(v ?? '').trim().split(/\s+/).filter(Boolean).map((w) => `${w[0]}.`).join(' ');
}

/**
 * Body as it is safe to LOG: no PAN, full phone, email, names, address or birth date
 * (see lib/log.ts — logs are kept in plaintext).
 */
export function maskedRevasureBody(body: Record<string, unknown>): Record<string, unknown> {
  return {
    ...body,
    nameAsPerPan: initials(body.nameAsPerPan),
    fatherName: initials(body.fatherName),
    ...(body.spouseName !== undefined ? { spouseName: initials(body.spouseName) } : {}),
    mobilenumber: maskTail(body.mobilenumber),
    email: maskEmail(body.email),
    workEmail: maskEmail(body.workEmail),
    pan: maskPan(String(body.pan)),
    dob: String(body.dob ?? '').slice(0, 4) + '-**-**',
    residentialAddress: '***',
  };
}

/**
 * Revasure refused a lead whose monthly income was below 10,000 under the first version of their
 * API. An applicant who TOLD us a lower income is not sent: their lead row is saved with status
 * `low_income` (shown in admin as "Not eligible: low income") instead of a failed call. Raising
 * their number to the minimum would give the lender a false income. An unknown income still gets
 * the 50,000 placeholder, as before.
 */
export const REVASURE_MIN_MONTHLY_INCOME = 10_000;
export const REVASURE_LOW_INCOME_MESSAGE = 'Not eligible: monthly income below ₹10,000';

/** True for Revasure's own refusal of the income field (old and new field names). */
export function isRevasureIncomeRefusal(httpStatus: number, message: string | null): boolean {
  return httpStatus === 400 && /monthly_?income/i.test(message || '');
}

/** True when the applicant's own stated income is below what Revasure accepts. */
export function incomeBelowRevasureMinimum(monthlyIncome: number | null | undefined): boolean {
  return typeof monthlyIncome === 'number' && Number.isFinite(monthlyIncome) && monthlyIncome < REVASURE_MIN_MONTHLY_INCOME;
}

/** Placeholder for a required field we do not collect yet (father's / spouse's name). */
export const REVASURE_NOT_COLLECTED = 'Not Provided';

/**
 * Build the Create-Lead body (Revasure API sheet "Swiftloan_Createlead_API_Updated", Dec 2026).
 * Every field is required by Revasure, so a value we do not hold is filled with a format-valid
 * placeholder rather than failing validation: father's name and spouse's name are not collected
 * by our funnel yet, the work pincode falls back to the home pincode, and an applicant without an
 * email gets a no-reply placeholder.
 */
export function buildRevasureBody(
  app: SafeApplication,
  user: SafeUser | null,
  ip: string | undefined,
  cfg: RevasureConfig,
  pan = '',
): Record<string, unknown> {
  const u = (user ?? {}) as SafeUser & Record<string, any>;
  const fullName = (u.fullName || [u.firstName, u.lastName].filter(Boolean).join(' ')).trim() || 'SwiftLoan Customer';
  const rawPan = pan.toUpperCase(); // decrypted in memory by the caller (lib/storedPan.ts); never stored in the clear
  const mobile = digits10(u.phone) || '9999999999';
  const email = u.email && EMAIL_RE.test(u.email) ? u.email : `noreply+${mobile}@swiftloan.ai`;
  const workEmail = [u.companyEmail, u.businessEmail, u.email].find((e) => e && EMAIL_RE.test(e)) || email;
  const homePin = pin6(u.pincode) ?? 411014;
  const address = plainText([u.addressLine1, u.addressLine2, u.landmark, u.city, u.state].filter(Boolean).join(', '), 500)
    || plainText([u.city, u.state].filter(Boolean).join(', '), 500) || 'Not Provided';
  const marital = maritalCode(u.maritalStatus);
  return {
    source_lead_id: app.id, // our unique id — Revasure dedupes on it
    basket_id: cfg.basketId,
    selected_product: cfg.product, // exact "Personal Loan"
    mobilenumber: mobile,
    nameAsPerPan: plainText(fullName, 100),
    email,
    pan: PAN_RE.test(rawPan) ? rawPan : 'ABCDE1234F', // seed valid-format if absent
    dob: isoDate(u.dob ?? null),
    gender: genderCode(u.gender),
    residentialAddress: address,
    residentialPincode: homePin,
    employmentType: employmentCode(u.employment),
    paymentType: paymentTypeCode(u.salaryMode),
    monthlyIncome: clamp(u.monthlyIncome ?? null, 1, 9_999_999, 50_000),
    companyName: plainText(String(u.company || ''), 200) || 'Not Provided',
    workEmail,
    workPincode: homePin,
    fatherName: REVASURE_NOT_COLLECTED,
    maritalStatus: marital,
    ...(marital === '1' ? { spouseName: REVASURE_NOT_COLLECTED } : {}),
    consent: 'yes',
    consentIp: validIp(ip),
  };
}

/** The `offer_url` from a Create-Lead response body (http/https only), or null. */
export function offerUrlOf(body: unknown): string | null {
  const u = body && typeof body === 'object' ? (body as Record<string, unknown>).offer_url : null;
  return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null;
}

/** Outcomes Revasure itself decided on — once one exists for a number, we never send another. */
export const REVASURE_SENT = ['success', 'duplicate', 'ineligible'] as const;
/** A 'pending' claim older than this is treated as abandoned (the process died mid-call). */
const PENDING_STALE_MS = 2 * 60_000;

/**
 * Create the Revasure lead for an application — at most ONCE per phone number (see the
 * check-and-claim below). A Revasure "duplicate" (409) is treated as a benign success.
 * The lead row is keyed on source_lead_id (= app.id).
 * Never throws — returns a RevasureResult the caller attaches to its response.
 */
export async function createRevasureLead(
  applicationId: string,
  userId: string,
  ip?: string,
): Promise<RevasureResult> {
  const cfg = revasureConfig();
  if (!cfg.enabled) {
    // Call out the most important disable reason: a remote http:// base means PII
    // would go in plaintext, so we refuse to send it (set a https base for prod).
    const insecure = !!cfg.baseUrl && !transportAllowed(cfg.baseUrl);
    if (insecure) log.warn('disabled: refusing to send PII over plaintext HTTP to a remote host', { baseUrl: cfg.baseUrl });
    return { provider: 'revasure', ok: false, status: 'disabled', httpStatus: null, leadId: null, message: insecure ? 'disabled: insecure transport (http)' : 'disabled' };
  }

  try {
    const app = await prisma.loanApplication.findUnique({ where: { id: applicationId } });
    if (!app) return { provider: 'revasure', ok: false, status: 'failed', httpStatus: null, leadId: null, message: 'application not found' };
    const user = await prisma.user.findUnique({ where: { id: userId } });

    // Revasure refuses an income below its minimum (HTTP 400). Such a lead is SAVED as
    // `low_income` (admin: "Not eligible: low income") and not sent. The status is not in
    // REVASURE_SENT, so if the applicant later corrects their income the lead is sent then.
    const lowIncome = incomeBelowRevasureMinimum(user?.monthlyIncome);

    const body = buildRevasureBody(app, user, ip, cfg, await loadPan(userId, applicationId));
    // Masked copy for storage — never persist the real PAN.
    const storedBody = { ...body, pan: maskPan(String(body.pan)) };

    // ONE lead per phone number, ever. Check-and-claim happens under a per-number lock so two
    // prequalify runs at the same moment (double click, retry, two tabs) cannot both send.
    // Only a lead Revasure actually decided on (created / duplicate / ineligible) blocks a new one;
    // a failed attempt (bad token, outage) may be retried once it is fixed.
    const mobile = String(body.mobilenumber);
    let existing: { sourceLeadId: string; status: string; httpStatus: number | null; leadId: string | null; responseBody: unknown } | null;
    try {
      existing = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'revasure:' + mobile}))`;
        const prior = await tx.revasureLead.findFirst({
          where: {
            OR: [
              { status: { in: [...REVASURE_SENT] } },
              { status: 'pending', updatedAt: { gt: new Date(Date.now() - PENDING_STALE_MS) } }, // one in flight right now
            ],
            AND: [{ OR: [{ userId }, { requestBody: { path: ['mobilenumber'], equals: mobile } }, { requestBody: { path: ['mobile_number'], equals: mobile } }] }],
          },
          orderBy: { createdAt: 'asc' },
          select: { sourceLeadId: true, status: true, httpStatus: true, leadId: true, responseBody: true },
        });
        if (prior) return prior;
        // Low income: record the decision instead of claiming a send.
        const claim = lowIncome
          ? { status: 'low_income', httpStatus: null, leadId: null, message: REVASURE_LOW_INCOME_MESSAGE, lastError: null }
          : { status: 'pending', lastError: null };
        await tx.revasureLead.upsert({
          where: { sourceLeadId: app.id },
          update: { ...claim, basketId: cfg.basketId, requestBody: storedBody },
          create: { ...claim, applicationId: app.id, userId, sourceLeadId: app.id, basketId: cfg.basketId, requestBody: storedBody },
        });
        return null;
      // Prequalify runs the lender calls side by side, so the pool can be busy for a few seconds: wait for a
      // connection instead of giving up after Prisma's default 2 s (seen on dev: "Unable to start a transaction
      // in the given time" → the lead was never sent).
      }, { maxWait: 20_000, timeout: 30_000 });
    } catch (e: any) {
      // Can't prove we haven't already sent one (or can't record this one) → don't send.
      log.warn('not sent — could not check/record the lead', { applicationId, error: e?.message });
      return { provider: 'revasure', ok: false, status: 'failed', httpStatus: null, leadId: null, message: 'could not record lead; not sent' };
    }
    if (existing) {
      log.info('skipped — a lead was already sent for this number', { applicationId, previous: existing.sourceLeadId, previousStatus: existing.status });
      return {
        provider: 'revasure', ok: true, status: 'skipped', httpStatus: existing.httpStatus, leadId: existing.leadId,
        message: 'already sent for this number; not sent again', offerUrl: offerUrlOf(existing.responseBody),
      };
    }
    if (lowIncome) {
      log.info('not eligible — stated monthly income is below the Revasure minimum; saved, not sent', { applicationId });
      return { provider: 'revasure', ok: false, status: 'low_income', httpStatus: null, leadId: null, message: REVASURE_LOW_INCOME_MESSAGE };
    }

    console.log(`[revasure-req] POST ${cfg.baseUrl}/api/inbound/leads app=${app.id} body=${JSON.stringify(maskedRevasureBody(body))}`);
    const res = await postLead(cfg, body);
    console.log(`[revasure-res] HTTP ${res.status}${res.error ? ` error=${res.error}` : ''} body=${JSON.stringify(res.body)?.slice(0, 600)}`);
    const msg: string | null = (res.body && typeof res.body === 'object' && (res.body.message || res.body.error)) || res.error || null;
    const leadId: string | null = res.body && typeof res.body === 'object' && res.body.lead_id != null ? String(res.body.lead_id) : null;
    // 201 = created. 409 is overloaded: a "duplicate" (we already sent this
    // source_lead_id — benign, the lead exists) vs a business "not eligible"
    // decline. Distinguish on the message so a decline isn't counted as success.
    const duplicate = res.status === 409 && /duplicate/i.test(msg || '');
    // 422 { result: "rejected", message: "Lead rejected by provider" }: Revasure took the lead but its
    // provider declined it (seen on staging for a monthly income of 2,00,000 or more). A business
    // decision, not a technical failure.
    const providerRejected = res.status === 422 && res.body && typeof res.body === 'object' && res.body.result === 'rejected';
    const ineligible = (res.status === 409 && !duplicate) || providerRejected;
    // Revasure refusing the income field is a "not eligible: low income", not a technical failure.
    const incomeRefused = isRevasureIncomeRefusal(res.status, msg);
    const ok = res.ok || duplicate;
    const status: RevasureResult['status'] = res.ok ? 'success' : duplicate ? 'duplicate' : ineligible ? 'ineligible' : incomeRefused ? 'low_income' : 'failed';

    await prisma.revasureLead.update({
      where: { sourceLeadId: app.id },
      data: { status, httpStatus: res.status || null, leadId, message: msg, responseBody: res.body ?? undefined, lastError: ok ? null : (res.error || msg || 'failed') },
    }).catch(() => {});

    if (ok) log.info('lead created', { applicationId, httpStatus: res.status, leadId, duplicate });
    else log.warn('lead failed', { applicationId, httpStatus: res.status, message: msg, error: res.error });

    return { provider: 'revasure', ok, status, httpStatus: res.status || null, leadId, message: msg, offerUrl: offerUrlOf(res.body) };
  } catch (e: any) {
    log.warn('lead threw', { applicationId, error: e?.message });
    return { provider: 'revasure', ok: false, status: 'failed', httpStatus: null, leadId: null, message: e?.message || 'error' };
  }
}
