// The tool surface exposed to Ello.
//
// Architecture: a single generic executor (`performAction`) does all the work, and
// every tool — the generic `perform_ui_action` plus the dedicated aliases the
// dashboard system prompt names — routes through it. One execution path, no
// duplicated logic; the aliases exist purely so the model can "call the most
// specific tool" as its prompt instructs.
//
// Targets resolve at call time from actionRegistry, which merges elements
// auto-discovered from the rendered tree (screenGraph.ts) with controls that
// register themselves via useVoiceTarget. So new screens and controls become
// voice-addressable without adding tools.
import { buildPageContext, describeTarget, findTarget, getCurrentScreen, getScreenHint, groupsWithOption, hasPublishedGraph, listTargets, looselyNames, waitForNextPublish } from './actionRegistry';
import type { TargetKind } from './actionRegistry';
import type { AgentLike, JSONSchema } from './types';
import { isApplyPopupOpen, pendingConfirmation, requestConfirmation } from './ui/confirmationBridge';
import { focusOnScreen } from './agentFocus';
import { agentApproach, agentPress, agentSettle, emitFx, fxIsInstant, slideTo, typeText } from '../feedback/agentFx';
import { playSound } from '../feedback/sounds';
import { tabLabelForScreen } from '../components/navTabs';
import { strings } from '../i18n/strings';
import { emi } from '../utils/compareOffers';

/**
 * App actions the voice tools invoke directly (bound to the store), rather than
 * by tapping an on-screen control. These exist for actions that must work from
 * ANY screen (logout) or that resolve data (open a loan by reference).
 */
export interface VoiceActions {
  /**
   * Resolve a screen name/alias and navigate. Returns the resolved request and the
   * screen the app will actually land on (the login-boundary guard may redirect,
   * e.g. a logged-in user asking for `mobile` lands on `home`), or false if unknown.
   */
  navigateToScreen: (screen: string) => { requested: string; landed: string } | false;
  /** The message the app just showed the user in a toast (last few seconds), if any. */
  recentToast?: () => string | null;
  /** The signed-in customer's PAN is already held, so the PAN step skips itself a few seconds after opening. */
  panOnRecord?: () => boolean;
  /** End the session and return to the welcome flow, from any screen. */
  logout: () => void | Promise<void>;
  /** Look up a loan/application by its reference number and open it. */
  openLoan: (reference: string) => Promise<Record<string, unknown>>;
  /**
   * Persist the language the user has explicitly told the agent to speak, as
   * its own preference (`voiceLang`) separate from the app's UI-copy
   * language — so it becomes `agent_language` on this call's very next turn
   * AND on every future call, without also flipping the app's screen text
   * (`preferred_language`). Synced to AsyncStorage + the user's account.
   */
  setLanguage: (lang: 'en' | 'hi' | 'te') => void;
  /**
   * The app's own UI-copy language (`preferred_language` in page_context) —
   * separate from `setLanguage` above (that's the agent's own voice). Works
   * from any screen, unlike tapping the physical language card on
   * `language`/`profile`, which only exists on those two screens.
   */
  setAppLanguage: (lang: 'en' | 'hi' | 'te') => void;
  /**
   * Merge-saves free-form applicant details Ruby has gathered conversationally
   * from a first-time caller, before any application form exists to fill (see
   * the prompt's "Proactive Details Collection" rule). Persisted on-device
   * (session.ts's prefill draft) so a LATER call can read it back via
   * page_context's `savedApplicantDraft` and prefill `basic` instead of
   * asking everything again. Cleared on login/logout so it never leaks
   * across accounts on a shared device.
   */
  saveApplicantDetails: (details: Record<string, unknown>) => void;
}

/** Accepts the language name, native script, or code the user/model used. */
const LANGUAGE_CODES: Record<string, 'en' | 'hi' | 'te'> = {
  en: 'en', english: 'en',
  hi: 'hi', hindi: 'hi', 'हिन्दी': 'hi', 'हिंदी': 'hi',
  te: 'te', telugu: 'te', 'తెలుగు': 'te',
};

function normalizeLanguage(input: string): 'en' | 'hi' | 'te' | null {
  return LANGUAGE_CODES[String(input ?? '').trim().toLowerCase()] ?? null;
}

interface PerformUiActionArgs {
  action: 'tap' | 'set_input' | 'set_toggle' | 'set_value' | 'scroll' | 'show';
  target: string;
  value?: string;
  amount?: 'small' | 'page' | 'top' | 'bottom';
  direction?: 'up' | 'down';
  /** Chips: which field's options (e.g. "Gender") when a label like "Other" repeats. */
  group?: string;
}

/** A control that is about consent/terms, never a screen's forward action (even if its text says "proceeding"). */
const CONSENT_LABEL = /\b(agree|agreeing|terms|privacy|consent|policy)\b/i;

/** Words that identify a screen's main forward action, for `continue_next`. */
const FORWARD_WORDS = ['continue', 'next', 'get started', 'proceed', 'send otp', 'verify', 'submit', 'apply'];

// Screens where continue_next must not fire immediately — personal details
// (name/DOB/gender/email/pincode) are entered here, so the agent is required
// to read them back and get explicit verbal confirmation before saving.
// A single boolean (not per-screen state) is enough: it's set once continuing
// is actually allowed, and reset the moment the user isn't on this screen, so
// a later re-visit (e.g. going back to fix a field) re-triggers the review.
// SL-27 (2026-12-10): `basic` (Step 2, "Your details") is gated too: the agent used to go on to Step 3 without reading
// the details back. ('aboutyou' no longer exists as a screen; kept so an old route still behaves.)
const CONFIRM_BEFORE_CONTINUE_SCREENS = new Set(['aboutyou', 'basic']);
const CONFIRM_FIELDS: Record<string, string> = {
  aboutyou: 'name, date of birth, gender, email, pincode',
  basic: 'name, date of birth, gender, email, PIN code / city, employment type, monthly income, loan amount and purpose',
};
/**
 * When the read-back was asked for (0 = not yet). A Continue / Submit counts as the customer's yes only when it was CALLED
 * at least READ_BACK_MS later: the model fires the same action two or three times at once, and the second copy used to pass
 * as the yes, so an application went to the lenders while she was still reading the details out (2026-12-24).
 */
const READ_BACK_MS = 6000;
let reviewAskedAt = 0;
/** …and at most this long after, so a read-back from an application left half-way never counts for the next one. */
const READ_BACK_VALID_MS = 180000;
const isAnswered = (askedAt: number, calledAt: number) =>
  askedAt > 0 && calledAt - askedAt >= READ_BACK_MS && calledAt - askedAt <= READ_BACK_VALID_MS;
const isStale = (askedAt: number) => !askedAt || Date.now() - askedAt > READ_BACK_VALID_MS;
const CANCEL_LABELS = new Set((['en', 'hi', 'te'] as const).map(l => strings(l).cancel));
const SUBMIT_TICKET_LABELS = new Set((['en', 'hi', 'te'] as const).map(l => strings(l).tkSubmit));
// Same idea for a support ticket: it reaches our team the moment it is sent, and she sent one unread (2026-12-24).
let ticketAskedAt = 0;

