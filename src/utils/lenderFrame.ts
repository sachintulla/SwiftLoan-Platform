/**
 * A Revasure (AryseFin ONDC) offer opens AryseFin's one-lender page. That page opens the lender's
 * KYC step in a NEW TAB (window.open). In the app the KYC goes to the phone's browser and the
 * customer is told so first (same rule as the website's lib/lenderFrame.ts).
 */
export function isRevasureLenderUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const m = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec(url.trim());
  return !!m && (m[1] || '').startsWith('/ondc/loanapprovefetch');
}

/** The note, with the lender's name in it. */
export function kycNewTabText(template: string, lender: string): string {
  return template.replace('{lender}', lender);
}

/**
 * Whether a lender link opens inside the app's lender screen (else the phone's browser).
 * The in-app viewer loads https only. The one exception is Revasure's STAGING page (plain http on
 * an IP) in an Android debug build, whose network config (android/app/src/debug) allows that address.
 * iOS cannot make an exception for an IP address, so there it still opens in the browser.
 */
export function opensInApp(url: string, platform: string, debugBuild: boolean): boolean {
  if (/^https:\/\//i.test(url)) return true;
  return debugBuild && platform === 'android' && isRevasureLenderUrl(url);
}

/**
 * Where AryseFin's one-lender page is, read from its path (it is a single-page app that changes
 * screens without reloading):
 *  - summary:     its offer-summary screen ("Amount you get / pay", Next). We show our own review over it.
 *  - waiting:     still deciding where to go. Keep the loading card.
 *  - amount_form: its own amount form is on screen. For lenders whose amount it sends BY ITSELF
 *                 (mPokket, TrueFund…) the form only flashes by before the summary, so the caller keeps
 *                 waiting; for any other lender it is a real screen and is shown if it stays.
 *  - other:       any later or different screen (bank details, rejection…). Show it.
 */
export type RevasureRoute = 'summary' | 'waiting' | 'amount_form' | 'other';
export function revasureRoute(path: string | null | undefined, hasAmountForm = false): RevasureRoute {
  const p = (path || '').replace(/\/+$/, '');
  if (p === '/ondc/loanoffer') return 'summary';
  if (p === '/ondc/loanapprovefetch') return 'waiting';
  if (p === '/ondc/loanapproval') return hasAmountForm ? 'amount_form' : 'waiting';
  return 'other';
}

/** Lenders AryseFin's page sends the amount for by itself (same list as the server's AUTO_AMOUNT_LENDERS). */
export function isAutoAmountLender(bppId: string | null | undefined): boolean {
  return /paywithr\.io|creditsea|truefund|mpokket/i.test(bppId || '');
}

/** How long their own amount form must stay on screen before we show it instead of our loading card. */
export const AMOUNT_FORM_SETTLE_MS = 4_000;

/**
 * What to do when sending the chosen amount fails (server lib/revasureAmount.ts):
 *  - continue: the lender no longer wants an amount (409 not_needed) → carry on to its page.
 *  - refresh:  the offer is gone or changed (404) → load the application again and use the same
 *              lender's current offer.
 *  - retry:    anything else (lender refused / slow / offline) → show the "try again" message.
 */
export type AmountFailure = 'continue' | 'refresh' | 'retry';
export function amountFailureAction(err: unknown): AmountFailure {
  const e = err as { status?: number; payload?: { code?: string } } | null;
  if (e?.status === 409 && e.payload?.code === 'not_needed') return 'continue';
  if (e?.status === 404) return 'refresh';
  return 'retry';
}
