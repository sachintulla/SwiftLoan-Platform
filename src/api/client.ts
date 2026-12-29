import NetInfo from '@react-native-community/netinfo';
import { saveTokens, clearTokens, clearOffersCache, clearPrefillDraft, clearIntroPitchHeard } from '../state/session';
import { reportOfflineAttempt, reportServerUnreachable } from '../state/offlineBridge';
import { upshotEvent, upshotIdentify } from '../analytics/upshot';

/**
 * Typed client for the SwiftLoan backend (see /server).
 * Points at the deployed dev box (dev-api.swiftloan.ai) rather than a local
 * server — a physical device can't reach `localhost`/`10.0.2.2` anyway, and
 * this way testing doesn't depend on anyone having the local backend running.
 * Override with SWIFTLOAN_API_BASE (see index.js) for local-backend testing.
 */
export const API_BASE = (globalThis as any).SWIFTLOAN_API_BASE || 'https://dev-api.swiftloan.ai/api';

// "Is the internet reachable?" is really "is OUR backend reachable?". NetInfo's
// default probe is a Google URL, which some networks block or intercept (e.g.
// an office TLS-inspecting proxy) — it then reports offline and every request
// below is refused before it's even sent, though the backend is fine. Probe
// our own health endpoint instead. useNativeReachability: false makes Android
// use it too — otherwise Android reports the OS's own "validated" flag, which
// is false on networks where Google's connectivity check is blocked
// ("partial connectivity"), and the app refused every request as offline.
NetInfo.configure({
  useNativeReachability: false,
  reachabilityUrl: `${API_BASE}/health`,
  reachabilityTest: async (response) => response.status === 200,
  reachabilityShortTimeout: 5 * 1000,
  reachabilityLongTimeout: 60 * 1000,
});

let accessToken: string | null = null;
let refreshToken: string | null = null;

// Applications whose alt-offer "applied" record has already been sent this
// session — so a re-emitted Proceed (partner resume auto-advance) doesn't
// re-POST or re-toast. Cleared on logout with the rest of the session.
const _appliedAltOffers = new Set<string>();

export function setTokens(access: string | null, refresh?: string | null) {
  accessToken = access;
  if (refresh !== undefined) refreshToken = refresh;
  // Persisted so a returning user stays logged in across app restarts, not
  // just within one in-memory session.
  if (access && refreshToken) saveTokens({ accessToken: access, refreshToken });
  else if (!access) { clearTokens(); _appliedAltOffers.clear(); sessionId = null; }
}
export const getTokens = () => ({ accessToken, refreshToken });
export const isAuthed = () => !!accessToken;

// Auto-refresh: the access token is short-lived (~15 min). On a 401 we exchange
// the stored refresh token for a fresh access token and retry the request once,
// so a user who lingers on a screen (e.g. filling the details form) never sees
// an "invalid/expired token" error. Concurrent 401s share one in-flight refresh.
let refreshInFlight: Promise<boolean> | null = null;
async function doRefresh(): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const res = await fetch(API_BASE + '/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    if (data?.accessToken) {
      setTokens(data.accessToken, refreshToken); // refresh token is not rotated server-side
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
function refreshOnce(): Promise<boolean> {
  if (!refreshInFlight) refreshInFlight = doRefresh().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

/**
 * Request timeout. Without one, an unreachable host doesn't fail fast — it waits
 * for the TCP connect timeout (30s+), and each fire-and-forget tracking call
 * holds a socket open that whole time.
 *
 * Kept well under 30s so we still fail fast, but generous enough for real
 * mobile networks + occasional backend cold-starts: at 4s, user-initiated GETs
 * like /users/me intermittently aborted on cellular and surfaced a spurious
 * "please try again" screen even though the server responded fine. Per-call
 * overrides (e.g. prequalify's 45s) still apply via request()'s timeoutMs arg.
 */
const REQUEST_TIMEOUT_MS = 12000;

/** Cheap health probe of our own API; true only if it answers with a 2xx. */
async function apiAnswers(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${API_BASE}/health`, { method: 'HEAD', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * After a failed request on a connected phone: wait a moment, probe the API, and only
 * report "unreachable" if the probe fails too (so transient blips stay silent).
 */
async function confirmServerUnreachable(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(() => resolve(), 1500));
  if (!(await apiAnswers())) reportServerUnreachable();
}

/**
 * After a request's fetch failed, decide IN THE BACKGROUND whether to show the
 * "no internet" vs "can't reach SwiftLoan" banner — never block the caller (the
 * original error is thrown immediately regardless).
 *
 * The hard part is "offline": NetInfo's `isConnected` is not trustworthy on its
 * own. It reads false/null on the iOS Simulator even when the Mac is online, and
 * on real devices it can momentarily read false during app foreground/resume,
 * Wi-Fi↔cellular handoffs, or under some Android VPNs — all while the connection
 * actually works. So we never declare "no internet" from that flag alone:
 *   • connected (or unknown)      → treat as a server blip → confirmServerUnreachable()
 *   • isConnected false, twice    → CONFIRM with a real probe of our own /health.
 *       – probe answers → the device clearly HAS connectivity (false negative) → stay silent
 *       – probe fails   → genuinely no connection → show the offline banner
 */
async function diagnoseNetwork(): Promise<void> {
  const looksOffline = async () =>
    NetInfo.fetch()
      .then(st => st.isConnected === false)
      .catch(() => false); // if the check itself fails, don't guess offline off of that alone
  if (!(await looksOffline())) { void confirmServerUnreachable(); return; }
  // A single instantaneous reading isn't enough — a momentary signal drop can look
  // identical for under a second. Wait, re-check, then corroborate with a probe.
  await new Promise<void>(resolve => setTimeout(() => resolve(), 1500));
  if (!(await looksOffline())) { void confirmServerUnreachable(); return; }
  if (!(await apiAnswers())) reportOfflineAttempt();
  // else: NetInfo said offline but /health answered — a false negative; show nothing.
}

async function request<T = any>(method: string, path: string, body?: unknown, _retried = false, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    // We do NOT pre-refuse on NetInfo's connectivity reading: `isConnected` is
    // unreliable on the iOS Simulator (it reports false/null even when the Mac is
    // online, which refused every request as "no internet"), and `isInternetReachable`
    // is just as unreliable on networks that block/re-sign HTTPS (office Wi-Fi with
    // TLS inspection). Instead we always attempt the real request and let the catch
    // below decide — it re-checks connectivity AFTER an actual failure and only flags
    // a sustained, confirmed outage, so a genuinely offline device still gets the
    // banner, while a false NetInfo negative no longer blocks a working connection.
    res = await fetch(API_BASE + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (e: any) {
    // The fetch itself failed to reach anything — as opposed to reaching the
    // server and getting back an error response, which is handled below and
    // isn't a connectivity problem. A failed fetch is NOT proof the user has no
    // internet: it just as often means this one server/host is slow, cold-starting,
    // mid-restart, or (in local-dev builds pointed at a LAN IP) simply unreachable
    // while the phone's real internet is fine. Diagnose offline-vs-unreachable in
    // the BACKGROUND so the original error reaches the caller immediately — a truly
    // offline device no longer blocks every request on the connectivity check.
    void diagnoseNetwork();
    // Normalize an abort into the same TypeError shape a network failure throws.
    if (e?.name === 'AbortError') throw new TypeError(`request timed out after ${timeoutMs}ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Access token expired → refresh once and retry transparently. Skip for the
    // auth endpoints themselves (they mint/rotate tokens) to avoid loops.
    if (res.status === 401 && !_retried && refreshToken && !path.startsWith('/auth/')) {
      const refreshed = await refreshOnce();
      if (refreshed) return request<T>(method, path, body, true, timeoutMs);
      setTokens(null, null); // refresh failed — session is truly gone
    }
    throw new ApiError(res.status, (data as any).error || (data as any).message || res.statusText, data);
  }
  return data as T;
}

/** What PAN Comprehensive returned for Step 2's pre-fill (all optional). */
export interface PanPrefill {
  fullName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: string; // YYYY-MM-DD
  gender?: 'male' | 'female' | 'other';
  email?: string;
  /** Already masked by Aurix, e.g. 30XXXXXXXX00. */
  maskedAadhaar?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
}

export interface PanVerifyResult {
  status: 'verified' | 'invalid';
  verified: boolean;
  aadhaarLinked: boolean | null;
  prefill: PanPrefill;
  message?: string;
  source: 'cache' | 'aurix';
  // Account already has a verified PAN on file, and whether the one just entered
  // is the same one. When a DIFFERENT PAN is on file, the app asks before letting
  // the mismatched PAN (and the old account's identity data) go forward.
  panOnFile?: boolean;
  samePanOnFile?: boolean;
  maskedPanOnFile?: string | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public payload?: unknown) {
    super(message);
  }
}

