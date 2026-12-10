/**
 * SwiftLoan — native React Native port of the SwiftLoan design bundle.
 * A faithful, screen-for-screen mirror with the original navigation flow.
 */
import { loginCanGoBack } from './src/utils/loginBack';
import React, { useCallback, useEffect, useRef } from 'react';
import { AppState, BackHandler, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StoreProvider, useStore } from './src/state/store';
import Router from './src/Router';
import { BottomNav } from './src/components/Frame';
import WelcomeGate from './src/components/WelcomeGate';
import WelcomePrefetch from './src/components/WelcomePrefetch';
import ContextBanner from './src/components/ContextBanner';
import OfflineNotice from './src/components/OfflineNotice';
import VoiceWidget from './src/voice/ui/VoiceWidget';
import ConfirmationSheet from './src/voice/ui/ConfirmationSheet';
import ResumePrompt from './src/components/ResumePrompt';
import ApplyConfirm from './src/components/ApplyConfirm';
import { nudgeFor, DEFAULT_TIMERS, NudgeTimers, nudgeStartMs, setLiveNudgeTimers, nudgeSnoozeRemaining, onNudgeWake } from './src/voice/nudges';
import { trackEvent, api, isAuthed, NudgeConfigDTO } from './src/api/client';
import { loadNudgeTimers, saveNudgeTimers } from './src/state/session';
import { agent } from './src/voice';
import { activateKeepAwake, deactivateKeepAwake } from '@sayem314/react-native-keep-awake';

const toTimers = (d: NudgeConfigDTO): NudgeTimers => ({
  enabled: d.nudgeEnabled,
  idleMs: d.nudgeIdleMs,
  dropoffMs: d.nudgeDropoffMs,
  eligibleMs: d.nudgeEligibleMs,
  startMs: d.nudgeStartMs,
  rotateMs: d.nudgeRotateMs,
  snoozeMs: d.nudgeSnoozeMs,
});

// Voice FAB is shown on every screen except the splash and the first-launch
// privacy/terms screen. VoiceWidget also self-hides when Ello isn't configured. The `voiceFabUnlocked` flag (and
// the Profile 5-tap gesture / nudge that set it) are retained but no longer gate
// visibility.
function VoiceFabGate() {
  const { state } = useStore();
  // Hidden on the first-launch Terms & Privacy screen: accepting them is the user's
  // own act, so the assistant isn't available there (and not on the splash before
  // it). It appears on the mobile screen, right after "Accept & Continue".
  if (state.screen === 'splash' || state.screen === 'privacy') return null;
  return <VoiceWidget />;
}

/**
 * Without this, the hardware/gesture back button on Android has nothing to
 * pop — there's no navigation stack, just one Activity — so it fell through
 * to the OS default of closing the app instead of going to the previous
 * screen. On `home` (the app's root), let the default behavior through so
 * back still exits normally; every other screen navigates back in-app.
 */
function BackHandlerBridge() {
  const { state, back, set } = useStore();
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (state.screen === 'home' || state.screen === 'splash') return false;
      if (state.screen === 'mobile') {
        // On the OTP view (otpSent=true) Back returns to the number-entry state.
        if (state.otpSent) { set({ otpSent: false }); return true; }
        // Opened from inside the app (Basic details / PAN asked to sign in, Intro): go back there (SL-19).
        if (loginCanGoBack(state.history)) { back(); return true; }
        // First-launch login is a root screen: the privacy policy is accepted once at first
        // launch and never shown again, so Back doesn't return to it — let Android
        // background/exit the app as it would from Home.
        return false;
      }
      back();
      return true;
    });
    return () => sub.remove();
  }, [state.screen, state.otpSent, state.history, back, set]);
  return null;
}

/**
 * Proactive-help tips. NUDGE_START_MS after the user lands on a screen — touched
 * or not — the Ruby button gets a tip bubble that cycles through that screen's
 * tips and stays until the screen changes or a call starts (see nudges.ts and
 * VoiceWidget). One `nudge` tracking event per screen visit.
 */
