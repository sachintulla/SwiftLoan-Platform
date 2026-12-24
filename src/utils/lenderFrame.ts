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

// ── AryseFin's "bank details" screen, shown in our own style ────────────────────────────────────────────
// Their page (/ondc/bankdetails) stays live underneath, because only that page can carry on with the
// lender. Our form sits on top; on Continue the app types the four values into their form and presses
// their Next. The values go from the phone straight into the lender's page: they are never sent to
// SwiftLoan's server and never stored by the app.

/** The path of AryseFin's bank-details screen. */
export function isRevasureBankPath(path: string | null | undefined): boolean {
  return (path || '').replace(/\/+$/, '') === '/ondc/bankdetails';
}

/** The two account types their form offers, spelled exactly as their page spells them. */
export type BankAccountType = 'Saving' | 'Current';
export const BANK_ACCOUNT_TYPES: BankAccountType[] = ['Saving', 'Current'];

export interface BankDetails {
  name: string;
  type: BankAccountType | '';
  ifsc: string;
  account: string;
}
export type BankField = keyof BankDetails;

/** The values as they are sent: name with single spaces, IFSC in capitals without spaces, digits only. */
export function tidyBankDetails(d: BankDetails): BankDetails {
  return {
    name: d.name.trim().replace(/\s+/g, ' '),
    type: d.type,
    ifsc: d.ifsc.replace(/\s/g, '').toUpperCase(),
    account: d.account.replace(/\D/g, ''),
  };
}

/** Which fields are wrong, by the SAME rules their page applies (so it never refuses what we send). */
export function bankDetailErrors(input: BankDetails): BankField[] {
  const d = tidyBankDetails(input);
  const bad: BankField[] = [];
  if (d.name.length < 2) bad.push('name');
  if (!BANK_ACCOUNT_TYPES.includes(d.type as BankAccountType)) bad.push('type');
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.ifsc)) bad.push('ifsc');
  if (!/^\d{9,18}$/.test(d.account)) bad.push('account');
  return bad;
}

/** How long we wait for their page to take the details and move on before showing their page instead. */
export const BANK_SEND_MAX_MS = 45_000;

/**
 * The script that types the details into their form and presses their Next. It answers with a
 * BANK_FILLED message: ok = their form took every value and Next was pressed; otherwise a reason,
 * and the caller shows their page as it is. Their inputs are React-controlled, so the value is set
 * through the native setter and announced with an input event.
 */
export function bankFillScript(input: BankDetails): string {
  const v = JSON.stringify(tidyBankDetails(input));
  return `
(function () {
  var v = ${v};
  var post = function (ok, reason) { try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'BANK_FILLED', ok: ok, reason: reason || '' })); } catch (e) {} };
  var setVal = function (el, val) {
    var d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    d.set.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  var tries = 0;
  var run = function () {
    try {
      var n = document.getElementById('accountname'), i = document.getElementById('IFSC'), a = document.getElementById('accountNumber');
      var t = document.querySelector('input[name="accountType"]');
      if (!n || !i || !a || !t) { if (++tries < 20) return setTimeout(run, 300); return post(false, 'form not found'); }
      if (n.readOnly || i.readOnly || a.readOnly) return post(false, 'form is read only');
      setVal(n, v.name); setVal(i, v.ifsc); setVal(a, v.account);
      t.click();
      setTimeout(function () {
        try {
          var ds = document.querySelectorAll('div');
          for (var k = 0; k < ds.length; k++) if (ds[k].children.length === 0 && (ds[k].textContent || '').trim() === v.type) { ds[k].click(); break; }
        } catch (e) {}
        setTimeout(function () {
          try {
            if (n.value !== v.name || i.value !== v.ifsc || a.value !== v.account || t.value !== v.type) return post(false, 'values not accepted');
            var bs = document.querySelectorAll('button');
            for (var b = 0; b < bs.length; b++) if ((bs[b].textContent || '').trim() === 'Next') { bs[b].click(); return post(true); }
            post(false, 'no Next button');
          } catch (e) { post(false, 'error'); }
        }, 300);
      }, 300);
    } catch (e) { post(false, 'error'); }
  };
  run();
})(); true;`;
}

// ── A lender step closed, and AryseFin's page is still waiting for the lender's answer ──────────────────
// Their page waits for the lender's result with no time limit ("Please wait" for ever if the lender never
// answers, as mPokket's test system did on 14 Dec 2026). After this long on the SAME screen since the
// step closed, we show our own "still checking" card with a way out. It never stops their page: the
// answer still moves it on if it arrives.
export const STEP_WAIT_MAX_MS = 150_000;

/** Whether their page is still on the screen it was on when the lender step closed (i.e. no answer yet). */
export function stillOnSameScreen(pathAtClose: string | null | undefined, pathNow: string | null | undefined): boolean {
  const tidy = (p: string | null | undefined) => (p || '').replace(/\/+$/, '');
  return pathAtClose != null && tidy(pathAtClose) === tidy(pathNow);
}

// ── Coming back to a journey that already got past the summary ─────────────────────────────────────────
// When AryseFin's page loads it asks its server where this customer's journey with the lender stands
// (…/setFrontendContext). If the lender had already approved the KYC (or a later step), their page moves
// on to that step BY ITSELF after showing the summary for a moment. Pressing its Next in that moment
// (what we do for a first visit) starts the KYC step again and leaves the page waiting for an answer the
// lender never sends twice ("Please wait" for ever, seen with Chinmay on 14 Dec 2026). So we read the
// same answer and, when the journey is past the summary, leave their page alone.

/** What the page-side hook reports about AryseFin's answer (never the answer itself). */
export interface ResumeFacts {
  /** `api` of a single latest message ("/on_select", "/on_init"…), when the answer is one message. */
  api?: string | null;
  /** `api` of the first of two messages (content1), when the answer is a pair. */
  firstApi?: string | null;
  /** The second message (content2) carries a form result with a submission id (e.g. KYC approved). */
  hasSubmission?: boolean;
}

/** True when their page will move on from the summary by itself, so its Next must not be pressed. */
export function pageResumesItself(f: ResumeFacts | null | undefined): boolean {
  if (!f) return false;
  return f.hasSubmission === true || f.api === '/on_init' || f.firstApi === '/on_init';
}

/**
 * Runs before their page's own scripts: watches for the answer to …/setFrontendContext (their page asks
 * with XMLHttpRequest) and reports the three facts above as a RESUME_STATE message. It changes nothing
 * about the request or the answer.
 */
export const RESUME_BRIDGE = `
(function () {
  try {
    var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { try { this.__slUrl = String(u || ''); } catch (e) {} return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      var x = this;
      try {
        if (/\\/setFrontendContext(\\?|$)/.test(x.__slUrl || '')) {
          x.addEventListener('load', function () {
            try {
              var d = JSON.parse(x.responseText) || {};
              var sub = false;
              try { var c = JSON.parse((d.content2 && d.content2.content) || '{}'); sub = !!c.message.order.items[0].xinput.form_response.submission_id; } catch (e) {}
              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'RESUME_STATE', api: d.api || null, firstApi: (d.content1 && d.content1.api) || null, hasSubmission: sub }));
            } catch (e) {}
          });
        }
      } catch (e) {}
      return send.apply(this, arguments);
    };
  } catch (e) {}
  true;
})();
`;