export interface PriorInquiry {
  productInterest: string | null;
  amount: number | null; // rupees
  createdAt: string;
}

export interface AuthResult {
  user: Record<string, any>;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  /** Website leads matched to this phone number, oldest first. `[]` when none. */
  priorInquiries: PriorInquiry[];
}

// A firm, global "pre-approved for you" offer — shown at the top of Home the
// moment the user logs in, independent of the application funnel. Distinct from
// a soft marketing catalog with ranges: firm economics, and its
// Accept path skips eligibility and hands off to the lender. Amounts in whole rupees.
export interface PrequalifyingOffer {
  id: string;
  lenderName: string;
  logoUrl?: string | null;
  icon: string;
  badge?: string | null;
  amount: number; // rupees
  rate: number; // % p.a.
  tenureMonths: number;
  processingFeePercent?: number | null;
  redirectionUrl?: string | null;
  terms?: string | null;
  validTill?: string | null;
  displayOrder: number;
  active: boolean;
}

// A real per-application lender offer (distinct from the admin-curated
// featured offers above). Amounts are plain rupees, the same
// as everywhere else in the app. Server-side this is
// produced by a LenderOfferProvider (mock today) — see server/src/lib/lenderOffers.ts.
export interface EmiOption {
  id: string;
  tenureMonths: number;
  monthlyEmi: number;
  totalInterestPayable: number;
  totalRepaymentAmount: number;
  recommended: boolean;
}

// Result of the parallel Revasure "Create Lead" call, returned by prequalify so
// the app can show a temporary debug alert (removed for production).
export interface RevasureResult {
  provider: 'revasure';
  ok: boolean;
  status: 'success' | 'duplicate' | 'ineligible' | 'failed' | 'disabled' | 'skipped';
  httpStatus: number | null;
  leadId: string | null;
  message: string | null;
}

export interface Offer {
  id: string;
  partner: { name: string; icon: string; logoUrl?: string | null; rating?: number | null; rbiApproved: boolean; features: string[]; disbursalTimeHrs?: number | null };
  amount: number;
  apr: number;
  processingFeeAmount: number;
  gstOnProcessingFee: number;
  netDisbursalAmount: number;
  badgeText?: string | null;
  recommended: boolean;
  selected: boolean;
  emiOptions: EmiOption[];
  // Aurix (Knight Fintech) passthrough — present on real partner-lender offers,
  // null on the mock provider. The real lender's own name/logo, ROI and the
  // deep link to complete the application on the lender's page.
  lenderName?: string | null;
  lenderLogoUrl?: string | null;
  roi?: number | null;
  offerType?: string | null;
  offerLikelihood?: string | null;
  redirectionUrl?: string | null;
  externalPartnerId?: string | null;
  // Revasure offers: the lender's own details (interest wording, tenure text, charges, KFS link).
  rawOffer?: Record<string, any> | null;
  // Per-lender application tracking. `applied` once the user applies to this
  // lender's offer; `lenderStatus` is that lender application's own status,
  // advanced by KFT status webhooks (independent of the parent application).
  applied?: boolean;
  appliedAt?: string | null;
  lenderStatus?: string | null;
  kftApplicationId?: string | null;
}

// One tracked application to a lender. Each "Apply" creates a new one, so the
// same lender can appear multiple times in My Loans, each with its own status.
// Included on each application by GET /applications (newest first).
export interface LenderApplication {
  id: string;
  applicationId: string;
  offerId: string;
  lenderName?: string | null;
  lenderLogoUrl?: string | null;
  amount: number;
  apr?: number | null;
  emi?: number | null;
  tenureMonths?: number | null;
  processingFeeAmount: number;
  redirectionUrl?: string | null;
  status: string; // handoff | under_review | approved | rejected | disbursed | failed | …
  // App-side hand-off outcome, distinct from the webhook-driven `status`.
  internalStatus?: 'just_applied' | 'success' | 'failed' | 'error';
  appliedAt: string;
  underReviewAt?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  disbursedAt?: string | null;
  failureReason?: string | null;
}

/**
 * Why a prequalify run returned no offers — a reason CODE from the server, never lender wording.
 * The screens turn it into our own translated copy (see finding.tsx); the lender's text stays on the
 * server. '' when offers exist or no reason was given (the offers screen shows its generic empty state).
 */