// "Skip for now" / "Skip" in English, Hindi, Telugu. Skipping is the user's own
// decision, never the agent's: the agent used to tap these on its own and drop
// people out of About You / Optional details without asking.
const SKIP_LABEL = /skip|स्किप|స్కిప్/i;

const FORM_SCREENS = new Set(['basic', 'moredetails']);

/** How long an action waits for a quick tap on the pop-up before telling the agent it is waiting for the user. */
const CONFIRM_GRACE_MS = 1500;

/**
 * Ask on the confirmation sheet and run `onYes` only when the USER taps yes, however late. The agent is answered after
 * CONFIRM_GRACE_MS: holding its action open until the tap made the server cancel it, so the agent never learned that a
 * pop-up was up and told the user "the app didn't respond" (Skip on More details, 2026-12-24).
 */
export async function confirmOrHandBack(
  question: string,
  options: { confirmLabel?: string; cancelLabel?: string } | undefined,
  onYes: () => unknown,
): Promise<'yes' | 'no' | 'waiting'> {
  if (pendingConfirmation()) return 'waiting'; // already up: never stack a second one
  const answer = requestConfirmation(question, options);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    answer,
    new Promise<'waiting'>(resolve => { timer = setTimeout(() => resolve('waiting'), CONFIRM_GRACE_MS); }),
  ]);
  if (timer) clearTimeout(timer);
  if (first === 'waiting') {
    answer.then(yes => (yes ? onYes() : undefined)).catch(() => undefined);
    return 'waiting';
  }
  if (first) await onYes();
  return first ? 'yes' : 'no';
}

const waitingForUser = (question: string, button: string) => ({
  ok: false,
  reason: 'waiting_for_user_to_confirm',
  waiting_for_user_to_confirm: question,
  message: `NOT done yet. A pop-up asking "${question}" is on the screen and only the user can answer it. Ask them to tap "${button}". Do not call this again.`,
});
// First-run flow. While the user is on one of these, the agent must not navigate
// elsewhere by itself (navigate_screen to home etc. skipped the whole onboarding).
const ONBOARDING_SCREENS = new Set(['privacy', 'mobile', 'otp', 'permissions']);

// Filling the last digit of the OTP verifies and navigates by itself (mobile.tsx
// auto-verifies at 6 digits), but the model habitually follows fill_field with
// continue_next. By the time that second call runs the app has already moved on,
// and "continue" resolved to the NEXT screen's primary button — tapping "Allow
// permissions" or About You's Continue on the user's behalf. Remember where the
// last field was filled; if a continue arrives right after and that screen is
// gone, tell the model it already advanced instead of tapping anything.
const ADVANCED_WINDOW_MS = 4000;
let lastFill: { screen: string; at: number } | null = null;

/**
 * Control names with their state, e.g. "Send OTP (disabled)", "Accept terms (checked)",
 * "Gender: Male (selected)". Used for controls_now / available, so the agent sees what
 * its action actually changed, not just which labels exist.
 */
function describeScreen(screen: string) {
  return listTargets(screen).map(t => {
    const d = describeTarget(t) as Record<string, unknown>;
    const bits: string[] = [];
    if (d.enabled === false) bits.push('disabled');
    if (d.selected === true) bits.push('selected');
    if (t.kind === 'toggle' || t.kind === 'consent') bits.push(d.value === true ? 'checked' : 'unchecked');
    else if (d.filled === true) bits.push('filled');
    else if (d.value !== undefined && d.value !== '' && t.kind !== 'chips') bits.push(`= ${String(d.value).slice(0, 40)}`);
    const name = t.group ? `${t.group}: ${t.label}` : t.label;
    return bits.length ? `${name} (${bits.join(', ')})` : name;
  });
}

/** The same control, looked up again after a re-render (the old object's getValue is stale). */
function freshTarget(screen: string, t: { label: string; kind: string; group?: string }) {
  return listTargets(screen).find(x => x.label === t.label && x.kind === t.kind && x.group === t.group) ?? null;
}

/**
 * The screen changed while the agent was animating towards a control (the user tapped away, or an
 * auto-transition fired) — acting now would hit the wrong screen, so the caller bails out.
 */
const screenMoved = (screen: string): { ok: false; reason: string; message: string } | null =>
  getCurrentScreen() === screen
    ? null
    : {
        ok: false,
        reason: 'screen_changed',
        message: 'The screen changed before that could be done. Read the screen again and carry on from where it is now.',
      };

const anyPrimaryDisabled = (screen: string) => listTargets(screen).some(t => t.primary && t.disabled);

/** What the last tool result listed for each screen, so the next one on the same screen lists only what changed. */
const lastControlLines = new Map<string, string[]>();

