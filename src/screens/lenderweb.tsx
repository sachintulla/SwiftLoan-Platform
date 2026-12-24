import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking, BackHandler, Image, ScrollView } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { Screen, AppHeader, RUBY_CLEARANCE } from '../components/Frame';
import { Icon } from '../components/Icon';
import { LogoLockup } from '../components/Logo';
import { colors, font } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { isRevasureLenderUrl, kycNewTabText, revasureRoute, isAutoAmountLender, AMOUNT_FORM_SETTLE_MS, isRevasureBankPath, bankFillScript, BANK_SEND_MAX_MS, STEP_WAIT_MAX_MS, stillOnSameScreen, pageResumesItself, RESUME_BRIDGE, type BankDetails } from '../utils/lenderFrame';
import RevasureOfferReview from '../components/RevasureOfferReview';
import RevasureBankForm from '../components/RevasureBankForm';
import LenderStillChecking from '../components/LenderStillChecking';
import { PrimaryButton } from '../components/Controls';
import { lenderInitials } from '../components/ApplyConfirm';
import { api } from '../api/client';

// URL fragments that a lender's page uses to signal the flow ended badly —
// the user cancelled, was declined, or hit an error page. Matched against the
// navigated URL so we can mark the application failed even when the webhook
// never tells us (many lender web flows only redirect, they don't call back).
const FAIL_URL = /(fail|failure|error|cancel|declin|reject|abort|timeout|expired)/i;
// A lender page reaching one of these URLs is a positive terminal — the
// application went through. Reported to the agent as a 'completed' flow so it
// can congratulate the user instead of nudging them to keep going.
const SUCCESS_URL = /(success|approved|complete|thank|congrat|disburs|submitted)/i;

/**
 * Injected into the lender page so the app can read what the page is actually
 * showing — its title, a short text snapshot, and any in-page script error.
 * This is what lets the Ello voice agent describe the live web flow ("the
 * lender is asking for your bank details", "the page hit an error") instead of
 * only knowing the load succeeded. Posts structured messages on the standard
 * ReactNativeWebView channel; handleMessage routes them into lenderWebFlow.
 */
const INJECTED_BRIDGE = `
(function () {
  try {
    var post = function (o) { try { window.ReactNativeWebView.postMessage(JSON.stringify(o)); } catch (e) {} };
    var snapshot = function (reason) {
      var body = (document.body && document.body.innerText) || '';
      post({ type: 'FLOW_SNAPSHOT', reason: reason, title: document.title || '', url: location.href, text: body.replace(/\\s+/g, ' ').trim().slice(0, 600) });
    };
    window.addEventListener('error', function (e) {
      post({ type: 'FLOW_ERROR', message: (e && e.message) || 'script error', url: location.href });
    }, true);
    if (document.readyState === 'complete') snapshot('ready');
    else window.addEventListener('load', function () { snapshot('load'); });
  } catch (e) {}
  true;
})();
`;

/**
 * In-app browser for a lender's application page. Opened when a user applies to
 * an offer that carries a redirection URL (e.g. Aurix's OfferRedirectionUrl).
 *
 * We parse the web flow's activity — load errors, HTTP errors, a crashed web
 * content process, and failure/cancel redirect URLs — and, on any of those,
 * mark THAT lender's per-lender application as failed (POST …/offers/:id/fail),
 * since the KFT webhook doesn't report these client-side dead-ends. Returning
 * lands the user on My Loans, where the lender now shows "Failed".
 */
/**
 * Injected into a lender step opened on top (AryseFin's window.open): window.close() and self.close()
 * tell the app to close that screen, since a web view cannot close its own window.
 */
const CLOSE_BRIDGE = `(function () {
  var post = function () { try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CLOSE_WINDOW' })); } catch (e) {} };
  try { window.close = post; } catch (e) {}
  try { Object.defineProperty(window, 'close', { value: post, writable: true, configurable: true }); } catch (e) {}
  // A page that ends with "you may close the window" (and no button) cannot be closed by the customer
  // here, so tell the app once when that sentence appears.
  var hinted = false;
  setInterval(function () {
    if (hinted) return;
    try {
      var text = (document.body && document.body.innerText) || '';
      if (/(you (may|can) (now )?close (the|this) window|close this window)/i.test(text)) {
        hinted = true;
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'CLOSE_HINT' }));
      }
    } catch (e) {}
  }, 700);
})(); true;`;