export type PrequalifyReason = 'not_eligible' | 'duplicate' | 'technical';
export function prequalifyReasonCode(reason: unknown, offerCount: number): PrequalifyReason | '' {
  if (offerCount > 0) return '';
  return reason === 'not_eligible' || reason === 'duplicate' || reason === 'technical' ? reason : '';
}

export interface NudgeConfigDTO {
  nudgeEnabled: boolean;
  nudgeIdleMs: number;
  nudgeDropoffMs: number;
  nudgeEligibleMs: number;
  /** Absent when the server predates them: the app then uses its built-in values. */
  nudgeStartMs?: number;
  nudgeRotateMs?: number;
  nudgeSnoozeMs?: number;
  version: number;
}


/* ───── Upshot funnel events (fire-and-forget, never change a response) ─────
 * The offers the user was last shown, so `offer_viewed` / `offer_selected` /
 * `application_submitted` carry real values (amount in rupees, APR, partner)
 * without any screen having to pass them in. Replaced wholesale whenever a full
 * offers list arrives (prequalify, getApplication). */
const knownOffers = new Map<string, Offer>();
let offerViewPending = false;

function offerPartner(o: Offer): string | undefined {
  return o.lenderName ?? o.partner?.name ?? undefined;
}
function rememberOffers(list: unknown): void {
  if (!Array.isArray(list)) return;
  knownOffers.clear();
  for (const o of list as Offer[]) if (o?.id) knownOffers.set(o.id, o);
  if (offerViewPending && knownOffers.size > 0) { offerViewPending = false; fireOfferViewed(); }
}
function fireOfferViewed(): void {
  const aprs = [...knownOffers.values()].map((o) => o.apr).filter((n) => typeof n === 'number' && n > 0);
  upshotEvent('offer_viewed', { offerCount: knownOffers.size, ...(aprs.length ? { bestApr: Math.min(...aprs) } : {}) });
}
/** The offers belong to whoever was signed in: forget them when the account changes. */
function forgetKnownOffers(): void {
  knownOffers.clear();
  offerViewPending = false;
}

/**
 * Everything this phone holds for the signed-in account, cleared in ONE place so
 * logout and account deletion can never drift apart: the tokens (memory + storage),
 * the tracking session id and applied-partner set (inside setTokens), the offers
 * the app last saw, and the persisted per-account caches.
 *
 * The eligible-offers cache is persisted (fare.tsx "My Offers" reads it local-first):
 * left behind, the NEXT phone number to sign in sees the previous user's offers until
 * a slower backend re-fetch overwrites them. Same for the voice agent's saved
 * applicant-details draft and its intro-pitch-heard flag.
 */
export async function clearAccountData(): Promise<void> {
  setTokens(null, null);
  forgetKnownOffers();
  await clearOffersCache().catch(() => {});
  await clearPrefillDraft().catch(() => {});
  await clearIntroPitchHeard().catch(() => {});
}

/** The user opened an offers screen: report it now, or as soon as offers load. */
export function upshotOfferViewed(): void {
  if (knownOffers.size > 0) fireOfferViewed(); else offerViewPending = true;
}
/** Amount (rupees) + partner of an offer the app has seen, for funnel events. */
export function knownOfferInfo(id: string | null | undefined): { amount?: number; partner?: string } {
  const o = id ? knownOffers.get(id) : undefined;
  return o ? { amount: o.amount, partner: offerPartner(o) } : {};
}