export function registerCoreTools(agent: AgentLike, actions: VoiceActions): void {
  /**
   * Reports the state the app is ACTUALLY in after an action, rather than letting
   * the model assume. Tapping "English" only selects a language — it does not
   * navigate — and without this the model told the user "you're now on the login
   * screen", which was false. The wait lets React re-render and <Screen>
   * re-publish its graph.
   */
  /** The loan amount on the details form as last reported, to notice when an action changed it. */
  let lastFormAmount: unknown;
  const settled = async (
    screenBefore: string,
    base: Record<string, unknown>,
    opts: { primaryBusyBefore?: boolean; alreadyWaited?: boolean } = {},
  ) => {
    // The screen as it is right now (the action has just run, React has not re-rendered yet).
    const startSig = describeScreen(screenBefore).join('\n');
    // Event-driven: resolve as soon as <Screen> re-publishes its graph (usually
    // one render, ~16-50ms) rather than always paying a fixed delay. The timeout
    // is only a floor for actions that trigger no re-render at all.
    // (Skipped when the caller already waited for the screen itself — that second wait only added delay.)
    if (!opts.alreadyWaited) await waitForNextPublish(250);
    // On a busy phone (the agent's own scroll/typing animations share the JS thread) the screen can take a second
    // to show the change after the tap, and the 250 ms above timed out first: the result then reported the
    // PREVIOUS action's state ("Residence type" still missing right after it was chosen) and the app followed
    // with a separate update. So wait — event-free, bounded, and only while nothing has changed yet — for the
    // state to actually change. Immediate when it already has; skipped in tests (no real renders there).
    if (!opts.alreadyWaited && !fxIsInstant()) {
      const until = Date.now() + 1200;
      while (Date.now() < until && getCurrentScreen() === screenBefore && describeScreen(screenBefore).join('\n') === startSig) {
        await new Promise<void>(r => setTimeout(r, 40));
      }
    }
    // A tap that starts real work (Send OTP, Continue -> save) first just flips the
    // main button to its busy/disabled state; the outcome (navigation, an error
    // toast) lands later. Reporting at 250ms said "tapped, still on this screen" and
    // the agent had no idea the save then failed. If the forward button went
    // disabled because of this action, wait (bounded) for it to come back or for
    // the screen to change.
    // The PAN step of a customer whose details are on record opens, then skips itself. Report where that ends: told
    // "you are on the PAN page", she asked for a PAN we already hold. Bounded; not when they came back to change it.
    if (getCurrentScreen() === 'basicpan' && screenBefore !== 'basicpan' && !FORM_SCREENS.has(screenBefore) && actions.panOnRecord?.() && !fxIsInstant()) {
      const until = Date.now() + 6000;
      while (Date.now() < until && getCurrentScreen() === 'basicpan') await new Promise<void>(r => setTimeout(r, 120));
      await waitForNextPublish(250);
    }
    if (opts.primaryBusyBefore === false && getCurrentScreen() === screenBefore && anyPrimaryDisabled(screenBefore)) {
      const deadline = Date.now() + 3500;
      while (Date.now() < deadline && getCurrentScreen() === screenBefore && anyPrimaryDisabled(screenBefore) && !isApplyPopupOpen()) {
        await new Promise<void>(r => setTimeout(r, 120));
      }
      await waitForNextPublish(150);
    }
    const now = getCurrentScreen();
    if (!CONFIRM_BEFORE_CONTINUE_SCREENS.has(now)) reviewAskedAt = 0; // left the form: the next visit is read back again
    const lines = describeScreen(now);
    const prevLines = lastControlLines.get(now);
    lastControlLines.set(now, lines);
    // Same screen as before the action, and we have already described it: report only what changed.
    const onlyChanges = now === screenBefore && !!prevLines;
    // Trigger the page-context push HERE, synchronously before this function
    // returns, rather than leaving it to store.ts's/Frame.tsx's own effects.
    // Those fire on their own schedule and were consistently landing AFTER this
    // tool's client-tool-result — missing the server's merge-into-tool-result
    // window (native_orchestrator.py's _pending_context_injection only merges
    // while the tool call is still pending) and paying for a slow standalone
    // turn on every navigation instead. agent.updatePageContext() queues its
    // send on a microtask; because it's called before this function's own
    // return (which is what lets executeToolCall's continuation send the tool
    // result), that send is queued — and therefore delivered over the socket —
    // first, so the server still sees the tool call as pending when the
    // context update arrives and can merge them into one turn.
    // `immediate` is what makes that true: the plain form is debounced 900ms
    // (PAGE_CONTEXT_DEBOUNCE_MS), which delivered it AFTER she had already
    // answered the tool result — a second, standalone spoken turn.
    // For a change on the same screen the result below already says what changed, so the page update that used to
    // follow every action only repeated it (and, when the agent was mid-sentence, restarted its turn).
    if (!(onlyChanges && agent.noteToolReported?.())) agent.updatePageContext({ immediate: true });
    const toast = actions.recentToast?.();
    const question = pendingConfirmation();
    const missing = getScreenHint(now).missing_required_fields;
    const calculated = getScreenHint(now).calculator_result;
    const before = new Set(prevLines ?? []);
    // The details form has no repayment period, and "1 lakh for 3 years" had the 3 years dropped without a word. Tied to
    // the amount changing, not to one tool: it can be set with the slider, typed in the box or picked as a chip.
    const amount = FORM_SCREENS.has(now) ? listTargets(now).find(t => t.kind === 'slider' && t.role === 'amount')?.getValue?.() : undefined;
    const amountSet = now === screenBefore && !!amount && amount !== lastFormAmount;
    lastFormAmount = amount;
    return {
      ...base,
      screen_after: now,
      navigated: now !== screenBefore,
      // What the app showed the user because of this action (usually why it failed).
      ...(toast ? { message_shown_to_user: toast } : {}),
      // Log out / delete account open the confirmation sheet: nothing has happened until the user taps it.
      ...(question ? { waiting_for_user_to_confirm: question, note: 'NOT done yet. Only the user can answer this on screen; ask them to tap it.' } : {}),
      // Arriving on a screen: the full list. Acting on it again: only the controls whose state changed since the
      // last result (everything else is as the agent last read it).
      ...(onlyChanges ? { controls_changed: lines.filter(l => !before.has(l)) } : { controls_now: lines.slice(0, 30) }),
      // On forms: the mandatory fields still empty, so the agent never needs a separate update to learn what is left.
      ...(Array.isArray(missing) ? { missing_required_fields: missing } : {}),
      ...(calculated ? { calculator_result: calculated } : {}),
      ...(amountSet ? { repayment_period: "Not on this form. If the customer said one (like '3 years'), tell them now: it is chosen with the lender's offer." } : {}),
    };
  };

  /**
   * The model can issue several tool calls at once. Each one now scrolls, animates and types over
   * a second or so, so two running together would type into the same field or scroll against each
   * other — they run one after another instead (each is bounded, so the queue cannot jam).
   */
  let actionQueue: Promise<unknown> = Promise.resolve();
  function performAction(args: PerformUiActionArgs): Promise<Record<string, unknown>> {
    const called = { at: Date.now(), screen: getCurrentScreen() };
    const run = actionQueue.then(() => performActionNow(args, called));
    actionQueue = run.catch(() => undefined);
    return run;
  }

  /** The one executor every tool funnels into. */
  async function performActionNow(args: PerformUiActionArgs, called: { at: number; screen: string }): Promise<Record<string, unknown>> {
    const screen = getCurrentScreen();
    if (args.action !== 'scroll' && (typeof args.target !== 'string' || !args.target.trim())) {
      return { ok: false, reason: 'missing_label', message: 'Say which control, by its on-screen label.', available: describeScreen(screen).slice(0, 25) };
    }
    if (!CONFIRM_BEFORE_CONTINUE_SCREENS.has(screen)) reviewAskedAt = 0;
    if (screen !== 'tickets') ticketAskedAt = 0;

    // A Continue meant for the page before: it waited its turn while an earlier copy moved the app on, and would press
    // Continue on a page the customer has not even seen.
    if (args.action === 'tap' && args.target === 'continue' && called.screen !== screen) {
      return {
        ok: false,
        reason: 'already_advanced',
        screen_now: screen,
        message: `The app already moved from "${called.screen}" to "${screen}". Nothing was tapped. Talk the customer through this screen first.`,
      };
    }

    if (
      args.action === 'tap' &&
      args.target === 'continue' &&
      lastFill &&
      lastFill.screen !== screen &&
      Date.now() - lastFill.at < ADVANCED_WINDOW_MS
    ) {
      const from = lastFill.screen;
      lastFill = null;
      return {
        ok: false,
        reason: 'already_advanced',
        screen_now: screen,
        message:
          `Filling that field already submitted "${from}" and the app moved to "${screen}". ` +
          'Nothing was tapped. Read the new screen and continue from there only if the user wants to.',
      };
    }

    // Block the forward action on a details-review screen until the model has
    // read the entered data back to the user and gotten explicit confirmation.
    // The model gets this instruction as the tool RESULT (same pattern as the
    // 'disabled' precondition message below) rather than a native popup, since
    // "read back and confirm" is a conversational step, not a yes/no dialog.
    if (
      CONFIRM_BEFORE_CONTINUE_SCREENS.has(screen) &&
      args.action === 'tap' &&
      args.target === 'continue' &&
      !isAnswered(reviewAskedAt, called.at)
    ) {
      if (isStale(reviewAskedAt)) reviewAskedAt = Date.now();
      return {
        ok: false,
        reason: 'confirm_before_continue',
        message:
          `Before continuing, read back the entered details on this screen (${CONFIRM_FIELDS[screen] ?? 'every entered detail'}) ` +
          'to the user in one short summary and ask them to confirm they are correct. Call this action again only after ' +
          'they explicitly confirm — do not proceed on silence or an unrelated reply. If they want a change, make it first.',
      };
    }

    const wantKind: TargetKind | undefined =
      args.action === 'set_input'
        ? 'field'
        : args.action === 'set_toggle'
          ? 'toggle'
          : args.action === 'scroll'
            ? 'scroll'
            : undefined;

    // "Other" exists under several questions on the details form. Without the question's name the first one was tapped
    // silently (Loan purpose, when the user had answered Employment type), so ask for it instead of guessing.
    if (args.action === 'tap' && !args.group) {
      const groups = groupsWithOption(screen, args.target);
      if (groups.length > 1) {
        return {
          ok: false,
          reason: 'which_group',
          groups,
          message: `"${args.target}" is an option under more than one question here. Nothing was tapped. Call this again with "group" set to the question the user answered.`,
        };
      }
    }

    // `continue_next` passes a sentinel: find whichever forward-ish button exists.
    let target = findTarget(screen, args.target, wantKind, args.group);
    // set_loan_amount / set_tenure / set_interest_rate address a slider by what it
    // controls, not by its (translated, screen-specific) label.
    const roleMatch = /^@role:(amount|tenure|rate)$/.exec(args.target);
    if (roleMatch) {
      target = listTargets(screen).find(t => t.kind === 'slider' && t.role === roleMatch[1]) ?? null;
      if (!target) {
        return { ok: false, reason: 'not_on_this_screen', message: `There is no ${roleMatch[1]} control on this screen.` + (roleMatch[1] === 'tenure' ? ' Tell the user the repayment period is chosen later, with the lender\'s offer: do not leave it unmentioned.' : '') };
      }
    }
    if (!target && args.target === 'continue') {
      // The screen's own forward button is flagged `primary` at registration (PrimaryButton): that is the
      // reliable, language-independent answer, so it goes FIRST. Matching words against labels used to
      // come first, and "proceed" matched the consent row "By proceeding, you agree to our…" — so
      // continue_next tapped the terms checkbox and UN-ticked it right after the agent had ticked it.
      const primaries = listTargets(screen).filter(t => t.primary && t.onTap);
      target = primaries.find(t => !t.disabled) ?? null;
      if (!target) {
        // No enabled primary: fall back to words — but never a consent / terms row or a checkbox-like control.
        for (const word of FORWARD_WORDS) {
          const found = findTarget(screen, word);
          if (found?.onTap && found.kind !== 'consent' && !CONSENT_LABEL.test(found.label)) {
            target = found;
            break;
          }
        }
        // FORWARD_WORDS is English-only, so it silently finds nothing once the button reads "OTP పంపండి" or
        // "ప్రారంభించండి" (confirmed live). A disabled primary is still the screen's forward action: report it.
        if (!target?.onTap) target = primaries[0] ?? target;
      }
    }

    if (screen === 'tickets' && args.action === 'tap' && target?.onTap && !target.disabled && SUBMIT_TICKET_LABELS.has(target.label)) {
      if (!isAnswered(ticketAskedAt, called.at)) {
        if (isStale(ticketAskedAt)) ticketAskedAt = Date.now();
        return {
          ok: false,
          reason: 'confirm_before_continue',
          message: 'NOT sent yet. Read the topic and the issue back to the user in one line and ask if you should submit it. Call this again only after they say yes; if they want a change, make it first.',
        };
      }
      ticketAskedAt = 0; // the next ticket needs its own yes
    }

    // Dates need an exact kind match, never a fuzzy label match: the picker is
    // collapsed behind a "Select date" button whose label also contains "date", so
    // fuzzy lookup grabbed that button (no setValue -> "not_settable"). Resolve the
    // real 'date' control by kind, opening the picker first if it isn't mounted yet,
    // so "set my date of birth to 1995-05-15" works as a single instruction.
    if (args.action === 'set_value' && args.target === 'Date') {
      const dateOf = (s: string) => listTargets(s).find(t => t.kind === 'date');
      let dateTarget = dateOf(screen);
      if (!dateTarget) {
        const opener =
          findTarget(screen, 'Select date') ||
          findTarget(screen, 'date of birth') ||
          findTarget(screen, 'calendar month');
        if (opener?.onTap) {
          const openerFx = { label: opener.label, group: opener.group };
          await agentApproach(screen, openerFx);
          await agentPress(openerFx);
          opener.onTap();
          emitFx('done', openerFx.label, openerFx.group);
          await new Promise<void>(resolve => setTimeout(() => resolve(), 300));
          dateTarget = dateOf(getCurrentScreen());
        }
      }
      if (!dateTarget?.setValue) {
        return { ok: false, reason: 'no_date_picker_on_screen', available: describeScreen(screen).slice(0, 20) };
      }
      // The date picker is its own control; bring it into view before the date lands on it.
      const dateFx = { label: dateTarget.label, group: dateTarget.group };
      await agentApproach(screen, dateFx);
      const accepted = dateTarget.setValue(args.value ?? '');
      agentSettle(dateFx, accepted !== false);
      if (accepted === false) {
        return {
          ok: false,
          reason: 'value_rejected',
          requested: args.value,
          message: 'That date was not accepted — it must be a real date and the applicant must be at least 18 years old. Ask the user for a valid date of birth.',
        };
      }
      const done = await settled(screen, { ok: true, date_set: args.value });
      const after = freshTarget(getCurrentScreen(), dateTarget);
      return { ...done, applied: after?.getValue?.() ?? '' };
    }

    // "show": bring a control (or a whole option group, e.g. "Employment") into view and light it up,
    // changing nothing. The agent calls it BEFORE asking about a field, so the user is already
    // looking at the field when the question is spoken.
    if (args.action === 'show') {
      if (!target) {
        const g = String(args.target ?? '').trim().toLowerCase();
        target = listTargets(screen).find(t => !!t.group && (t.group.toLowerCase() === g || t.group.toLowerCase().includes(g) || looselyNames(t.group, g))) ?? null;
      }
      if (!target) return { ok: false, reason: 'not_found', available: describeScreen(screen).slice(0, 25) };
      const fxT = { label: target.label, group: target.group };
      await agentApproach(screen, fxT, { reveal: !target.fixed });
      const moved = screenMoved(screen);
      if (moved) return moved;
      emitFx('done', fxT.label, fxT.group);
      return { ok: true, shown: target.group ?? target.label };
    }

    if (!target) {
      // Hand back the real labels so the model can retry with a valid one
      // instead of guessing again.
      return { ok: false, reason: 'not_found', available: describeScreen(screen).slice(0, 25) };
    }

    // Skipping a step is the user's decision. Even when the user asked for it by voice,
    // make them confirm with a tap on the confirmation sheet, so the agent can never
    // skip on its own initiative.
    if (args.action === 'tap' && SKIP_LABEL.test(target.label)) {
      const question = 'Skip this step?';
      let skipped = false;
      const skipTarget = target;
      const answer = await confirmOrHandBack(question, { confirmLabel: 'Skip', cancelLabel: 'Stay here' }, () => {
        if (getCurrentScreen() !== screen) return; // they moved on some other way meanwhile
        skipped = true;
        (freshTarget(screen, skipTarget) ?? skipTarget).onTap?.();
      });
      if (answer === 'waiting') return waitingForUser(question, 'Skip');
      if (answer === 'yes') return settled(screen, { ok: skipped, tapped: target.label });
      return {
        ok: false,
        refused: true,
        reason: 'skip_not_confirmed',
        message:
          'The user did not confirm skipping. Do not tap Skip yourself and do not offer to skip ' +
          'for them. Carry on with the step in front of the user.',
      };
    }

    // A disabled control exists but can't be actioned yet. Say so explicitly, and
    // list what IS actionable, so the model can satisfy the precondition (e.g.
    // accept the terms) instead of concluding the control doesn't exist.
    if (target.disabled) {
      return {
        ok: false,
        reason: 'disabled',
        label: target.label,
        message:
          `"${target.label}" is on screen but not enabled yet. Something is still required — ` +
          'check for an unticked checkbox or an empty required field, complete it, then retry.',
        actionable_now: listTargets(screen)
          .filter(t => !t.disabled)
          .map(t => t.label)
          .slice(0, 20),
      };
    }

    switch (args.action) {
      case 'tap': {
        if (!target.onTap) return { ok: false, reason: 'not_tappable', kind: target.kind };
        // Show the user what is about to be pressed: scroll it into view, light it up, dip + click.
        const fxT = { label: target.label, group: target.group };
        // The tab bar floats over the page: light it up where it is (never scroll to it) and give
        // tab switches their own cue.
        await agentApproach(screen, fxT, { reveal: !target.fixed });
        await agentPress(fxT, target.fixed ? 'nav' : target.kind === 'chips' ? 'select' : 'tap');
        const moved = screenMoved(screen);
        if (moved) return moved;
        const primaryBusyBefore = anyPrimaryDisabled(screen);
        // Proceed on the apply pop-up opens the lender's own page. She announced "I have submitted your application" here.
        const openingLender = isApplyPopupOpen() && !CANCEL_LABELS.has(target.label);
        (freshTarget(screen, target)?.onTap ?? target.onTap)();
        emitFx('done', fxT.label, fxT.group);
        return settled(screen, {
          ok: true,
          tapped: target.label,
          ...(openingLender ? { application_status: 'NOT_SUBMITTED', say: "Only that you are opening the lender's page and they should finish the steps there. Nothing is submitted or approved yet." } : {}),
        }, { primaryBusyBefore });
      }

      case 'set_input':
        if (target.sensitive) {
          return {
            ok: false,
            refused: true,
            reason: 'sensitive_field',
            message: `Ask the user to type ${target.label} themselves.`,
          };
        }
        if (!target.setValue) return { ok: false, reason: 'not_fillable', kind: target.kind };
        {
          // Scroll the field into view first so the user can watch it fill, then type it in
          // character by character with keyboard ticks. The handler captured at registration goes
          // stale as the field re-renders, so every keystroke is written through a fresh lookup.
          const fxT = { label: target.label, group: target.group };
          await agentApproach(screen, fxT);
          const moved = screenMoved(screen);
          if (moved) return moved;
          await typeText({
            current: String(freshTarget(screen, target)?.getValue?.() ?? ''),
            text: args.value ?? '',
            write: v => (freshTarget(screen, target)?.setValue ?? target.setValue!)(v),
          });
          agentSettle(fxT);
          lastFill = { screen, at: Date.now() };
        }
        {
          const done = await settled(screen, { ok: true, field: target.label });
          // Report what the field actually holds now (digit-stripping, max length...),
          // not what was asked for.
          const after = freshTarget(getCurrentScreen(), target);
          const committed = after?.getValue ? String(after.getValue() ?? '') : (args.value ?? '');
          return {
            ...done,
            value: committed,
            ...(committed !== (args.value ?? '') ? { note: 'The field kept a different value than requested (it filters or limits input).' } : {}),
          };
        }

      case 'set_toggle': {
        const on = args.value === undefined ? true : args.value === 'true';
        const fxT = { label: target.label, group: target.group };
        await agentApproach(screen, fxT);
        await agentPress(fxT, on ? 'toggleOn' : 'toggleOff');
        const moved = screenMoved(screen);
        if (moved) return moved;
        if (!target.setValue) {
          // Many consent rows are plain <Pressable>s that flip their own state, so
          // they surface as buttons with no setValue. Tapping is the only way to
          // change them — do that rather than failing outright. Their prior state
          // isn't readable, so report that this was a flip, not an absolute set.
          if (target.onTap) {
            target.onTap();
            return settled(screen, {
              ok: true,
              toggled_by_tap: target.label,
              note: 'This control has no readable state; tapping flips it. Verify with read_screen if it matters.',
            });
          }
          return { ok: false, reason: 'not_togglable', kind: target.kind };
        }
        (freshTarget(screen, target)?.setValue ?? target.setValue)(on);
        emitFx('done', fxT.label, fxT.group);
        {
          const done = await settled(screen, { ok: true, toggle: target.label });
          const after = freshTarget(getCurrentScreen(), target);
          const checked = after?.getValue ? !!after.getValue() : on;
          return checked === on ? { ...done, checked } : { ...done, ok: false, reason: 'not_applied', checked, message: 'The control did not change to the requested state.' };
        }
      }

      case 'set_value': {
        if (!target.setValue) return { ok: false, reason: 'not_settable', kind: target.kind };
        const raw = args.value ?? '';
        const isDate = /^\d{4}-\d{2}-\d{2}$/.test(raw);
        const num = Number(raw);
        const fxT = { label: target.label, group: target.group };
        await agentApproach(screen, fxT);
        const moved = screenMoved(screen);
        if (moved) return moved;
        // Dates stay strings; numeric sliders are passed as numbers.
        let accepted: void | boolean = undefined;
        if (target.kind === 'slider' && Number.isFinite(num) && raw !== '') {
          // Walk the slider to the new value so the user sees it move (and hears it detent).
          await slideTo({
            from: Number(freshTarget(screen, target)?.getValue?.()),
            to: num,
            write: v => (freshTarget(screen, target)?.setValue ?? target.setValue!)(v),
          });
        } else {
          accepted = target.setValue(!isDate && Number.isFinite(num) && raw !== '' ? (num as any) : raw);
        }
        agentSettle(fxT, accepted !== false);
        // A target returns `false` when it refuses the value (a date that is not YYYY-MM-DD, not a
        // real day, or under 18). Reporting that as ok:true made the agent believe the date was set.
        if (accepted === false) {
          return {
            ok: false,
            reason: 'value_rejected',
            control: target.label,
            requested: raw,
            message:
              target.kind === 'date'
                ? 'That date was not accepted. It must be a real date, written YYYY-MM-DD, and the person must be at least 18. Ask the user for their date of birth again in plain words.'
                : 'That value was not accepted. Ask the user for it again in plain words.',
          };
        }
        {
          const done = await settled(screen, { ok: true, control: target.label, requested: raw });
          // `applied` is read AFTER the re-render (the old object's getValue still
          // returns the pre-change value), and may differ from `requested` (clamped
          // to the slider's range/step).
          const after = freshTarget(getCurrentScreen(), target);
          return {
            ...done,
            applied: after?.getValue ? after.getValue() : undefined,
          };
        }
      }

      case 'scroll': {
        const scroller = target.scrollBy ? target : findTarget(screen, 'page', 'scroll');
        if (!scroller?.scrollBy) return { ok: false, reason: 'not_scrollable' };
        playSound('scroll');
        scroller.scrollBy(args.amount || 'page', args.direction || 'down');
        return { ok: true, scrolled: args.amount || 'page', direction: args.direction || 'down' };
      }

      default:
        return { ok: false, reason: 'unknown_action' };
    }
  }

  /* ── 1. Read the screen ─────────────────────────────────────── */
  agent.registerTool<Record<string, never>>({
    name: 'read_screen',
    description:
      'Read the CURRENT screen. Returns the visible text and every control the user can act on ' +
      '(buttons, text fields, toggles, sliders, date pickers, lists) with their current values. ' +
      'Call this whenever you are unsure what is on screen, before acting, or when the user asks ' +
      'what they are looking at.',
    schema: { type: 'object', properties: {} },
    handler: () => {
      const screen = getCurrentScreen();
      const ctx = buildPageContext(screen) as any;
      return {
        ok: true,
        screen,
        ...getScreenHint(screen),
        summary: ctx.screen_overview,
        controls: listTargets(screen).map(t => {
          const { value, ...d } = describeTarget(t) as Record<string, unknown>;
          return {
            ...d,
            ...(t.disabled ? { note: 'not actionable until its precondition is met' } : {}),
            ...(t.sensitive ? { note: 'cannot be filled by voice' } : {}),
            ...(value !== undefined ? { current_value: value } : {}),
          };
        }),
      };
    },
  });

  /* ── 2. The generic executor ─────────────────────────────────── */
  agent.registerTool<PerformUiActionArgs>({
    name: 'perform_ui_action',
    description:
      'Act on ONE control on the current screen when no dedicated tool fits. Use the control\'s ' +
      'visible label as "target" (call read_screen first if unsure). Actions: "tap" a button/row/chip; ' +
      '"set_input" to type into a text field; "set_toggle" with "true"/"false"; "set_value" for a slider ' +
      'or date (dates as YYYY-MM-DD); "scroll" to move the page (pass "direction" to scroll back up); ' +
      '"show" to scroll a control into view and highlight it WITHOUT changing it.',
    schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['tap', 'set_input', 'set_toggle', 'set_value', 'scroll', 'show'] },
        target: { type: 'string', description: 'the control\'s visible on-screen label' },
        group: { type: 'string', description: 'the question an option belongs to, e.g. "Gender"; needed when the same option appears under several' },
        value: { type: 'string', description: 'text, "true"/"false", a number, or YYYY-MM-DD' },
        amount: { type: 'string', enum: ['small', 'page', 'top', 'bottom'], description: 'for scroll only' },
        direction: {
          type: 'string',
          enum: ['up', 'down'],
          description: 'for scroll only, with amount "small"/"page"; defaults to "down". Use "up" to scroll back up.',
        },
      },
      required: ['action', 'target'],
    },
    handler: performAction,
  });

  /* ── 3. Dedicated aliases the dashboard prompt names ─────────── */
  const alias = <T extends Record<string, any>>(
    name: string,
    description: string,
    properties: Record<string, JSONSchema>,
    required: string[],
    toArgs: (args: T) => PerformUiActionArgs,
    extra: { requiresConfirmation?: boolean; confirmationMessage?: string } = {},
  ) =>
    agent.registerTool<T>({
      name,
      description,
      schema: { type: 'object', properties, required },
      handler: (args: T) => performAction(toArgs(args)),
      ...extra,
    });

  alias<{ label: string; value: string }>(
    'fill_field',
    'Type a value into a named text field on the current screen.',
    { label: { type: 'string', description: "the field's visible label" }, value: { type: 'string' } },
    ['label', 'value'],
    a => ({ action: 'set_input', target: a.label, value: a.value }),
  );

  alias<{ label: string; group?: string }>(
    'show_field',
    'Scroll a field or option group into view and highlight it WITHOUT changing it. Call this right before you ask the user about it (e.g. before asking for employment type), so they can see it while you ask.',
    {
      label: { type: 'string', description: "the field's visible label, or the option group name (e.g. \"Employment\")" },
      group: { type: 'string' },
    },
    ['label'],
    ({ label, group }) => ({ action: 'show', target: label, group }),
  );

  // Point at what you're talking about on the offers / compare screens WITHOUT
  // changing anything: scroll the named lender's tile (or the lender/number for a
  // metric) into view and make it stand out while you speak about it. On the
  // compare matrix this scrolls to the right column and pulses the row; on the
  // offers list it rings the lender's card. Falls back to the ordinary
  // show-and-highlight for any other control.
  agent.registerTool<{ target: string }>({
    name: 'highlight',
    description:
      'While you are TALKING ABOUT an offer or a number on the offers or compare screen, call this to ' +
      'draw the user\'s eye to it — it scrolls that offer or figure into view and makes it stand out, ' +
      'WITHOUT selecting or changing anything. Pass "target" as the lender name ("HDFC") to spotlight ' +
      'that offer, or the thing you are comparing ("lowest EMI", "interest rate", "processing fee", ' +
      '"total interest", "cheapest overall") to spotlight that number on the best lender, or both ' +
      '("HDFC processing fee"). Use it naturally as you narrate offers; never announce that you are doing it.',
    schema: {
      type: 'object',
      properties: { target: { type: 'string', description: 'a lender name, a metric, or both' } },
      required: ['target'],
    },
    handler: async ({ target }) => {
      const screen = getCurrentScreen();
      if (focusOnScreen(screen, String(target ?? ''))) return { ok: true, highlighted: target };
      // Fall back to the generic reveal-and-ring for a named control (e.g. an offer card).
      return performAction({ action: 'show', target: String(target ?? '') });
    },
  });

  alias<{ label: string; checked?: boolean }>(
    'set_checkbox',
    'Tick or untick a checkbox or switch by its visible label.',
    { label: { type: 'string' }, checked: { type: 'boolean' } },
    ['label'],
    a => ({ action: 'set_toggle', target: a.label, value: String(a.checked ?? true) }),
  );

  alias<{ option: string; group?: string }>(
    'select_option',
    'Choose an option, chip, card or list item by its visible text. When the same option text appears ' +
      'in more than one group (e.g. "Other" under Gender and Employment), also pass "group" — the field name shown with the option.',
    { option: { type: 'string' }, group: { type: 'string', description: 'the field the option belongs to, e.g. "Gender"' } },
    ['option'],
    a => ({ action: 'tap', target: a.option, group: a.group }),
  );

  alias<{ date: string }>(
    'set_date',
    'Set the date on a date picker. Always pass YYYY-MM-DD.',
    { date: { type: 'string', description: 'YYYY-MM-DD' } },
    ['date'],
    a => ({ action: 'set_value', target: 'Date', value: a.date }),
  );

  alias<{ amount: number }>(
    'set_loan_amount',
    'Set the desired loan amount, in rupees (any amount from 25000 to 1500000, in steps of 5000). Ask the customer how much they need and use THEIR figure; never choose an amount for them and never default to the minimum.',
    { amount: { type: 'number' } },
    ['amount'],
    a => ({ action: 'set_value', target: '@role:amount', value: String(a.amount) }),
  );

  alias<{ months: number }>(
    'set_tenure',
    'Set the loan tenure slider, in months.',
    { months: { type: 'number' } },
    ['months'],
    a => ({ action: 'set_value', target: '@role:tenure', value: String(a.months) }),
  );

  alias<{ rate: number }>(
    'set_interest_rate',
    'Set the interest-rate slider, in percent per annum.',
    { rate: { type: 'number' } },
    ['rate'],
    a => ({ action: 'set_value', target: '@role:rate', value: String(a.rate) }),
  );

  alias<Record<string, never>>(
    'continue_next',
    "Press this screen's main forward action (Continue / Next / Get Started / Proceed / Send OTP).",
    {},
    [],
    () => ({ action: 'tap', target: 'continue' }),
  );

  alias<Record<string, never>>('go_back', 'Go back to the previous screen.', {}, [], () => ({
    action: 'tap',
    target: 'Back',
  }));

  // Logout runs the real store action (clears the session + returns to the
  // welcome flow) from ANY screen — the old version tried to tap a "Log out"
  // button that only exists on the Profile screen, so it silently did nothing
  // everywhere else.
  agent.registerTool<{ amount: number; months: number; annual_rate: number }>({
    name: 'calculate_emi',
    description:
      'Work out a monthly EMI exactly. Use it for EVERY "what would the EMI be" question, from any screen, and say monthly_emi as it is. ' +
      'Never work an EMI out yourself. Use the figures the customer gave; if one is missing, ask for it. For a real offer read its own EMI instead.',
    schema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'loan amount in rupees' },
        months: { type: 'number', description: 'repayment period in months' },
        annual_rate: { type: 'number', description: 'interest rate, percent a year' },
      },
      required: ['amount', 'months', 'annual_rate'],
    },
    handler: (args: { amount: number; months: number; annual_rate: number }) => {
      const [amount, months, rate] = [args.amount, args.months, args.annual_rate].map(Number);
      if (!(amount > 0) || !(months > 0) || !(rate >= 0)) {
        return { ok: false, reason: 'missing_figures', message: 'Ask the user for the loan amount, the period and the interest rate.' };
      }
      const monthly = emi(amount, rate, months);
      return { ok: true, monthly_emi: Math.round(monthly), total_interest: Math.round(monthly * months - amount), total_payable: Math.round(monthly * months), note: 'An estimate; the real figures come from the lender.' };
    },
  });

  agent.registerTool<Record<string, never>>({
    name: 'logout',
    description: 'Log the user out of SwiftLoan. Ends the session from any screen.',
    schema: { type: 'object', properties: {} },
    handler: async () => {
      const question = 'Log out of SwiftLoan?';
      const answer = await confirmOrHandBack(question, undefined, () => actions.logout());
      if (answer === 'waiting') return waitingForUser(question, 'Allow');
      if (answer === 'no') return { ok: false, reason: 'user_declined', message: 'The user chose to stay logged in.' };
      return { ok: true, logged_out: true };
    },
  });

  /* ── 4. Navigation ──────────────────────────────────────────── */
  const navDescription =
    'Navigate to a named app screen: home, loans, fare (My Offers), compare (compare offers), ' +
    'calculator, help, tickets (every complaint or problem goes here: raise a ticket yourself, read replies; not the grievance email), notifications, profile (details, app language, and switches for promotional / loan / security messages: turn them on or off yourself), basicpan (start an application), basic, handoff, status, repay, ' +
    'disbursed, mobile. ' +
    'Prefer tapping a visible control when one exists.';

  /** Waits (bounded) until `screen` is the current one AND has published its controls. */
  const untilScreenReady = async (screen: string): Promise<void> => {
    if (fxIsInstant()) return; // tests: no real renders to wait for
    const nap = () => new Promise<void>(r => setTimeout(r, 25));
    const becameCurrent = Date.now() + 2000;
    while (Date.now() < becameCurrent && getCurrentScreen() !== screen) await nap();
    // The tab bar registers its buttons the instant a main screen becomes current, so "has any control"
    // is not enough: wait for the screen's own auto-discovered controls (a render or two later, ~1 s on a
    // busy phone), otherwise the reply and the page_context go out half-empty and the full page follows.
    const published = Date.now() + 1500;
    while (Date.now() < published && getCurrentScreen() === screen && !hasPublishedGraph(screen)) await nap();
    // Data screens (My Loans) publish an empty page first and their button ~200 ms later, once the data
    // arrives. Wait only while the screen has no real control yet (just the page scroll), and stop the
    // moment one appears — so a screen that already has its controls pays no extra delay at all.
    const hasRealControl = () => listTargets(screen).some(t => !t.fixed && t.kind !== 'scroll');
    const loading = Date.now() + 500;
    while (Date.now() < loading && getCurrentScreen() === screen && !hasRealControl()) await nap();
  };

  const navHandler = async ({ screen }: { screen: string }) => {
    const before = getCurrentScreen();
    if (ONBOARDING_SCREENS.has(before)) {
      return {
        ok: false,
        refused: true,
        reason: 'finish_this_step',
        message:
          'The user is in the first-run flow. Do not navigate away on your own — help them complete ' +
          'the step in front of them (the screen advances when it is done).',
      };
    }
    const landed = actions.navigateToScreen(screen);
    if (!landed) return { ok: false, reason: 'unknown_screen', available_screens: 'see description' };
    // The agent changing screens used to be silent. Same cue as a manual tab switch, and the
    // destination tab (when it has one) dips and ripples so the user sees where it went.
    if (landed.landed !== before) {
      playSound('nav');
      const tab = tabLabelForScreen(landed.landed);
      if (tab) emitFx('press', tab);
    }
    // Wait for the destination screen itself before reporting. settled() only waits for the NEXT
    // publish of ANY screen (and at most 250 ms), but the screen change commits after a render the
    // phone can delay (the nav sound and press animation start here). Replying early said
    // `screen_after: home, navigated: false` with Home's controls, and the context update went out
    // for the new page with no controls registered yet — so the agent tapped a Home button that was
    // gone, then had to call read_screen to recover.
    const waitedForScreen = landed.landed !== before && !fxIsInstant();
    if (landed.landed !== before) await untilScreenReady(landed.landed);
    // Report where the app REALLY is after the render commits — not the screen
    // that was requested, and not the previous screen's controls (which is what
    // describing the screen synchronously returned).
    const result = await settled(before, { ok: true, requested: screen }, { alreadyWaited: waitedForScreen });
    return landed.landed !== landed.requested
      ? { ...result, redirected: true, note: `"${screen}" is not available right now; the app is on "${result.screen_after}".` }
      : result;
  };

  agent.registerTool<{ screen: string }>({
    name: 'navigate_screen',
    description: navDescription,
    schema: { type: 'object', properties: { screen: { type: 'string' } }, required: ['screen'] },
    handler: navHandler,
  });

  // Alias: the dashboard prompt says "Navigate → navigate".
  agent.registerTool<{ screen: string }>({
    name: 'navigate',
    description: navDescription,
    schema: { type: 'object', properties: { screen: { type: 'string' } }, required: ['screen'] },
    handler: navHandler,
  });

  /* ── 5. Open a specific loan/application by its reference number ── */
  agent.registerTool<{ reference: string }>({
    name: 'open_loan',
    description:
      'Open a specific loan or application when the user gives its Loan Reference Number ' +
      '(e.g. "open loan SL-2024-00042" or "show me reference 42"). Looks the reference up and ' +
      'navigates to My Loans, where it now appears selected — read its live status back from the ' +
      'tool result / api_context rather than a dedicated details screen (none exists right now). ' +
      'Use this instead of navigate_screen whenever the user names a reference number.',
    schema: {
      type: 'object',
      properties: { reference: { type: 'string', description: 'the loan/application reference number the user said' } },
      required: ['reference'],
    },
    handler: async ({ reference }) => {
      const result = await actions.openLoan(reference);
      if (result && result.ok !== false) playSound('nav'); // it lands on My Loans — same cue as any tab switch
      return result;
    },
  });

  /* ── 6. Language preference ─────────────────────────────────── */
  agent.registerTool<{ language: string }>({
    name: 'set_language',
    description:
      'Persist the language the user wants the AGENT to speak — English, Hindi, or Telugu — as ' +
      'their agent_language, for the rest of THIS call and every future call (it is saved to their ' +
      "account, not just remembered for this session). This is separate from preferred_language, " +
      "which is the app's own screen-text language and is never changed by this tool. Call this " +
      'when the user explicitly asks to switch language, or clearly states which language they ' +
      'want, e.g. "speak to me in Telugu" or "मुझसे हिंदी में बात करो" — not just because they said ' +
      'one sentence in another language.',
    schema: {
      type: 'object',
      properties: { language: { type: 'string', description: '"English", "Hindi", or "Telugu" (or en/hi/te)' } },
      required: ['language'],
    },
    handler: ({ language }) => {
      const code = normalizeLanguage(language);
      if (!code) return { ok: false, reason: 'unsupported_language', supported: ['English', 'Hindi', 'Telugu'] };
      actions.setLanguage(code);
      return { ok: true, lang: code };
    },
  });

  agent.registerTool<{ language: string }>({
    name: 'set_app_language',
    description:
      "Change the app's own screen-text language — English, Hindi, or Telugu (preferred_language). " +
      'Works from any screen, without navigating anywhere first. This is separate from set_language, ' +
      "which changes only the AGENT's own speaking voice (agent_language) and never the screens. Call " +
      'this when the user asks to change the APP/SCREEN language specifically, e.g. "change the app ' +
      'to Hindi" or "switch the screens to Telugu" — not for a request to speak a different language.',
    schema: {
      type: 'object',
      properties: { language: { type: 'string', description: '"English", "Hindi", or "Telugu" (or en/hi/te)' } },
      required: ['language'],
    },
    handler: ({ language }) => {
      const code = normalizeLanguage(language);
      if (!code) return { ok: false, reason: 'unsupported_language', supported: ['English', 'Hindi', 'Telugu'] };
      actions.setAppLanguage(code);
      return { ok: true, lang: code };
    },
  });

  /* ── 6. Save applicant details gathered before an application exists ── */
  agent.registerTool<{ details: Record<string, unknown> }>({
    name: 'save_applicant_details',
    description:
      'Save applicant details the user told you conversationally BEFORE they reached the application ' +
      'form — a first-time caller with no history yet, per the prompt\'s "Proactive Details Collection" ' +
      'rule. Keys are free-form: use whatever field names fit what was actually said (e.g. fullName, ' +
      'dob, gender, qualification, email, pincode, addressLine1, city, state, residenceType, ' +
      'employmentType, monthlyIncome, salaryMode, company, loanPurpose, loanAmount). Safe to call more ' +
      'than once as more comes up in conversation — each call merges into what is already saved, it ' +
      'does not replace it. Persisted on-device, so even a call on a LATER day can read this back (via ' +
      'page_context\'s savedApplicantDraft) and prefill the application instead of asking again. Never ' +
      'save anything covered by the Sensitive Data Handling Protocol (PAN, Aadhaar, PINs, passwords, ' +
      'card numbers) — those were never collected this way in the first place.',
    schema: {
      type: 'object',
      properties: { details: { type: 'object', description: 'key→value applicant details collected so far' } },
    },
    handler: (args: Record<string, unknown>) => {
      const { details, ...flat } = args as { details?: Record<string, unknown>; [key: string]: unknown };
      delete flat.phone_number;
      // On the form itself the fields are the truth. A draft saved from here outlived the form: an employer the user
      // never said was stored, and the corrected one was refused for its shape (2026-12-24).
      if (FORM_SCREENS.has(getCurrentScreen())) {
        return { ok: false, reason: 'use_the_form', message: 'The application form is open: put what the user said into its fields instead. Only use what they actually said.' };
      }
      // The model often sends the details at the top level instead of inside "details".
      const all = { ...flat, ...(details || {}) };
      if (!Object.keys(all).length) return { ok: false, reason: 'nothing_to_save' };
      actions.saveApplicantDetails(all);
      return { ok: true, saved: Object.keys(all) };
    },
  });
}
