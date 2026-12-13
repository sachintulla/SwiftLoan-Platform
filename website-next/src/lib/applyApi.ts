/**
 * Typed wrappers around the SAME `/api/users` and `/api/applications`
 * endpoints the mobile app uses (server/src/modules/{users,applications}.routes.ts)
 * — nothing new was added server-side for the application funnel itself, only
 * for login (see session.ts). Every call goes through authFetch, which
 * attaches the website's access token and silently refreshes it on expiry.
 */
import { authFetch, logout } from './session';
import {
  rememberOffers,
  upshotIdentifyServerUser,
  upshotOfferSelected,
  upshotOffersFetched,
  upshotPanVerified,
} from './upshot';

export interface Offer {
  id: string;
  amount: number;
  apr: number;
  emi: number;
  tenureMonths: number;
  processingFeeAmount: number | null;
  gstOnProcessingFee?: number | null;
  netDisbursalAmount: number | null;
  redirectionUrl: string | null;
  lenderName: string | null;
  lenderLogoUrl: string | null;
  recommended: boolean;
  // Real, backend-driven signals — mirrors offers.tsx's OfferCard exactly
  // (badgeText/recommended → the pill shown, offerLikelihood !== '0' → the
  // "High match" pill, lenderStatus → the applied-offer status label). These
  // were already returned by GET /:id/offers; this type just didn't expose
  // them, which is how the website ended up inventing a fake
  // `i === 0 ? 'High match' : 'Pending eligibility'` badge instead of using
  // the real thing.
  badgeText?: string | null;
  offerLikelihood?: string | null;
  lenderStatus?: string | null;
  applied?: boolean;
  selected?: boolean;
  partner?: { name: string } | null;
  emiOptions?: { id: string; tenureMonths: number; monthlyEmi: number }[];
}

/**
 * Lender-application statuses that mean "the lender has not confirmed the submission yet":
 * 'offers_ready' (the applicant tapped Apply — our own record, nothing reported by the lender)
 * and 'handoff' (the lender reports the journey started). 'handoff' is only ever set from the
 * lender's own report; our server never writes it. From 'under_review' on the lender has it.
 */
export const LENDER_PENDING_STATUSES = ['offers_ready', 'handoff'];
export function isLenderPending(status: string | null | undefined): boolean {
  return !!status && LENDER_PENDING_STATUSES.includes(status);
}

/**
 * The applicant tapped Apply (the offer is `applied`) but the lender has not confirmed it —
 * they opened the lender's page and came back without finishing (e.g. never entered the OTP).
 * They can resume the SAME lender page, so the offers list keeps these and shows "Re-apply".
 * Once the lender reports progress this turns false and the offer leaves the list as committed.
 */
export function offerNeedsReapply(o: Pick<Offer, 'applied' | 'lenderStatus' | 'redirectionUrl'>): boolean {
  return !!o.applied && isLenderPending(o.lenderStatus) && !!o.redirectionUrl;
}

export interface LoanApplication {
  id: string;
  ref: string;
  status: string;
  // Why prequalify landed on zero offers — a reason CODE ('not_eligible' | 'duplicate' |
  // 'technical'), never lender-written text; the offers page maps it to our own copy. Older rows may
  // hold a sentence, which is ignored. Null otherwise (offers exist, or prequalify hasn't run yet).
  prequalifyReason?: string | null;
  amount: number;
  tenureMonths: number;
  updatedAt: string;
  offers?: Offer[];
  loan?: { id: string } | null;
  lenderApplications?: {
    id: string;
    offerId?: string;
    status: string;
    lenderName: string | null;
    amount: number;
    apr: number | null;
    emi: number | null;
    tenureMonths: number | null;
    redirectionUrl: string | null;
    appliedAt: string;
    updatedAt?: string;
  }[];
  /** Partner (Yubi / YMPL) referrals the applicant proceeded with — each is a row in My Applications. */
  partnerReferrals?: {
    id: string;
    applicationId: string;
    appliedAt: string | null;
    appliedLender: string | null;
    lastStatus: string | null;
  }[];
}

export async function fetchMe() {
  const res = await authFetch('/api/website/auth/me');
  // A returning visitor (session restored from the cookie) never goes through OTP again.
  upshotIdentifyServerUser(res?.data?.user);
  return res;
}

/**
 * Short-lived proof that this browser session is signed in (i.e. passed the OTP), for the voice
 * agent to send back with its customer-lookup tools. Null when signed out or on any failure.
 */
export async function fetchLookupGrant(): Promise<string | null> {
  try {
    const res = await authFetch('/api/context/lookup-grant');
    const grant = res?.data?.grant;
    return typeof grant === 'string' && grant ? grant : null;
  } catch {
    return null;
  }
}

/** GET /api/users/me/deletion-check — whether the account may be deleted now (not once a loan is approved or disbursed). */
export async function deletionCheck(): Promise<{ allowed: boolean; reason: string | null }> {
  const body = (await authFetch('/api/users/me/deletion-check')) as { allowed?: boolean; reason?: string | null } | null;
  return { allowed: body?.allowed !== false, reason: body?.reason ?? null };
}