export const api = {
  health: () => request('GET', '/health'),

  // Auth
  register: (phone: string, opts: { email?: string; password?: string; lang?: string } = {}) =>
    request('POST', '/auth/register', { phone, ...opts }),
  requestOtp: (phone: string) =>
    request('POST', '/auth/otp/request', { phone }).then((r) => { upshotEvent('otp_requested', { screen: 'mobile' }); return r; }),
  verifyOtp: async (phone: string, code: string): Promise<AuthResult> => {
    // WS5: hand over the anonymous tracking session so the server can claim
    // everything done before login (install, app_opened, language) onto this
    // person's journey. Without it those steps are recorded but orphaned, and
    // the 360 timeline starts abruptly at "OTP verified".
    const r = await request<AuthResult>('POST', '/auth/otp/verify', {
      phone,
      code,
      session_id: getTrackingSessionId(),
    });
    setTokens(r.accessToken, r.refreshToken);
    // Drop any eligible-offers cache left by a previous session (e.g. one that
    // ended without a clean logout), so a freshly-logged-in phone never inherits
    // the last user's "My Offers". Same reasoning for the voice agent's saved
    // applicant-details draft — a fresh login must never surface a previous
    // account's name/DOB/address/income as if they belonged to this user. And
    // for whether Ruby's already given this device's intro pitch — a
    // different phone number logging in on this device is a genuinely new
    // person, who should hear it.
    await clearOffersCache().catch(() => {});
    await clearPrefillDraft().catch(() => {});
    await clearIntroPitchHeard().catch(() => {});
    forgetKnownOffers();
    return r;
  },
  login: async (identifier: string, password: string): Promise<AuthResult> => {
    const r = await request<AuthResult>('POST', '/auth/login', { identifier, password });
    setTokens(r.accessToken, r.refreshToken);
    return r;
  },
  logout: async () => {
    if (refreshToken) await request('POST', '/auth/logout', { refreshToken }).catch(() => {});
    await clearAccountData();
  },

  // Users
  me: () => request('GET', '/users/me'),
  /**
   * Right to erasure — irreversible, cascades every record tied to this user.
   * The account is gone, so this phone is signed out exactly as on logout. It used
   * to leave the deleted account's tokens and tracking session id in place: the next
   * person to sign in on the phone sent their activity under a session the server
   * had already deleted with the account (prod, 2026-11-20: foreign-key errors on
   * every event and "Session not found" at the end).
   */
  deleteAccount: async () => {
    const r = await request('DELETE', '/users/me');
    await clearAccountData();
    return r;
  },
  /**
   * Optional email verification (Profile). `email` given = the server saves it as the account's
   * email (unverified) and sends the 6-digit code there. Errors are ApiError with the server's sentence.
   */
  requestEmailVerification: (email?: string): Promise<{ email: string; expiresInSeconds?: number; alreadyVerified?: boolean }> =>
    request('POST', '/users/me/email/verify/request', email ? { email } : {}).then((r: any) => r?.data ?? r),
  confirmEmailVerification: (code: string): Promise<{ email: string; verified: boolean }> =>
    request('POST', '/users/me/email/verify/confirm', { code }).then((r: any) => r?.data ?? r),
  updateProfile: (patch: Record<string, unknown>) =>
    request('PATCH', '/users/me', patch).then((r: any) => {
      // Name/email are only known after About You: push them to Upshot so the
      // profile on the dashboard isn't left blank.
      const u = r?.user;
      if (u?.id) upshotIdentify({ userId: String(u.id), phone: u.phone, name: u.fullName, email: u.email });
      return r;
    }),
  setLanguage: (lang: string) => request('PATCH', '/users/me/language', { lang }),
  /** The language the user has spoken to the voice agent — distinct from setLanguage's UI-copy language. */
  setVoiceLanguage: (lang: string) => request('PATCH', '/users/me/voice-language', { lang }),
  setNotifications: (prefs: { loanUpdates?: boolean; securityAlerts?: boolean; promoOffers?: boolean }) =>
    request('PATCH', '/users/me/notifications', prefs),
  presignAvatarUpload: (contentType: 'image/jpeg' | 'image/png' | 'image/webp') =>
    request<{ uploadUrl: string; publicUrl: string }>('POST', '/users/me/avatar/presign', { contentType }),
  confirmAvatar: (avatarUrl: string) => request('PATCH', '/users/me/avatar', { avatarUrl }),
  deleteAvatar: () => request('DELETE', '/users/me/avatar'),

  // Website drop-off recovery: the signed-in user's unfinished website visit, if any (null when none).
  journeyResume: async (): Promise<{ token: string; first_name: string | null; phone: string; last_step: string } | null> => {
    const r = await request<{ data?: { resume?: { token: string; first_name: string | null; phone: string; last_step: string } | null } }>('GET', '/journey/resume');
    return r?.data?.resume ?? null;
  },
  // The details for the PAN this user already verified (on the website), without the PAN: a masked form only.
  panOnFile: async (): Promise<{ onFile: boolean; maskedPan?: string; category?: string | null; aadhaarLinked?: boolean | null; prefill?: PanPrefill }> => {
    const r = await request<{ data?: any }>('GET', '/kyc/pan/on-file');
    return r?.data ?? { onFile: false };
  },

  // Starting an application: use the details the server fetched from the mobile number at login (Digitap,
  // server/src/lib/mobilePrefill.ts) INSTEAD of the PAN step. `found` → a masked PAN (never the PAN) + the
  // step-2 pre-fill; the server keeps the real PAN and attaches it to the application itself.
  // `{found:false}` (nothing fetched, switched off, offline) → the PAN step as usual.
  startWithPrefill: async (): Promise<{ found: boolean; maskedPan?: string; prefill?: PanPrefill }> => {
    const r = await request<{ data?: any }>('POST', '/kyc/prefill/use', {}, false, 12000);
    return r?.data?.found ? r.data : { found: false };
  },

  // Step 1 of the funnel: verify the PAN (server/src/lib/panVerification.ts)
  // and get the details PAN Comprehensive returned for it, to pre-fill Step 2.
  // The server answers from its own PAN cache when it has seen this PAN
  // before — calling this again for the same PAN never costs a second paid
  // Aurix call. The server can wait up to 20s on Aurix, hence the timeout.
  verifyPan: async (pan: string) => {
    const result = (await request<{ data: PanVerifyResult }>('POST', '/kyc/pan/verify', { pan }, false, 30000)).data;
    // Never send the PAN itself to analytics — only that it verified.
    if (result?.verified) {
      upshotEvent('pan_verified', {
        source: result.source,
        ...(typeof result.aadhaarLinked === 'boolean' ? { aadhaarLinked: result.aadhaarLinked } : {}),
      });
    }
    return result;
  },

  // Application funnel
  createApplication: (payload: { amount: number; tenureMonths?: number; loanType?: string }) =>
    request('POST', '/applications', payload),
  listApplications: () => request('GET', '/applications'),
  getApplication: (id: string) =>
    request('GET', `/applications/${id}`).then((r: any) => { rememberOffers(r?.application?.offers); return r; }),
  updateApplication: (id: string, patch: Record<string, unknown>) => request('PATCH', `/applications/${id}`, patch),
  // "Refresh status" — pulls the lender's live status via Aurix's Fetch Lead
  // API instead of just re-reading our own DB-backed state. UAT only for now.
  refreshApplicationStatus: (id: string, opts?: { lenderApplicationId?: string; offerId?: string }) =>
    request('POST', `/applications/${id}/refresh-status`, opts, false, 20000),
  prequalify: async (id: string) => {
    // A real bureau/BRE call (Aurix) can take 25-30s — well beyond the default
    // 4s timeout. Allow 45s so real offers aren't lost to a client-side abort.
    const res = await request<{ offers: unknown[]; reason?: string | null; revasure?: RevasureResult | null }>(
      'POST',
      `/applications/${id}/prequalify`,
      undefined,
      false,
      45000,
    );
    rememberOffers(res?.offers);
    upshotEvent('eligibility_completed', { offerCount: (res?.offers ?? []).length });
    {
      // Offer facts from Aurix's eligible_offers response (lender names, amounts,
      // rates) — none of it personal data. PAN / DOB / address / bureau fields are
      // deliberately NOT shared with Upshot.
      const got = (res?.offers ?? []) as Offer[];
      if (got.length > 0) {
        const aprs = got.map((o) => o?.apr).filter((n): n is number => typeof n === 'number' && n > 0);
        const amounts = got.map((o) => o?.amount).filter((n): n is number => typeof n === 'number' && n > 0);
        const lenders = [...new Set(got.map((o) => offerPartner(o)).filter((n): n is string => !!n))];
        const best = aprs.length ? got.filter((o) => o?.apr === Math.min(...aprs))[0] : undefined;
        const topLender = best ? offerPartner(best) : undefined;
        upshotEvent('offers_got', {
          offerCount: got.length,
          ...(aprs.length ? { bestApr: Math.min(...aprs) } : {}),
          ...(amounts.length ? { maxAmount: Math.max(...amounts) } : {}),
          ...(lenders.length ? { lenders: lenders.slice(0, 8).join(', ') } : {}),
          ...(topLender ? { topLender } : {}),
        });
      }
    }
    // Zero offers: hand the screen the reason code so it shows our own copy, not lender text.
    return { ...res, reason: prequalifyReasonCode(res?.reason, (res?.offers ?? []).length) };
  },
  selectOffer: (id: string, offerId: string, emiOptionId?: string) =>
    request('POST', `/applications/${id}/offers/${offerId}/select`, emiOptionId ? { emiOptionId } : undefined),
  // Apply to a specific lender's offer — creates a tracked per-lender
  // application (returns { offer, lenderApplicationId, alreadyApplied }).
  // Revasure (AryseFin ONDC): does the lender want the customer to choose an amount first? (server lib/revasureAmount.ts)
  revasureAmountStep: (id: string, offerId: string): Promise<{ needsAmount: boolean; min?: number; max?: number; step?: number }> =>
    request('GET', `/applications/${id}/offers/${offerId}/revasure-amount`, undefined, false, 20000),
  // Send the chosen amount; the lender answers with an updated offer (10-30 s on staging).
  revasureSetAmount: (id: string, offerId: string, amount: number): Promise<{ offer: Offer }> =>
    request('POST', `/applications/${id}/offers/${offerId}/revasure-amount`, { amount }, false, 60000),
  applyOffer: (id: string, offerId: string, emiOptionId?: string) =>
    request('POST', `/applications/${id}/offers/${offerId}/apply`, emiOptionId ? { emiOptionId } : undefined).then((r: any) => {
      const o = knownOffers.get(offerId);
      // A repeat apply for the same lender+amount isn't a new selection.
      if (o && !r?.duplicate) {
        const tenure = o.emiOptions?.find((e) => e.id === emiOptionId)?.tenureMonths ?? o.emiOptions?.find((e) => e.recommended)?.tenureMonths;
        const partner = offerPartner(o);
        upshotEvent('offer_selected', {
          apr: o.apr, amount: o.amount,
          ...(typeof tenure === 'number' ? { tenureMonths: tenure } : {}),
          ...(partner ? { partner } : {}),
          ...(o.offerType ? { offerType: o.offerType } : {}),
          ...(o.offerLikelihood ? { offerLikelihood: o.offerLikelihood } : {}),
        });
      }
      return r;
    }),
  // Record the app-side outcome of a lender web flow: 'success' | 'failed' |
  // 'error'. Sets the application's internalStatus (shown as its own state in My
  // Loans); failed/error also mark the lender status failed. Pass
  // lenderApplicationId to target the exact application (falls back to latest).
  reportLenderOutcome: (id: string, offerId: string, outcome: 'success' | 'failed' | 'error', reason?: string, lenderApplicationId?: string | null) =>
    request('POST', `/applications/${id}/offers/${offerId}/outcome`, {
      outcome,
      ...(reason ? { reason } : {}),
      ...(lenderApplicationId ? { lenderApplicationId } : {}),
    }),
  // Back-compat: mark a per-lender application failed. Prefer reportLenderOutcome.
  failApplication: (id: string, offerId: string, reason?: string, lenderApplicationId?: string | null) =>
    request('POST', `/applications/${id}/offers/${offerId}/fail`, {
      ...(reason ? { reason } : {}),
      ...(lenderApplicationId ? { lenderApplicationId } : {}),
    }),
  handoff: (id: string) => request('POST', `/applications/${id}/handoff`),

  // Alternative-offers facility (Yubi/YMPL). On tapping the "Alternative offers"
  // tile the app mints a fresh partner redirect URL to open in the in-app
  // WebView. Always resolves (never throws for a graceful tile): check
  // `.altOffer.available`.
  altOfferRedirect: (
    applicationId: string,
  ): Promise<{
    altOffer: {
      available: boolean; provider: string; status: string; redirectUrl: string | null;
      pan?: string | null;
      // The funnel details we already hold, to prefill YMPL's hosted journey.
      prefill?: Record<string, string | number | null>;
      // When true, offers already exist and the journey resumes straight to its
      // offers page — the app keeps its loader up until offers show.
      resumeToOffers?: boolean;
      journeyStatus?: string | null;
    };
  }> =>
    request('POST', `/applications/${applicationId}/alt-offer`),

  // Record that the applicant tapped "Proceed" on the Yubi/YMPL offers page, so
  // it surfaces in My Loans with its date/time. Fire-and-forget.
  // Idempotent: the partner page re-emits "Proceed" on every resume (its own
  // auto-advance programmatically clicks Proceed), so we record + let the caller
  // toast only once per application per session. The server also stamps
  // appliedAt only once, so a duplicate POST is harmless either way.
  altOfferApplied: async (applicationId: string, lender?: string): Promise<{ applied: boolean; appliedAt: string | null; lender: string | null; alreadyApplied: boolean }> => {
    if (_appliedAltOffers.has(applicationId)) {
      return { applied: true, appliedAt: null, lender: lender ?? null, alreadyApplied: true };
    }
    _appliedAltOffers.add(applicationId);
    try {
      const r = await request<{ applied: boolean; appliedAt: string | null; lender: string | null }>(
        'POST', `/applications/${applicationId}/alt-offer/applied`, lender ? { lender } : {},
      );
      return { ...r, alreadyApplied: false };
    } catch (e) {
      _appliedAltOffers.delete(applicationId); // let a later Proceed retry on failure
      throw e;
    }
  },

  // Client feature flags (public). Fetched on launch to decide whether the
  // "Alternative offers" tile is shown at all.
  // supportPhone comes from the server's SUPPORT_PHONE setting (null when none is set).
  // The four card keys (cardOffer, cardPopup, cardPopupEveryDays, cardReferral) are read with readCardFlags():
  // a server that does not send them yet means "off".
  features: (): Promise<{ data: { altOffers: boolean; supportPhone?: { display: string; tel: string } | null } & Partial<CardFlags> }> => request('GET', '/config/features'),

  // ── Partner credit card offer + card referrals (see src/screens/cardoffer.tsx, refer.tsx) ──
  // Every failure is a CardApiError: `message` is the server's own sentence, `refusal` its code.
  /** The switches and the reward numbers, readable before login. */
  cardOffer: (): Promise<CardOfferInfo> =>
    cardRequest<Record<string, unknown>>('GET', '/card/offer').then(readCardOffer),
  /** Records the tap and returns the partner's page to open in the phone's browser. */
  cardClick: (placement: CardPlacement): Promise<{ url: string }> => cardRequest('POST', '/card/click', { placement }),
  /** The signed-in person's code, link, friends, rewards and payouts. */
  cardReferrals: (): Promise<ReferralSummary> => cardRequest('GET', '/card/referrals/me'),
  /** Save a friend's code on this account (`link` = it came with the install link). */
  applyReferralCode: (code: string, via: 'code' | 'link' = 'code'): Promise<{ referrerName: string }> =>
    cardRequest('POST', '/card/referrals/code', { code, via }),
  /** Ask for the reward that is ready; `summary` is a fresh cardReferrals(). */
  requestReferralPayout: (upiId: string): Promise<{ id: string; amount: number; summary: ReferralSummary }> =>
    cardRequest('POST', '/card/referrals/payouts', { upiId }),

  // KYC / loans / misc
  submitKyc: (method: 'aadhaar' | 'pan' | 'bank' | 'selfie', payload: Record<string, unknown> = {}) =>
    request('POST', `/kyc/${method}`, payload),
  listLoans: () => request('GET', '/loans'),
  getLoan: (id: string) => request('GET', `/loans/${id}`),
  payEmi: (loanId: string, repaymentId: string) => request('POST', `/loans/${loanId}/repayments/${repaymentId}/pay`),
  partners: () => request('GET', '/catalog/partners'),
  // Firm "pre-approved for you" offers shown at the top of Home on login. Auth'd,
  // active + unexpired, admin-ordered. Amounts in whole rupees.
  prequalifyingOffers: (): Promise<{ data: PrequalifyingOffer[] }> => request('GET', '/prequalifying-offers'),
  // Admin-tunable nudge timers (public). The app fetches this on launch/foreground.
  nudgeConfig: (): Promise<{ data: NudgeConfigDTO }> => request('GET', '/config/nudges'),
  emi: (amount: number, tenureMonths: number, rate: number) =>
    request('POST', '/tools/emi', { amount, tenureMonths, rate }),
  createTicket: (subject: string, type: 'query' | 'grievance' = 'query', body?: string, category?: 'privacy' | 'other') =>
    request('POST', '/support/tickets', { subject, type, body, ...(category ? { category } : {}) }),

  // Support tickets (Profile → Help & Support → the 'tickets' screen). Same endpoints as the
  // website's /account/support: raise a ticket, list your own, read one, add a message.
  raiseTicket: (input: { category: TicketCategory; subject: string; body: string; email?: string }): Promise<{ ticket: SupportTicket }> =>
    request('POST', '/support/tickets', { type: 'query', ...input }, false, TICKET_WRITE_TIMEOUT_MS),
  listTickets: (): Promise<{ tickets: SupportTicket[] }> => request('GET', '/support/tickets'),
  getTicket: (id: string): Promise<{ ticket: SupportTicket }> => request('GET', `/support/tickets/${id}`),
  addTicketMessage: (id: string, body: string): Promise<{ ticket: SupportTicket }> =>
    request('POST', `/support/tickets/${id}/messages`, { body }, false, TICKET_WRITE_TIMEOUT_MS),
};