/** How long a finished lender step stays on screen ("KYC done… you may close the window") before going back. */
const STEP_DONE_CLOSE_MS = 1800;

/**
 * Revasure (AryseFin) only: reports which of the page's screens is showing (it changes screens without
 * reloading), whether its Next button is there, whether its own amount form is on screen, and whether its
 * bank-details form is on screen and can be typed into.
 */
const ROUTE_BRIDGE = `
(function () {
  try {
    var last = '';
    var tick = function () {
      var hasNext = false, hasAmountForm = false, hasBankForm = false;
      try {
        var bs = document.querySelectorAll('button');
        for (var i = 0; i < bs.length; i++) if ((bs[i].textContent || '').trim() === 'Next') hasNext = true;
        hasAmountForm = !!document.querySelector('input[placeholder="Enter Loan Amount"]');
        var acc = document.getElementById('accountNumber');
        hasBankForm = !!acc && !acc.readOnly && !!document.getElementById('IFSC') && !!document.getElementById('accountname');
      } catch (e) {}
      var sig = location.pathname + '|' + hasNext + '|' + hasAmountForm + '|' + hasBankForm;
      if (sig === last) return;
      last = sig;
      try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ROUTE', path: location.pathname, hasNext: hasNext, hasAmountForm: hasAmountForm, hasBankForm: hasBankForm })); } catch (e) {}
    };
    setInterval(tick, 400);
    tick();
  } catch (e) {}
  true;
})();
`;

/** Presses the page's own Next button (it saves its stage and opens the lender's KYC step). */
const PRESS_NEXT = `
(function () {
  var ok = false;
  try {
    var bs = document.querySelectorAll('button');
    for (var i = 0; i < bs.length; i++) if ((bs[i].textContent || '').trim() === 'Next') { bs[i].click(); ok = true; break; }
  } catch (e) {}
  try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'NEXT_PRESSED', ok: ok })); } catch (e) {}
  true;
})();
`;

/** Longest our cover may hide a Revasure page that never reaches a known screen. */
const REVIEW_WAIT_MAX_MS = 45_000;

/** Longest the full loading card may cover the lender page. */
const COVER_MAX_MS = 10_000;

/** The SwiftLoan card shown while the lender's page first opens. */
function LenderLoadingCard({ lender, logo, progress, opening, secure }: { lender: string; logo: string; progress: number; opening: string; secure: string }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const pct = Math.max(8, Math.min(100, Math.round(progress * 100)));
  return (
    <View style={styles.cover} pointerEvents="none" accessibilityRole="progressbar" accessibilityLabel={opening}>
      <View style={styles.coverCard}>
        <View style={styles.coverLogo}>
          {logo && !logoFailed ? (
            <Image source={{ uri: logo }} style={styles.coverLogoImg} resizeMode="contain" onError={() => setLogoFailed(true)} />
          ) : (
            <Text style={[font(800), styles.coverInitials]}>{lenderInitials(lender)}</Text>
          )}
        </View>
        <Text style={[font(800), styles.coverTitle]} numberOfLines={2}>{opening}</Text>
        <View style={styles.coverTrack}>
          <View style={[styles.coverFill, { width: `${pct}%` }]} />
        </View>
        <View style={styles.coverSecure}>
          <Icon name="verified_user" size={15} color={colors.primary} />
          <Text style={[font(500), styles.coverSecureText]}>{secure}</Text>
        </View>
      </View>
    </View>
  );
}