/**
 * DELETE /api/users/me — permanently erase the account. The reason is mandatory from the website and is
 * stored anonymously server-side. On success the local session is cleared too.
 */
export async function deleteAccount(input: { reason: string; details?: string }) {
  await authFetch('/api/users/me', { method: 'DELETE', body: JSON.stringify({ ...input, source: 'website' }) });
  await logout();
}

/** PATCH /api/users/me — the exact field set mobile's basic/moredetails/basicpan screens save. */
export async function patchProfile(patch: Record<string, unknown>) {
  const body = await authFetch('/api/users/me', { method: 'PATCH', body: JSON.stringify(patch) });
  // Name / email are only known after the About You step — push them so the Upshot profile isn't blank.
  upshotIdentifyServerUser(body.user);
  return body.user;
}

/**
 * Optional email verification (profile page). `email` given = the server saves it as the account's
 * email (unverified) and sends the code there, so the visitor does not have to Save first.
 * Errors carry the server's own sentence (400 / 409 / 429 / 502) and its `status`.
 */
export async function requestEmailVerification(
  email?: string,
): Promise<{ email: string; expiresInSeconds?: number; alreadyVerified?: boolean }> {
  const body = await authFetch('/api/users/me/email/verify/request', {
    method: 'POST',
    body: JSON.stringify(email ? { email } : {}),
  });
  return body?.data ?? body;
}

export async function confirmEmailVerification(code: string): Promise<{ email: string; verified: boolean }> {
  const body = await authFetch('/api/users/me/email/verify/confirm', { method: 'POST', body: JSON.stringify({ code }) });
  return body?.data ?? body;
}

export async function createApplication(payload: {
  amount: number;
  tenureMonths?: number;
  purpose?: string;
  employment?: string;
  monthlyIncome?: number;
  residenceType?: string;
}) {
  const body = await authFetch('/api/applications', { method: 'POST', body: JSON.stringify(payload) });
  return body.application as LoanApplication;
}