// ── Partner credit card offer + card referrals: types and helpers ──────────────────────────────
export interface CardFlags {
  /** false = nothing about the card is shown anywhere. */
  cardOffer: boolean;
  cardPopup: boolean;
  /** The pop-up is shown at most once in this many days per install. */
  cardPopupEveryDays: number;
  cardReferral: boolean;
}
export const CARD_FLAGS_OFF: CardFlags = { cardOffer: false, cardPopup: false, cardPopupEveryDays: 7, cardReferral: false };

/** The card switches out of /config/features (or /card/offer). A key that is missing or malformed is off / 7 days. */
export function readCardFlags(data: unknown): CardFlags {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const days = Number(d.cardPopupEveryDays);
  return {
    cardOffer: d.cardOffer === true,
    cardPopup: d.cardOffer === true && d.cardPopup === true,
    cardPopupEveryDays: Number.isFinite(days) && days >= 0 ? days : CARD_FLAGS_OFF.cardPopupEveryDays,
    cardReferral: d.cardOffer === true && d.cardReferral === true,
  };
}

export interface CardOfferInfo extends CardFlags {
  /** Whole rupees for each friend who gets the card; 0 = the server sent none (show no number). */
  rewardPerFriend: number;
  friendsPerPayout: number;
  payoutAmount: number;
}
const wholeNumber = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
function readCardOffer(data: Record<string, unknown>): CardOfferInfo {
  return {
    ...readCardFlags(data),
    rewardPerFriend: wholeNumber(data?.rewardPerFriend),
    friendsPerPayout: wholeNumber(data?.friendsPerPayout),
    payoutAmount: wholeNumber(data?.payoutAmount),
  };
}