function AppShell() {
  const { state, set } = useStore();
  const screen = state.screen;
  const nudgeIdRef = useRef(0);
  const setRef = useRef(set); setRef.current = set;
  // Tip language. On the language picker, until the user actually taps a language
  // (selectedLang), the saved `lang` is just a leftover from a previous session, so
  // the tip stays English (the default) instead of showing e.g. Telugu unprompted.
  const tipLang = screen === 'language' && !state.selectedLang ? null : state.lang;
  const langRef = useRef(tipLang); langRef.current = tipLang;
  const nudgeRef = useRef(state.voiceNudge); nudgeRef.current = state.voiceNudge;
  // "Applied but no offers" — a finding run that returned nothing leaves
  // offersError set; the offers-surface tip then points to re-check/explore
  // instead of "pick an offer". Kept in a ref so the fire() closure reads it live.
  const noOffersRef = useRef(false); noOffersRef.current = !!state.offersError;
  // While the Ruby welcome intro is playing we suppress tips entirely (read live in
  // the fire() closure), so no nudge bubble pops up over the overlay.
  const welcomeRef = useRef(false); welcomeRef.current = state.welcomePending;
  // Admin on/off switch and the start/rotate/snooze timings (from the backend, Admin → App config).
  const timersRef = useRef<NudgeTimers>(DEFAULT_TIMERS);

  // Load the last-known config instantly, then fetch fresh; re-fetch on every
  // foreground so an admin change is picked up without an app restart.
  const refreshConfig = useCallback(async () => {
    try {
      const r = await api.nudgeConfig();
      if (r?.data) { timersRef.current = toTimers(r.data); setLiveNudgeTimers(timersRef.current); saveNudgeTimers(timersRef.current); }
    } catch { /* keep current timers on failure */ }
  }, []);
  useEffect(() => {
    loadNudgeTimers<NudgeTimers>().then((t) => { if (t) { timersRef.current = t; setLiveNudgeTimers(t); } });
    refreshConfig();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refreshConfig(); });
    return () => sub.remove();
  }, [refreshConfig]);

  // New screen: drop the previous screen's tip and start a fresh clock.
  useEffect(() => {
    setRef.current({ voiceNudge: null });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      // The user closed the bubble recently: wait out the snooze (the wake
      // listener below also fires this the moment it ends).
      const snoozed = nudgeSnoozeRemaining();
      if (snoozed > 0) { timer = setTimeout(fire, snoozed); return; }
      // Never show (or track) a tip during a live call; try again shortly so a
      // call that ends on this same screen still gets its tip.
      const status = agent.getStatus();
      if (status !== 'idle' && status !== 'ended') { timer = setTimeout(fire, 3000); return; }
      // Hold tips while the Ruby welcome intro is on screen; retry once it ends.
      if (welcomeRef.current) { timer = setTimeout(fire, 1500); return; }
      const cfg = nudgeFor(screen, timersRef.current, isAuthed(), langRef.current, { noOffers: noOffersRef.current });
      if (!cfg) return;
      nudgeIdRef.current += 1;
      setRef.current({ voiceFabUnlocked: true, voiceNudge: { id: nudgeIdRef.current, labels: cfg.labels, reason: cfg.reason } });
      trackEvent('nudge', cfg.reason, screen, { label: cfg.labels[0] });
    };
    timer = setTimeout(fire, nudgeStartMs());
    const offWake = onNudgeWake(() => { if (timer) clearTimeout(timer); fire(); });
    return () => { if (timer) clearTimeout(timer); offWake(); };
  }, [screen]);

  // The user switched language (e.g. on the language picker) while a tip is up:
  // re-word the visible bubble in the new language. Same id/reason, so the bubble
  // swaps its text in place instead of popping up again or logging a new event.
  useEffect(() => {
    const cur = nudgeRef.current;
    if (!cur) return;
    const cfg = nudgeFor(screen, timersRef.current, isAuthed(), tipLang, { noOffers: noOffersRef.current });
    if (cfg && cfg.reason === cur.reason && cfg.labels[0] !== cur.labels[0]) {
      setRef.current({ voiceNudge: { ...cur, labels: cfg.labels } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipLang]);

  return (
    <View style={{ flex: 1 }}>
      <Router />
      <ContextBanner />
      {/* Persistent tab bar + FAB (rendered above the screens): the bar slides
          down/up and the FAB rolls between the notch and the corner. */}
      <BottomNav />
      <VoiceFabGate />
      <ConfirmationSheet />
      <ResumePrompt />
      <ApplyConfirm />
      <OfflineNotice />
      <BackHandlerBridge />
      {/* Ruby welcome intro — rendered LAST so it's the top-most view in the single
          app window, covering the dashboard, tab bar and FAB and blocking all touches
          until it finishes (see RubyWelcome). Driven by store.welcomePending, set on
          login / long-press and cleared here when the intro ends. */}
      <WelcomeGate />
      {/* Warms the welcome-intro CDN assets into cache on first launch (no-op once
          cached or when no CDN is configured), so the intro plays from next launch. */}
      <WelcomePrefetch />
    </View>
  );
}

export default function App() {
  // Dev builds keep the screen on while the app is in front, so a long on-device test session
  // (agent calls, logcat watching) isn't interrupted by the screen timeout. Release builds never do.
  useEffect(() => {
    if (!__DEV__) return undefined;
    try {
      activateKeepAwake();
    } catch {
      // best-effort
    }
    return () => {
      try {
        deactivateKeepAwake();
      } catch {
        // best-effort
      }
    };
  }, []);

  return (
    <SafeAreaProvider>
      <StoreProvider>
        <AppShell />
      </StoreProvider>
    </SafeAreaProvider>
  );
}