export async function patchApplication(id: string, patch: { amount?: number; tenureMonths?: number; usePanOnFile?: boolean }) {
  const body = await authFetch(`/api/applications/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  return body.application as LoanApplication;
}

export async function getApplication(id: string) {
  return (await getApplicationWithSearch(id)).application;
}

/**
 * Revasure's lenders are asked in the background after the eligibility check (30-75 s); the server
 * reports that search as `revasureOffers.state`. While it is 'searching', the offers page checks again.
 */
function revasureSearchingOf(body: unknown): boolean {
  return (body as { revasureOffers?: { state?: unknown } } | null)?.revasureOffers?.state === 'searching';
}

export async function getApplicationWithSearch(id: string) {
  const body = await authFetch(`/api/applications/${id}`);
  rememberOffers(body.application?.offers);
  return {
    application: body.application as LoanApplication,
    revasureSearching: revasureSearchingOf(body),
    // Live search status for the searching card: started, lenders asked, offers found.
    revasureInfo: (body?.revasureOffers ?? null) as { startedAt?: string; lendersAsked?: number; offerCount?: number } | null,
  };
}

/** Profile photo: presigned S3 PUT, then confirm — the same flow as the app (src/api/client.ts uploadAvatar). */
export async function uploadAvatar(file: File) {
  const contentType = file.type as 'image/jpeg' | 'image/png' | 'image/webp';
  const { uploadUrl, publicUrl } = await authFetch('/api/users/me/avatar/presign', {
    method: 'POST',
    body: JSON.stringify({ contentType }),
  });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: file });
  if (!put.ok) throw new Error(`Photo upload failed (${put.status})`);
  const body = await authFetch('/api/users/me/avatar', { method: 'PATCH', body: JSON.stringify({ avatarUrl: publicUrl }) });
  return body.user;
}

export async function removeAvatar() {
  const body = await authFetch('/api/users/me/avatar', { method: 'DELETE' });
  return body.user;
}

export async function listApplications() {
  const body = await authFetch('/api/applications');
  return body.applications as LoanApplication[];
}

export async function prequalify(id: string) {
  return (await prequalifyWithSearch(id)).offers;
}

export async function prequalifyWithSearch(id: string) {
  const body = await authFetch(`/api/applications/${id}/prequalify`, { method: 'POST' });
  upshotOffersFetched(body.offers);
  return { offers: body.offers as Offer[], revasureSearching: revasureSearchingOf(body) };
}

/**
 * Apply to a lender's offer — mirrors offers.tsx exactly: this single call
 * both records the per-lender application AND marks the offer `selected`, so
 * it covers the mock/fallback path's `/handoff` precondition too. The caller
 * branches on `offer.redirectionUrl` afterward to decide the next screen.
 */
export async function applyOffer(applicationId: string, offerId: string) {
  const body = await authFetch(`/api/applications/${applicationId}/offers/${offerId}/apply`, { method: 'POST' });
  // A repeat apply for the same lender+amount isn't a new selection.
  if (!body?.duplicate) upshotOfferSelected(offerId);
  return body as { lenderApplicationId?: string; duplicate?: boolean; redirectionUrl?: string | null };
}

export async function reportLenderOutcome(
  applicationId: string,
  offerId: string,
  outcome: 'success' | 'failed' | 'error',
  reason?: string,
  lenderApplicationId?: string | null,
) {
  const path = outcome === 'success'
    ? `/api/applications/${applicationId}/offers/${offerId}/outcome`
    : `/api/applications/${applicationId}/offers/${offerId}/fail`;
  return authFetch(path, { method: 'POST', body: JSON.stringify({ outcome, reason, lenderApplicationId }) });
}

/** Mock/fallback path only (no redirectionUrl on the offer) — creates the loan instantly. */
export async function handoff(applicationId: string) {
  const body = await authFetch(`/api/applications/${applicationId}/handoff`, { method: 'POST' });
  return body.loan;
}

export async function patchNotifications(patch: { loanUpdates?: boolean; securityAlerts?: boolean; promoOffers?: boolean }) {
  const body = await authFetch('/api/users/me/notifications', { method: 'PATCH', body: JSON.stringify(patch) });
  return body.user;
}

export async function refreshApplicationStatus(applicationId: string, lenderApplicationId?: string | null) {
  // One LoanApplication can hold several lender applications (a different offer each) —
  // the server needs to know WHICH one, or it always queries the lender with no offer code.
  const body = await authFetch(`/api/applications/${applicationId}/refresh-status`, {
    method: 'POST',
    body: JSON.stringify({ lenderApplicationId: lenderApplicationId ?? undefined }),
  });
  // A failed lender call degrades server-side to "return what we already
  // knew" (see applications.routes.ts) rather than a thrown error — surface
  // that as a soft warning, not a broken page.
  return { application: body.application as LoanApplication, refreshError: body.refreshError as string | undefined };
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
  // The account already has a verified PAN on file, and whether the one just
  // entered is the same. When a DIFFERENT PAN is on file, Step 1 asks before
  // letting the mismatched PAN (and the old account's identity) go forward.
  panOnFile?: boolean;
  samePanOnFile?: boolean;
  maskedPanOnFile?: string | null;
}

/**
 * Step 1: verify the PAN (server/src/lib/panVerification.ts). The server
 * answers from its own PAN cache when it has seen this PAN before, and only
 * then calls the paid Aurix PAN Comprehensive API — so calling this again for
 * the same PAN (back/forward, "Update details") costs nothing.
 */
export async function verifyPan(pan: string) {
  const body = await authFetch('/api/kyc/pan/verify', { method: 'POST', body: JSON.stringify({ pan }) });
  // Never the PAN itself — only that it verified.
  upshotPanVerified(body.data);
  return body.data as PanVerifyResult;
}

/**
 * Starting an application: use the details the server fetched from the mobile number at login (Digitap,
 * server/src/lib/mobilePrefill.ts) INSTEAD of the PAN step. `found` → a masked PAN (never the PAN) and the
 * Step 2 pre-fill; the server keeps the real PAN and attaches it to the application itself.
 * `{found:false}` (nothing fetched, switched off, not signed in) → Step 1 as usual.
 */
export async function startWithLoginPrefill(): Promise<{ found: boolean; maskedPan?: string; prefill?: PanPrefill }> {
  const body = await authFetch('/api/kyc/prefill/use', { method: 'POST', body: '{}' });
  return body?.data?.found ? body.data : { found: false };
}

// ── Support tickets ──────────────────────────────────────────────────────────

export type TicketCategory = 'repayments' | 'documents' | 'privacy' | 'disbursement' | 'fees' | 'application' | 'other';
export type TicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicket {
  id: string;
  /** Public reference, e.g. SL-T-00042. */
  ref: string;
  type: 'query' | 'grievance';
  category: TicketCategory;
  subject: string;
  body: string | null;
  status: TicketStatus;
  applicationId: string | null;
  /** The team's latest reply. Older servers send only this; newer ones send the whole conversation in `messages`. */
  adminNote: string | null;
  /** Where replies to this ticket are also emailed, when the customer gave an address. */
  contactEmail?: string | null;
  /** Everything said after the opening message (`body`), oldest first. */
  messages?: TicketMessage[];
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface TicketMessage {
  id: string;
  author: 'customer' | 'team';
  body: string;
  createdAt: string;
}

export async function listTickets(): Promise<SupportTicket[]> {
  const body = await authFetch('/api/support/tickets');
  return body.tickets as SupportTicket[];
}

export async function createTicket(payload: {
  type: 'query' | 'grievance';
  category: TicketCategory;
  subject: string;
  body: string;
  applicationId?: string;
  /** Optional: where to email the team's replies. */
  email?: string;
}): Promise<SupportTicket> {
  const body = await authFetch('/api/support/tickets', { method: 'POST', body: JSON.stringify(payload) });
  return body.ticket as SupportTicket;
}

/** Add a message to one of the customer's own tickets. Returns the ticket with its conversation. */
export async function addTicketMessage(ticketId: string, message: string): Promise<SupportTicket> {
  const body = await authFetch(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body: message }),
  });
  return body.ticket as SupportTicket;
}