export type CardPlacement = 'home_banner' | 'popup' | 'card_screen' | 'profile';
export type ReferralFriendStatus = 'joined' | 'applied' | 'approved' | 'expired' | 'not_approved';
export type ReferralFriendReason = 'card_cancelled' | 'card_declined' | 'had_card_before' | 'rule_broken' | 'admin';
export interface ReferralFriend {
  id: string;
  /** Already privacy-safe ("Ravi K."). */
  name: string;
  status: ReferralFriendStatus;
  reason: ReferralFriendReason | null;
  joinedAt: string | null;
  appliedAt: string | null;
  approvedAt: string | null;
  closedAt: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  /** Whole rupees. */
  reward: number;
  paid: boolean;
}
export type ReferralPayoutStatus = 'requested' | 'checking' | 'paid' | 'rejected';
export interface ReferralPayout {
  id: string;
  amount: number;
  friends: number;
  status: ReferralPayoutStatus;
  /** For `rejected`: a sentence for the customer. */
  reason: string | null;
  upi: string | null;
  requestedAt: string | null;
  paidAt: string | null;
}
export interface ReferralSummary {
  programmeOn: boolean;
  blocked: boolean;
  payoutsPaused: boolean;
  code: string | null;
  link: string | null;
  linkOpens: number;
  rules: { rewardPerFriend: number; friendsPerPayout: number; friendDays: number; payoutAmount: number };
  progress: { approvedUnpaid: number; friendsPerPayout: number; towardNext: number; friendsToGo: number; earned: number; nextPayout: number; ready: boolean };
  totals: { friends: number; approved: number; paid: number; inRequest: number };
  friends: ReferralFriend[];
  payouts: ReferralPayout[];
  canRequest: boolean;
  cannotReason: null | 'blocked' | 'paused' | 'not_enough_friends' | 'open_request';
  referredBy: { name: string } | null;
  canEnterCode: boolean;
}

/** A refused card / referral call: `message` is the server's sentence for the customer, `refusal` its code (or null). */
export class CardApiError extends ApiError {
  constructor(status: number, message: string, public refusal: string | null, payload?: unknown) {
    super(status, message, payload);
  }
}