export default function LenderWeb() {
  const { state, mergeApiContext, go } = useStore();
  const url = state.webUrl;
  const [loading, setLoading] = useState(true);
  // The full loading card covers only the FIRST load. Later loads (the lender's page moving between its
  // own steps) show just a thin progress line, so the page stays readable. The card never stays more
  // than COVER_MAX_MS, even if the page never reports that it finished.
  const [firstLoaded, setFirstLoaded] = useState(false);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => setFirstLoaded(true), COVER_MAX_MS);
    return () => clearTimeout(id);
  }, []);
  const [failed, setFailed] = useState<string | null>(null);
  // Report at most once per visit — several webview callbacks can fire for one
  // failure (onError + onHttpError, etc.).
  const reportedRef = useRef(false);

  const toLoans = () => go('loans');
  const lender = state.webTitle || 'the lender';
  const t = useT();
  // Revasure (AryseFin) opens the lender's KYC with window.open: show it on an in-app
  // screen while AryseFin's page keeps waiting here, and tell the customer first.
  const revasure = isRevasureLenderUrl(url);
  // Revasure: AryseFin's page runs underneath (it must stay live to receive the lender's answers), but its
  // offer-summary screen is covered by OUR review screen. wait = loading card until we know where the page
  // is; review = our review is showing; done = their page is showing.
  const webRef = useRef<any>(null);
  const [phase, setPhase] = useState<'wait' | 'review' | 'done'>(revasure && state.webOffer ? 'wait' : 'done');
  useEffect(() => {
    if (phase !== 'wait') return undefined;
    const id = setTimeout(() => setPhase('done'), REVIEW_WAIT_MAX_MS);
    return () => clearTimeout(id);
  }, [phase]);
  const nextPressed = useRef(false);
  // Their page said (RESUME_STATE) that this journey is already past the summary: it moves on by itself,
  // so we neither show our review nor press its Next (that would start the lender's KYC step again).
  const resumes = useRef(false);
  const pressNext = useCallback(() => {
    nextPressed.current = true;
    webRef.current?.injectJavaScript(PRESS_NEXT);
    setPhase('done');
  }, []);
  // AryseFin's bank-details screen is covered by OUR form (components/RevasureBankForm). off = their page
  // shows; form = ours shows; sending = our values were typed into their form, waiting for it to move on.
  // gaveUp = their form could not be driven (changed page, read-only…): their page is shown from then on.
  const [bank, setBank] = useState<'off' | 'form' | 'sending'>('off');
  const bankGaveUp = useRef(false);
  // Their form left the screen after we sent it (they show a checking / failed card on the same path).
  const bankFormGone = useRef(false);
  const [bankAttempts, setBankAttempts] = useState(0);
  const bankTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (bankTimer.current) clearTimeout(bankTimer.current); }, []);
  const giveUpBank = useCallback(() => {
    bankGaveUp.current = true;
    if (bankTimer.current) clearTimeout(bankTimer.current);
    setBank('off');
  }, []);
  const submitBank = useCallback((d: BankDetails) => {
    setBank('sending');
    bankFormGone.current = false;
    setBankAttempts(n => n + 1);
    webRef.current?.injectJavaScript(bankFillScript(d));
    // Their page normally moves on within seconds. If it never does, show their page so nobody is stuck.
    if (bankTimer.current) clearTimeout(bankTimer.current);
    bankTimer.current = setTimeout(giveUpBank, BANK_SEND_MAX_MS);
  }, [giveUpBank]);
  // The lender's KYC page AryseFin opens as a new tab: shown on an in-app screen over AryseFin's page,
  // which keeps running underneath and moves on once the lender reports the KYC done.
  const [kycUrl, setKycUrl] = useState<string | null>(null);
  // AryseFin's current screen (path), and the one it was on when the lender step opened.
  const lastPath = useRef<string>('');
  const stepOpenedAtPath = useRef<string | null>(null);
  const lastHasAmountForm = useRef(false);
  const amountFormTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (amountFormTimer.current) clearTimeout(amountFormTimer.current); }, []);
  // A lender step closed and AryseFin's page is waiting for the lender's answer, which may never come:
  // after STEP_WAIT_MAX_MS on the same screen, show our "still checking" card (their page keeps waiting).
  const [stillChecking, setStillChecking] = useState(false);
  const stepClosedAtPath = useRef<string | null>(null);
  const stepWaitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armStepWait = useCallback(() => {
    if (stepWaitTimer.current) clearTimeout(stepWaitTimer.current);
    stepWaitTimer.current = setTimeout(() => {
      if (stillOnSameScreen(stepClosedAtPath.current, lastPath.current)) setStillChecking(true);
    }, STEP_WAIT_MAX_MS);
  }, []);
  const hadStep = useRef(false);
  useEffect(() => {
    if (kycUrl) { hadStep.current = true; return; }
    if (!hadStep.current) return;
    hadStep.current = false;
    stepClosedAtPath.current = lastPath.current;
    armStepWait();
  }, [kycUrl, armStepWait]);
  useEffect(() => () => { if (stepWaitTimer.current) clearTimeout(stepWaitTimer.current); }, []);
  // While that screen is open, Android's back button closes just that screen (not the whole lender flow).
  useEffect(() => {
    if (!kycUrl) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setKycUrl(null); return true; });
    return () => sub.remove();
  }, [kycUrl]);

  // Live status of the lender web flow, mirrored into apiContext so the Ello
  // voice agent can speak about what's happening ("the page is loading", "it
  // hit an error", "you're back — the application went through"). Every webview
  // event funnels through here. De-duped on status+reason so we don't re-send
  // the page_context to the agent for no-op repeats.
  const lastFlowRef = useRef<string>('');
  // Narrate the FIRST load ("opening the lender's page") but stay quiet on the
  // subsequent step-to-step loads inside the flow — those refresh context
  // silently. Success/failure always narrate regardless.
  const narratedFirstLoadRef = useRef(false);
  // `narrate: true` marks a transition the agent should SPEAK about the moment it
  // arrives (loading → success/failed), not just quietly absorb — a whitelisted
  // proactive moment per the prompt. Terminal + first-load transitions narrate;
  // intermediate snapshots and repeats stay silent so the agent isn't chatty.
  const pushFlow = useCallback((status: string, narrate: boolean, extra?: Record<string, unknown>) => {
    const sig = status + '|' + (extra?.reason ?? '') + '|' + (extra?.url ?? '');
    if (lastFlowRef.current === sig) return;
    lastFlowRef.current = sig;
    mergeApiContext({
      lenderWebFlow: {
        status,           // loading | loaded | page_error | http_error | crashed | failed | completed
        lender,
        narrate,
        // A monotonically-changing marker so the agent can tell a genuinely new
        // transition from a re-sent context (it should narrate each new one once).
        seq: sig,
        ...extra,
      },
    });
  }, [mergeApiContext, lender]);

  // KFT / lender pages signal "flow finished, take the user back to the app" via
  // window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'NAVIGATE' })).
  // We land on My Loans (the natural home for a submitted application); the
  // status then updates via the lender webhook + My Loans' background poll.
  const handleMessage = (event: WebViewMessageEvent) => {
    let message: any;
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      // Many web SDKs post non-JSON noise on the same channel — ignore it.
      return;
    }
    switch (message?.type) {
      // Revasure: which of AryseFin's screens is showing (see ROUTE_BRIDGE).
      case 'ROUTE': {
        // A lender step is open on top and AryseFin's page has moved to its next screen (e.g. bank
        // details): the step is finished, so close it. In a browser their page closes that tab itself;
        // a web view gives it no window to close.
        const path = typeof message.path === 'string' ? message.path : '';
        if (kycUrl && stepOpenedAtPath.current !== null && path && path !== stepOpenedAtPath.current) setKycUrl(null);
        // Their page moved on after a closed step: the lender answered, so the wait is over.
        if (stepClosedAtPath.current !== null && path && !stillOnSameScreen(stepClosedAtPath.current, path)) {
          stepClosedAtPath.current = null;
          if (stepWaitTimer.current) clearTimeout(stepWaitTimer.current);
          setStillChecking(false);
        }
        lastPath.current = path;
        lastHasAmountForm.current = !!message.hasAmountForm;
        // Their bank-details screen with a form we can type into → our form. Any other screen → theirs
        // (this is also how a sent form ends: their page moves on, or comes back here after a failed check).
        if (isRevasureBankPath(path) && message.hasBankForm && !bankGaveUp.current) {
          // Still 'sending' with the form back after it had gone = their check failed: ask again.
          const back = bankFormGone.current;
          bankFormGone.current = false;
          if (back && bankTimer.current) clearTimeout(bankTimer.current);
          setBank(b => (b === 'off' || back ? 'form' : b));
        } else if (isRevasureBankPath(path)) {
          bankFormGone.current = true;
        } else {
          if (bankTimer.current) clearTimeout(bankTimer.current);
          setBank('off');
        }
        const route = revasureRoute(message.path, !!message.hasAmountForm);
        // A returning journey: keep our loading card and let their page go to its step (bank details…).
        // If it never does, the card lifts after REVIEW_WAIT_MAX_MS and their page is shown.
        if (route === 'summary' && resumes.current) return;
        // Their summary with Next not pressed yet always gets our review, even if our cover had already
        // lifted (e.g. the page took an unexpected path to get here).
        if (phase !== 'wait' && !(route === 'summary' && message.hasNext && !nextPressed.current && state.webOffer)) return;
        if (route === 'summary' && message.hasNext) {
          // Already reviewed on our amount screen → press their Next for the customer; else show our review.
          if (state.webAutoNext) pressNext();
          else setPhase('review');
        } else if (route === 'amount_form') {
          // Their own amount form. For a lender whose amount their page sends by itself it only flashes
          // by: keep our loading card. For any other lender, show it once it has clearly stayed.
          if (!isAutoAmountLender(state.webOffer?.externalPartnerId)) {
            if (amountFormTimer.current) clearTimeout(amountFormTimer.current);
            amountFormTimer.current = setTimeout(() => {
              if (revasureRoute(lastPath.current, lastHasAmountForm.current) === 'amount_form') setPhase(p => (p === 'wait' ? 'done' : p));
            }, AMOUNT_FORM_SETTLE_MS);
          }
        } else if (route === 'other') {
          setPhase('done');
        }
        return;
      }
      case 'NEXT_PRESSED':
        return;
      case 'RESUME_STATE':
        resumes.current = pageResumesItself(message);
        return;
      // Their form answered our typing (bankFillScript). Not taken → show their page instead of ours.
      case 'BANK_FILLED':
        if (!message.ok) giveUpBank();
        return;
      // The injected bridge reporting what the lender page is showing — this is
      // the detail the agent speaks from. Not a terminal event; just context.
      case 'FLOW_SNAPSHOT':
        // Context only — a fresh look at what the page shows, not a spoken beat.
        pushFlow(failed ? 'failed' : 'loaded', false, {
          pageTitle: message.title || undefined,
          pageSnippet: message.text || undefined,
          url: message.url || undefined,
        });
        return;
      case 'FLOW_ERROR':
        // A script error inside the page isn't necessarily fatal to the flow —
        // surface it as context, but don't mark the application failed or speak.
        pushFlow('page_error', false, { reason: message.message || 'page script error', url: message.url || undefined });
        return;
      case 'NAVIGATE':
        pushFlow('completed', true, { reason: 'lender returned control to the app' });
        go('loans');
        break;
      default:
        // Any other control message also returns to the native app.
        pushFlow('completed', true, { reason: 'lender flow finished' });
        go('loans');
        break;
    }
  };

  // Fire-and-forget: record the app-side outcome (internalStatus) for this
  // lender application. success | failed | error — shown as its own state in My
  // Loans, independent of the webhook-driven lender status.
  const reportOutcome = (outcome: 'success' | 'failed' | 'error', reason?: string) => {
    if (state.applicationId && state.selectedOfferId) {
      api.reportLenderOutcome(state.applicationId, state.selectedOfferId, outcome, reason, state.selectedLenderApplicationId)
        .then((res: any) => mergeApiContext({ offerOutcomeResult: res }))
        .catch(() => {});
    }
  };

  // A terminal bad end to the web flow. `kind` splits a plain dead-end
  // ('failed' — user cancelled/declined/fail redirect) from a technical problem
  // ('error' — crash, HTTP error, load failure), mirrored into internalStatus.
  const markFailed = (reason: string, kind: 'failed' | 'error' = 'failed') => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    setFailed(reason);
    pushFlow(kind === 'error' ? 'error' : 'failed', true, { reason });
    reportOutcome(kind, reason);
  };

  // The web flow completed successfully (reached a success page). Records
  // internalStatus='success'; the lender status still advances via the webhook.
  const markSuccess = (reason: string) => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    pushFlow('completed', true, { reason });
    reportOutcome('success', reason);
  };

  return (
    <Screen variant="plain" scroll={false}>
      <AppHeader
        // With a lender step open on top, the back arrow closes just that step (the way out when the
        // lender's page has no close button); otherwise it leaves the lender flow as before.
        onBack={kycUrl ? () => setKycUrl(null) : toLoans}
        title={state.webTitle || 'Complete your application'}
        right={
          url && !failed ? (
            <Pressable hitSlop={10} onPress={() => Linking.openURL(url).catch(() => {})}>
              <Icon name="open_in_new" size={22} color={colors.text} />
            </Pressable>
          ) : undefined
        }
      />
      <View style={styles.body}>
        {failed ? (
          <View style={styles.loader}>
            <Icon name="error" size={40} color={colors.red} />
            <Text style={[font(700), { fontSize: 16, color: colors.text, marginTop: 12, textAlign: 'center' }]}>
              Application couldn’t be completed
            </Text>
            <Text style={[font(400), { fontSize: 13, color: colors.textMid, marginTop: 6, textAlign: 'center', paddingHorizontal: 32 }]}>
              We couldn’t complete this application on the lender’s page. It’s been marked as failed in My Loans — you can try another lender.
            </Text>
            <Pressable style={styles.backBtn} onPress={toLoans}>
              <Text style={[font(700), { color: '#fff' }]}>Go to My Loans</Text>
            </Pressable>
          </View>
        ) : url ? (
          <>
            {revasure ? (
              // SwiftLoan bar over the partner's page: it shows the partner's own logo and colours, so the
              // customer sees they are still in SwiftLoan (the page itself can only be re-branded by AryseFin).
              <View style={styles.brandBar}>
                <LogoLockup size={24} />
                <View style={styles.brandTag}>
                  <Icon name="verified_user" size={13} color={colors.primary} />
                  <Text style={[font(600), styles.brandTagText]}>{t.brandBarTag}</Text>
                </View>
              </View>
            ) : null}
            {revasure ? (
              <View style={styles.kycNote} accessibilityRole="text">
                <Icon name="open_in_new" size={16} color={colors.primary} />
                <Text style={[font(500), styles.kycNoteText]}>{kycNewTabText(t.kycInApp, lender)}</Text>
              </View>
            ) : null}
            <View style={revasure ? styles.brandFrame : styles.plainFrame}>
            <WebView
              ref={webRef}
              source={{ uri: url }}
              // Revasure only: the page opens the lender's steps with window.open → our in-app step screen.
              // (Spread: the library's prop types for iOS / Android / Windows clash on onOpenWindow.)
              {...(revasure ? {
                javaScriptCanOpenWindowsAutomatically: true,
                setSupportMultipleWindows: true,
                onOpenWindow: (e: { nativeEvent: { targetUrl: string } }) => {
                  const target = e.nativeEvent.targetUrl;
                  if (/^https?:\/\//i.test(target)) { stepOpenedAtPath.current = lastPath.current; setKycUrl(target); }
                },
              } : {})}
              // Navigation back from the KFT / lender page into native screens.
              onMessage={handleMessage}
              // Inject the page-reader bridge on every document so the agent gets
              // a fresh snapshot (title + visible text) as the user moves through
              // the lender's steps.
              injectedJavaScript={revasure ? INJECTED_BRIDGE + ROUTE_BRIDGE : INJECTED_BRIDGE}
              // Revasure only: read where their server says this journey stands, before their scripts run.
              {...(revasure ? { injectedJavaScriptBeforeContentLoaded: RESUME_BRIDGE } : {})}
              onLoadStart={() => {
                setLoading(true);
                if (!failed) {
                  const first = !narratedFirstLoadRef.current;
                  narratedFirstLoadRef.current = true;
                  pushFlow('loading', first, { url });
                }
              }}
              // The lender's page can restart "loading" when it changes its own screens and never report
              // the end, so reaching 100% progress also counts as loaded (else the line stays forever).
              onLoadProgress={(e) => {
                const p = e.nativeEvent.progress;
                setProgress(p);
                if (p >= 1) { setLoading(false); setFirstLoaded(true); }
              }}
              onLoadEnd={() => { setLoading(false); setFirstLoaded(true); setProgress(1); if (!failed) pushFlow('loaded', false, { url }); }}
              startInLoadingState
              style={styles.web}
              // Hard load failure (DNS, TLS, no route, connection reset).
              onError={(e) => markFailed(`Web flow load error: ${e.nativeEvent.description || 'unknown'}`, 'error')}
              // Main-document HTTP error (lender's server returned 4xx/5xx).
              onHttpError={(e) => {
                const { statusCode, url: u } = e.nativeEvent;
                if (statusCode >= 400 && (!u || u === url)) markFailed(`Lender page returned HTTP ${statusCode}`, 'error');
              }}
              // Web content process died (Android/iOS).
              onRenderProcessGone={() => markFailed('The lender page crashed (render process gone)', 'error')}
              onContentProcessDidTerminate={() => markFailed('The lender page stopped responding', 'error')}
              // Parse redirects — a success URL is a positive terminal, a
              // failure/cancel URL means the flow dead-ended.
              onNavigationStateChange={(nav) => {
                if (!nav.url) return;
                if (FAIL_URL.test(nav.url)) markFailed(`Lender flow ended at: ${nav.url.slice(0, 120)}`, 'failed');
                else if (SUCCESS_URL.test(nav.url)) markSuccess(`reached a success page: ${nav.url.slice(0, 120)}`);
              }}
            />
            </View>
            {kycUrl ? (
              <View style={styles.kycSheet}>
                <View style={styles.kycBar}>
                  <Icon name="verified_user" size={16} color={colors.primary} />
                  <Text style={[font(700), styles.kycBarTitle]} numberOfLines={1}>{t.kycScreenTitle} · {lender}</Text>
                </View>
                <WebView
                  source={{ uri: kycUrl }}
                  style={styles.web}
                  startInLoadingState
                  // Camera / Aadhaar steps on the lender's pages.
                  mediaPlaybackRequiresUserAction={false}
                  allowsInlineMediaPlayback
                  // react-native-webview has no "window closed" event, so the page's window.close()
                  // (the lender's "Close window" button) is turned into a message that closes this screen.
                  injectedJavaScriptBeforeContentLoaded={CLOSE_BRIDGE}
                  onMessage={(e) => {
                    try {
                      const type = JSON.parse(e.nativeEvent.data)?.type;
                      if (type === 'CLOSE_WINDOW') setKycUrl(null);
                      // "…you may close the window": let the customer read it, then go back.
                      else if (type === 'CLOSE_HINT') setTimeout(() => setKycUrl(null), STEP_DONE_CLOSE_MS);
                    } catch { /* not ours */ }
                  }}
                />
              </View>
            ) : null}
            {stillChecking && !kycUrl ? (
              <LenderStillChecking
                lender={lender}
                onKeepWaiting={() => { setStillChecking(false); armStepWait(); }}
                onLeave={toLoans}
              />
            ) : bank !== 'off' && !kycUrl ? (
              <RevasureBankForm
                lender={lender}
                logo={state.webLogo}
                sending={bank === 'sending'}
                // Back on this step after an attempt = the lender could not verify the account.
                retry={bankAttempts > 0 && bank === 'form'}
                onSubmit={submitBank}
              />
            ) : phase === 'review' && state.webOffer ? (
              <View style={styles.reviewCover}>
                <ScrollView contentContainerStyle={styles.reviewScroll} showsVerticalScrollIndicator={false}>
                  <View style={styles.reviewHead}>
                    <View style={styles.coverLogo}>
                      {state.webLogo ? (
                        <Image source={{ uri: state.webLogo }} style={styles.coverLogoImg} resizeMode="contain" />
                      ) : (
                        <Text style={[font(800), styles.coverInitials]}>{lenderInitials(lender)}</Text>
                      )}
                    </View>
                    <Text style={[font(800), styles.reviewTitle]}>{t.rvTitle}</Text>
                    <Text style={[font(500), styles.reviewSub]}>{t.rvSub.replace('{lender}', lender)}</Text>
                  </View>
                  <RevasureOfferReview offer={state.webOffer} />
                  <View style={styles.reviewBtn}>
                    <PrimaryButton label={t.raContinueTo.replace('{lender}', lender)} onPress={pressNext} />
                  </View>
                </ScrollView>
              </View>
            ) : (revasure && state.webOffer ? phase === 'wait' : !firstLoaded) ? (
              <LenderLoadingCard lender={lender} logo={state.webLogo} progress={progress} opening={t.lwOpening.replace('{lender}', lender)} secure={t.lwSecure} />
            ) : loading && progress < 1 ? (
              <View style={styles.topLine} pointerEvents="none">
                <View style={[styles.topLineFill, { width: `${Math.max(10, Math.round(progress * 100))}%` }]} />
              </View>
            ) : null}
          </>
        ) : (
          <View style={styles.loader}>
            <Text style={[font(600), { color: colors.textMid }]}>No lender page to open.</Text>
            <Pressable style={styles.backBtn} onPress={toLoans}>
              <Text style={[font(700), { color: '#fff' }]}>Go to My Loans</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The lender's page stops above the floating Ruby: a web page can't be layered against her,
  // so a button the lender pins bottom-right would otherwise be covered with no way to reach it.
  body: { flex: 1, marginBottom: RUBY_CLEARANCE - 24 },
  web: { flex: 1, backgroundColor: '#fff' },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.appBg, padding: 24 },
  coverCard: { width: '100%', maxWidth: 340, alignItems: 'center', gap: 14, padding: 24, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  coverLogo: { width: 132, height: 64, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  coverLogoImg: { width: 116, height: 50 },
  coverInitials: { fontSize: 24, color: colors.primary },
  coverTitle: { fontSize: 16, color: colors.text, textAlign: 'center' },
  coverTrack: { alignSelf: 'stretch', height: 6, borderRadius: 3, backgroundColor: colors.surfaceSoft, overflow: 'hidden' },
  coverFill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  coverSecure: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  coverSecureText: { fontSize: 12, color: colors.textSoft },
  reviewCover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.appBg },
  reviewScroll: { paddingBottom: 28 },
  reviewHead: { alignItems: 'center', gap: 8, paddingTop: 10, paddingHorizontal: 20 },
  reviewTitle: { fontSize: 20, color: colors.text },
  reviewSub: { fontSize: 13, color: colors.textSoft, textAlign: 'center' },
  reviewBtn: { marginHorizontal: 16, marginTop: 16 },
  topLine: { position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: 'transparent' },
  topLineFill: { height: 3, backgroundColor: colors.primary },
  brandBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginBottom: 8 },
  brandTag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: colors.chip },
  brandTagText: { fontSize: 11.5, color: colors.primary },
  brandFrame: { flex: 1, marginHorizontal: 12, borderWidth: 2, borderColor: colors.primary, borderRadius: 18, overflow: 'hidden', backgroundColor: '#fff' },
  plainFrame: { flex: 1 },
  kycNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 16, marginBottom: 8, padding: 10, borderRadius: 12, backgroundColor: colors.chip },
  kycNoteText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.text },
  kycSheet: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#fff' },
  kycBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  kycBarTitle: { flex: 1, fontSize: 14, color: colors.text },
  loader: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backBtn: {
    marginTop: 16,
    backgroundColor: colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
});