/** The card endpoints answer `{ success, data, message }`: hand back `data`, and turn a refusal into a CardApiError. */
async function cardRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    const r = await request<{ data?: T }>(method, path, body);
    return (r?.data ?? {}) as T;
  } catch (e) {
    if (e instanceof ApiError) {
      const p = (e.payload && typeof e.payload === 'object' ? e.payload : {}) as { message?: unknown; data?: { refusal?: unknown } };
      const refusal = typeof p.data?.refusal === 'string' ? p.data.refusal : null;
      throw new CardApiError(e.status, typeof p.message === 'string' && p.message ? p.message : e.message, refusal, e.payload);
    }
    throw e;
  }
}

// A ticket write can be slow when the database is (seen on dev, 22 Dec: the ticket was saved after 16 s while the
// app had given up at 12 s and showed an error, inviting a duplicate). Wait longer for these two writes.
const TICKET_WRITE_TIMEOUT_MS = 30_000;

/** Ticket topics: API values (server `TICKET_CATEGORIES`), shown translated. */
export const TICKET_CATEGORIES = ['application', 'repayments', 'documents', 'disbursement', 'fees', 'privacy', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export interface SupportTicket {
  id: string;
  ref: string; // public reference, e.g. SL-T-00042
  type: 'query' | 'grievance';
  category: string;
  subject: string;
  body: string | null; // the opening message
  status: 'open' | 'in_progress' | 'resolved';
  contactEmail: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  // Everything after the opening message: the customer's own follow-ups and our team's replies.
  messages: { id: string; author: 'customer' | 'team'; body: string; createdAt: string }[];
}

// ─────────────────────────── WS4 activity tracking ───────────────────────────
// Fire-and-forget instrumentation feeding the admin dashboard's funnel/analytics.
// These NEVER throw and NEVER block the UI — every call is wrapped and swallowed.
//
// Tracking posts to the same deployed dev API as everything else by default,
// so events from a physical device reach the live dashboard. Override with
// (globalThis).SWIFTLOAN_TRACK_BASE for local testing, e.g. 'http://10.0.2.2:4000/api'.
export const TRACK_BASE: string =
  (globalThis as any).SWIFTLOAN_TRACK_BASE ||
  (globalThis as any).SWIFTLOAN_API_BASE ||
  'http://dev-api.swiftloan.ai/api';

let sessionId: string | null = null;
export const getSessionId = () => sessionId;

// Low-level fire-and-forget POST. Short timeout; errors are silently ignored.
// The calls that are made BEFORE anyone is signed in: install attribution (the old per-process
// /track/install and the current first-launch /attribution/claim). Everything else needs a session.
const ANONYMOUS_TRACK_PATHS: ReadonlySet<string> = new Set(['/track/install', '/attribution/claim', '/attribution/resume']);

function trackPost(path: string, body: Record<string, unknown>): Promise<any> {
  // Activity is only tracked for a signed-in user (the server drops it otherwise, so
  // don't even send it). Install attribution is the anonymous exception.
  if (!accessToken && !ANONYMOUS_TRACK_PATHS.has(path)) return Promise.resolve({});
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
  return fetch(TRACK_BASE + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
    signal: ctrl ? ctrl.signal : undefined,
  })
    .then((r) => r.json().catch(() => ({})))
    .catch(() => ({}))
    .finally(() => { if (timer) clearTimeout(timer); });
}

export function trackSessionStart(deviceInfo: Record<string, unknown>): void {
  trackPost('/track/session/start', { device_info: deviceInfo }).then((r) => {
    const id = r?.data?.session_id ?? r?.session_id;
    if (id) sessionId = id;
  });
}

/**
 * The current anonymous tracking session id, if a session has started. Sent with
 * OTP verify so the server can attribute pre-login activity to the person who
 * just identified themselves.
 */
export function getTrackingSessionId(): string | null {
  return sessionId;
}

export function trackSessionEnd(pagesVisited?: number): void {
  if (!sessionId) return;
  trackPost('/track/session/end', { session_id: sessionId, pages_visited: pagesVisited });
}

/**
 * WS5: report the install once, on first launch. Nothing wrote AppDownload
 * before this, so install attribution ("did this person come from a campaign
 * link?") had no data at all. `contextToken` is the WS3 deep-link token when
 * the user arrived via a tracked link.
 */
export function trackInstall(
  platform: string,
  opts: { source?: string; campaignId?: string; referrer?: string; contextToken?: string } = {},
): void {
  trackPost('/track/install', {
    platform,
    source: opts.source ?? 'organic',
    campaign_id: opts.campaignId,
    referrer: opts.referrer,
    context_token: opts.contextToken,
    session_id: sessionId,
  });
}

export interface InstallClaim {
  matched: boolean;
  method: 'play_referrer' | 'clipboard' | 'ip_window' | null;
  download_id: string;
  source: string;
  /** Set when the install matched the link of a website visitor who left their application unfinished. */
  resume?: { token: string; first_name: string | null; phone: string; last_step: string } | null;
  /** A same-network match (not proof): the link probably had a website journey. Carries no personal data. */
  resume_hint?: boolean;
  /** With `resume_hint`: the step that journey reached (otp_only | pan_done | application_started). */
  hint_last_step?: string | null;
  /** The install came from a friend's card-referral link: their code, kept until the person signs in (utils/cardReferral.ts). */
  card_referral_code?: string | null;
}

/**
 * Install attribution: report the first launch and learn which link (if any) sent
 * this install. Replaces trackInstall for new installs — the server records exactly
 * one AppDownload per claim, matched or not. Resolves null on failure so the caller
 * can leave the "claimed" flag unset and try again on the next launch.
 */
export async function claimInstall(
  platform: string,
  signals: { installReferrer?: string | null; clipboard?: string | null; osVersion?: string | null } = {},
): Promise<InstallClaim | null> {
  const r = await trackPost('/attribution/claim', {
    platform,
    install_referrer: signals.installReferrer ?? null,
    clipboard: signals.clipboard ?? null,
    os_version: signals.osVersion ?? null,
  });
  return r?.success && r.data ? (r.data as InstallClaim) : null;
}

/**
 * The app was opened from a website visitor's own link (swiftloan://onboard?token=…): the saved journey for that
 * reference ID, or null when there is none (unknown, stale, or the network is down).
 */
export async function resumeFromLink(token: string): Promise<{ token: string; first_name: string | null; phone: string; last_step: string } | null> {
  const r = await trackPost('/attribution/resume', { token });
  return r?.success && r.data?.resume ? r.data.resume : null;
}

export function trackEvent(
  eventType: string,
  eventName: string,
  screen?: string,
  metadata?: Record<string, unknown>,
): void {
  trackPost('/track/event', {
    event_type: eventType,
    event_name: eventName,
    screen,
    session_id: sessionId,
    metadata,
  });
}

export function trackOnboardingStep(
  stepNumber: number,
  stepName: string,
  status: 'started' | 'completed' | 'skipped' | 'abandoned' | 'failed',
  timeSpentSeconds = 0,
): void {
  trackPost('/track/onboarding/step', {
    step_number: stepNumber,
    step_name: stepName,
    status,
    time_spent_seconds: timeSpentSeconds,
    session_id: sessionId,
  });
}

/**
 * Upload a profile photo: presign a direct-to-S3 PUT URL, upload the file
 * bytes straight to S3 (never proxied through our server), then confirm the
 * final URL so it's saved on the user record. Returns the updated user.
 */
export async function uploadAvatar(
  fileUri: string,
  contentType: 'image/jpeg' | 'image/png' | 'image/webp',
): Promise<Record<string, any>> {
  const { uploadUrl, publicUrl } = await api.presignAvatarUpload(contentType);
  const fileRes = await fetch(fileUri);
  const blob = await fileRes.blob();
  // No x-amz-acl: the bucket's Object Ownership is "Bucket owner enforced"
  // (rejects any ACL) and public read is already granted via bucket policy,
  // not per-object ACLs — matches the presign command's own PutObjectCommand.
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: blob as any,
  });
  // ApiError (not a plain Error) so the caller's `e instanceof ApiError` check
  // in profile.tsx actually shows this reason instead of a generic fallback.
  if (!putRes.ok) throw new ApiError(putRes.status, `Photo upload failed (${putRes.status})`);
  const { user }: any = await api.confirmAvatar(publicUrl);
  return user;
}

// WS3: resolve a context token (from an install deep link) into the saved
// journey — name, product, amount, and a ready-to-speak greeting. Returns null
// if the token is unknown/expired. Never throws.
export interface ContextPayload {
  token: string;
  name: string | null;
  city: string | null;
  product: string | null;
  amount: number | null; // rupees
  summary: string | null;
  source: string;
  greeting: string;
}
export async function fetchContext(token: string): Promise<ContextPayload | null> {
  try {
    const res = await fetch(`${API_BASE}/context/${encodeURIComponent(token)}`);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return (json && json.data) ? (json.data as ContextPayload) : null;
  } catch {
    return null;
  }
}

export function trackLoanStep(
  loanId: string | null,
  stepName: string,
  status: string,
  timeSpentSeconds = 0,
  holdReason?: string,
): void {
  trackPost('/track/loan/step', {
    loan_id: loanId,
    step_name: stepName,
    status,
    time_spent_seconds: timeSpentSeconds,
    hold_reason: holdReason,
  });
}

/* ── WS8: what the backend already knows about the signed-in user ──────────
 *
 * The non-deep-link path. Someone fills the website form, takes our callback,
 * then installs from the Play Store — arriving with only a phone number. This
 * fetches their history so the in-app voice agent can continue the conversation
 * instead of greeting them as a stranger.
 *
 * Phone is taken from the access token server-side, never sent by us: passing a
 * number would make it an open lookup of anyone's loan history.
 */
export interface UserContextInquiry {
  product: string | null;
  amount: number | null; // rupees
  amountLabel: string | null;
  city: string | null;
  summary: string | null;
  createdAt: string;
  source: string | null;
  campaign: string | null;
}

export interface UserContext {
  hasHistory: boolean;
  /** The signed-in account's own details — null only when there is no userId. */
  profile: {
    name: string | null;
    email: string | null;
    phone: string;
    dob: string | null;
    gender: string | null;
    city: string | null;
    pincode: string | null;
    employment: string | null;
    monthlyIncome: number | null;
    panOnFile: boolean;
  } | null;
  /** Details fetched from the mobile number are on this account (flags only). See server userContext.ts. */
  prefill?: { available: boolean; panAvailable: boolean } | null;
  /** The rest of what save_applicant_details collects, synced server-side. See userContext.ts. */
  applicantDraft: {
    residenceType: string | null; maritalStatus: string | null; qualification: string | null;
    company: string | null; loanPurpose: string | null; loanAmount: number | null;
    salaryMode: string | null; professionalType: string | null; companyEmail: string | null;
    businessEmail: string | null; addressLine1: string | null; addressLine2: string | null;
    landmark: string | null; district: string | null; state: string | null;
    monthlyObligations: number | null; alternateMobile: string | null; alternateEmail: string | null;
  } | null;
  /** The one clear, customer-facing signal: where this user's loan application stands. */
  applicationStatus: string | null;
  applicationStatusLabel: string;
  inquiries: UserContextInquiry[];
  application: {
    id: string; ref: string; status: string;
    amount: number | null; loanType: string | null; tenureMonths: number | null;
    offers: Array<{
      lenderName: string | null; apr: number | null; amount: number | null; emi: number | null;
      applied: boolean; status: string | null; statusLabel: string | null;
    }>;
  } | null;
  loan: {
    id: string; ref: string; partnerName: string | null;
    principal: number | null; apr: number | null; tenureMonths: number | null;
    emiAmount: number | null; status: string | null; outstanding: number | null;
  } | null;
}

/**
 * Never throws and never blocks a screen: a missing context just means the agent
 * opens generically, which is exactly how the app behaved before this existed.
 */
export async function fetchUserContext(): Promise<UserContext | null> {
  if (!accessToken) return null;
  try {
    const json = await request<{ data?: UserContext }>('GET', '/context/me');
    const data = (json as any)?.data ?? json;
    if (!data || typeof data !== 'object' || !('hasHistory' in data)) return null;
    // Only used locally as a gating flag (see store.ts) — never forwarded to
    // the voice agent itself; the pre-call get_user_context/lookup tool is
    // what actually reaches Ello. Allowlisted to exactly the fields the core
    // prompt's userContext section documents, rather than trusting whatever
    // /context/me happens to return.
    const d = data as UserContext;
    return {
      hasHistory: d.hasHistory,
      profile: d.profile,
      // Flags only (available / panAvailable). Left out, details_on_record never reached the voice agent.
      prefill: d.prefill ?? null,
      applicantDraft: d.applicantDraft,
      applicationStatus: d.applicationStatus,
      applicationStatusLabel: d.applicationStatusLabel,
      inquiries: d.inquiries,
      application: d.application,
      loan: d.loan,
    };
  } catch {
    return null;
  }
}
