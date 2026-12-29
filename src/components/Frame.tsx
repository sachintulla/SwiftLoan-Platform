import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  StatusBar,
  ScrollView,
  ViewStyle,
  StyleProp,
  useWindowDimensions,
  Image,
  Animated,
  Easing,
  Vibration,
  Keyboard,
  Platform,
  TextInput,
} from 'react-native';
import type { AgentStatus } from '../voice/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Defs, RadialGradient, Stop, Rect, Path, G, Filter, FeGaussianBlur } from 'react-native-svg';
import Icon from './Icon';
import { LogoLockup } from './Logo';
import { colors, font, heroGradient } from '../theme/tokens';
import { useStore, useT, Screen as ScreenName, TAB_SCREENS, toastDurationMs, type ToastKind } from '../state/store';
import { publishScreenGraph, registerTarget, clearScreenGraph } from '../voice/actionRegistry';
import { VoiceReachable } from '../voice/renderedTargets';

// Approx height of the pinned footer bar (padding + a 48–56pt CTA). Reserved on
// footer screens so the keyboard lifts the focused field above the footer too.
const FOOTER_RESERVE = 88;

/** Pure so it's directly unit-testable without mounting a ScrollView. */
export function scrollDelta(amount: 'small' | 'page', direction: 'up' | 'down' = 'down'): number {
  const magnitude = amount === 'page' ? 700 : 220;
  return direction === 'up' ? -magnitude : magnitude;
}
import { buildScreenGraph } from '../voice/screenGraph';
import { agent } from '../voice';
import { onAudioLevel } from '../voice/audio/nativeAudioBridge';
import { vlog } from '../voice/log';
import { registerScroller } from '../feedback/agentFx';
import { NAV_TABS } from './navTabs';
import { isAgentActive, playManualSound } from '../feedback/sounds';

// The assistant avatar is the single persistent floating FAB (VoiceWidget) that
// animates into the tab-bar notch on tab screens. With this on, the tab bar
// reserves the notch (no duplicate avatar) and the FAB owns the visual.
const FAB_OWNS_NOTCH = true;

/* ─────────────────────────────────────────────────────────────
 * App background — the layered radial + linear gradient ground used on all
 * non-hero screens, ported from the design root container. Faint ambient
 * banking icons drift behind the content, exactly as in the source.
 * ───────────────────────────────────────────────────────────── */
export function AppBackground({ children }: { children?: React.ReactNode }) {
  const { width, height } = useWindowDimensions();
  return (
    <View style={StyleSheet.absoluteFill}>
      <LinearGradient
        colors={['#FCFBF8', '#F5F9F8', '#EDF5F3']}
        start={{ x: 0.25, y: 0 }}
        end={{ x: 0.75, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <RadialGradient id="mint" cx="0%" cy="0%" r="60%">
            <Stop offset="0" stopColor="#2FB183" stopOpacity={0.15} />
            <Stop offset="1" stopColor="#2FB183" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="peach" cx="100%" cy="3%" r="55%">
            <Stop offset="0" stopColor="#F5C996" stopOpacity={0.16} />
            <Stop offset="1" stopColor="#F5C996" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="teal" cx="100%" cy="100%" r="65%">
            <Stop offset="0" stopColor="#079FA0" stopOpacity={0.17} />
            <Stop offset="1" stopColor="#079FA0" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill="url(#mint)" />
        <Rect x="0" y="0" width={width} height={height} fill="url(#peach)" />
        <Rect x="0" y="0" width={width} height={height} fill="url(#teal)" />
      </Svg>
      {/* ambient motif icons */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <Icon name="currency_rupee" size={150} color="rgba(7,159,160,0.055)" style={{ position: 'absolute', top: 120, left: -18, transform: [{ rotate: '-12deg' }] }} />
        <Icon name="savings" size={170} color="rgba(47,177,131,0.05)" style={{ position: 'absolute', top: 340, right: -24, transform: [{ rotate: '14deg' }] }} />
        <Icon name="account_balance" size={150} color="rgba(7,159,160,0.05)" style={{ position: 'absolute', bottom: 60, left: -26, transform: [{ rotate: '-8deg' }] }} />
      </View>
      {children}
    </View>
  );
}

/* Hero (deep-teal) background used on splash / onboarding screens. */
export function HeroBackground({ children }: { children?: React.ReactNode }) {
  return (
    <LinearGradient
      colors={heroGradient as unknown as string[]}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={StyleSheet.absoluteFill}
    >
      {children}
    </LinearGradient>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Screen wrapper — background variant, safe-area, optional scroll & bottom nav.
 * ───────────────────────────────────────────────────────────── */
export function Screen({
  variant = 'app',
  scroll = true,
  bottomNav = false,
  padded = true,
  contentStyle,
  header,
  collapsingTitle,
  headerRight,
  footer,
  footerReserve,
  statusBar,
  ground,
  children,
}: {
  variant?: 'app' | 'hero' | 'plain';
  /** A screen that draws its own dark ground (the card offer and referral screens) names its colour here, so the
   *  area behind the page, the status-bar mask and the pinned footer match it instead of the light paper. */
  ground?: string;
  scroll?: boolean;
  bottomNav?: boolean;
  padded?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  /** Override the status-bar text colour (e.g. 'light-content' on a screen whose
   *  top is a dark header band, where the variant default would be dark-on-dark). */
  statusBar?: 'light-content' | 'dark-content';
  /** Pinned top bar (e.g. an AppHeader/back button) that stays fixed while content scrolls. */
  header?: React.ReactNode;
  /** Right-side action rendered in the collapsingTitle header (e.g. a HeaderCta). */
  headerRight?: React.ReactNode;
  /**
   * iOS-style collapsing title: renders a pinned AppHeader (back button always
   * visible) whose title fades in only once the large in-content title has
   * scrolled away — so the fixed header never sits empty. Takes precedence over
   * `header` when set.
   */
  collapsingTitle?: string;
  /** Pinned bottom bar (e.g. a "Continue" CTA) that stays visible while content scrolls. */
  footer?: React.ReactNode;
  /**
   * How much space (pt) above the keyboard to keep clear of the focused field on
   * focus, over and above the keyboard itself. Defaults to the pinned footer's
   * own height (FOOTER_RESERVE). A screen whose consent / helper content sits
   * BELOW the focused field (e.g. the mobile login's "I agree" row) passes a
   * larger value so that content is scrolled above the keyboard too.
   */
  footerReserve?: number;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { state } = useStore();
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  const rootRef = useRef<View>(null);
  // Footer screens handle keyboard avoidance manually (both platforms) so the focused
  // field is lifted above the keyboard AND the pinned footer.
  const manualKb = scroll && !!footer;
  const kbReserve = footerReserve ?? FOOTER_RESERVE;
  const kbPad = useAndroidKeyboardOverlap(rootRef, scrollRef, scrollOffsetRef, manualKb, kbReserve);
  // Drives the pinned footer CTA (Send OTP / Verify / Continue …) up as the
  // keyboard opens and back down as it closes — animated in sync with the
  // keyboard's own duration/curve, so the button rides up and down with it.
  const kbLift = useKeyboardLift(insets.bottom, rootRef);
  const Bg =
    variant === 'hero' ? HeroBackground : variant === 'plain' ? React.Fragment : AppBackground;
  const barStyle = statusBar ?? (variant === 'hero' ? 'light-content' : 'dark-content');
  const pad = padded ? { paddingHorizontal: 18 } : null;
  // A pinned header (explicit `header` or a `collapsingTitle`) already consumes
  // the top safe-area inset, so the scroll content starts with just a small gap
  // (no double top padding).
  const hasPinnedHeader = header != null || collapsingTitle != null;
  const contentTopPad = hasPinnedHeader ? 8 : insets.top + 8;
  // Measured height of the pinned top bar (status-bar inset included), so the toast can sit
  // just under it and never cover the bar's own buttons (Back, Continue).
  const [headerH, setHeaderH] = useState(0);
  // Collapsing-title fade: 0 while at the top (large title visible), 1 once
  // scrolled past it, so the pinned header shows the title instead of empty space.
  const titleAnim = useRef(new Animated.Value(0)).current;
  const titleShown = useRef(false);
  const lastTickY = useRef(0);
  // Opaque status-bar mask: 0 at the top (content/hero shows under the bar as
  // designed), fading to 1 as the page scrolls up so text never collides with the
  // clock/battery. Only used on screens without a pinned header.
  const topScrim = useRef(new Animated.Value(0)).current;
  const onScrollY = (y: number) => {
    scrollOffsetRef.current = y;
    if (!hasPinnedHeader && insets.top > 0) {
      topScrim.setValue(Math.min(1, Math.max(0, y / insets.top)));
    }
    // Test mode: one soft swipe per ~260px the user scrolls (the agent plays its own whoosh).
    if (Math.abs(y - lastTickY.current) > 260) {
      lastTickY.current = y;
      if (!isAgentActive()) playManualSound('scroll');
    }
    if (collapsingTitle == null) return;
    const shouldShow = y > 52;
    if (shouldShow !== titleShown.current) {
      titleShown.current = shouldShow;
      Animated.timing(titleAnim, { toValue: shouldShow ? 1 : 0, duration: 160, useNativeDriver: true }).start();
    }
  };
  const headerEl = collapsingTitle != null ? (
    <AppHeader
      right={headerRight}
      title={
        <Animated.Text
          numberOfLines={1}
          style={[font(700), { fontSize: 16, color: variant === 'hero' ? '#fff' : colors.text, opacity: titleAnim }]}
        >
          {collapsingTitle}
        </Animated.Text>
      }
    />
  ) : header;
  // Ruby floats over the bottom-right of every non-tab screen (she is the last layer of the
  // app window, so nothing a screen draws can sit above her). A scrolling screen with no
  // pinned footer therefore ends RUBY_CLEARANCE lower, so its last row (a button, a slider)
  // can always be scrolled out from under her. Screens with a footer or the tab bar, and
  // non-scrolling screens (which lay out to the screen height), keep their spacing.
  const bottomPad = { paddingBottom: (bottomNav ? 92 : scroll && !footer ? RUBY_CLEARANCE : 24) + insets.bottom };

  // Auto-discover every interactive element this screen rendered, so the voice
  // agent can address controls the shared primitives never wrap (most screens
  // build their rows from raw <Pressable>). Runs whenever the tree changes.
  useEffect(() => {
    try {
      const graph = buildScreenGraph(children);
      // A freshly-mounted data screen's (profile, offers, loans) very first
      // render fires before its async load() resolves, so this walk finds
      // nothing yet — no real screen ever settles at zero. Publishing that
      // snapshot doesn't just cause a redundant resend once the real content
      // arrives a moment later — on this session's very first visit to such a
      // screen, fields sourced from data that load() hasn't populated yet
      // (e.g. profile's date of birth) are genuinely empty in it, and the
      // agent had no way to know that snapshot wasn't real: it read "date of
      // birth: ''" as the user's actual data and proactively suggested filling
      // it in. Never publish a 0-control snapshot; wait for the real one.
      if (graph.elements.length === 0) {
        if (graph.texts.length > 0) {
          // A view with text but no controls (handoff, finding, a lender page...):
          // the agent still needs to know what it says.
          if (publishScreenGraph(state.screen, [], graph.texts)) agent.updatePageContext();
        } else {
          // Nothing at all right now (a loader/error view replaced the form, or a
          // data screen hasn't loaded): drop what was published before so the agent
          // is not told about controls and data that are no longer on screen.
          clearScreenGraph(state.screen);
        }
        return;
      }
      // Only notify the agent when the control set actually changed — otherwise
      // every keystroke would push a client-tools-update over the socket.
      if (publishScreenGraph(state.screen, graph.elements, graph.texts)) {
        vlog(
          'discovered',
          graph.elements.length,
          'controls on',
          state.screen,
          '->',
          graph.elements.map(e => `${e.kind}:${e.label}`).slice(0, 14),
        );
        agent.updatePageContext();
      }
    } catch {
      // discovery is best-effort — never break rendering over it
    }
  }, [children, state.screen]);

  // Leaving a screen forgets its published graph, so a later visit never starts from
  // the previous visit's controls, field values or data (profile, loans, status...).
  useEffect(() => {
    const leaving = state.screen;
    return () => clearScreenGraph(leaving);
  }, [state.screen]);

  // A typed field's VALUE is deliberately excluded from the publish signature
  // above (see its comment) — otherwise every keystroke would push a
  // client-tools-update over the socket. That means the agent only ever
  // learned what someone typed by coincidence, next time it happened to act
  // or read the screen — it had no way to know "the user just finished
  // entering their PAN" the moment it actually happened. `keyboardDidHide`
  // is a global, once-per-blur RN event (dismiss, Return key, tapping away,
  // or focus moving to a non-text control) — never fires mid-keystroke, so
  // it's exactly the natural throttle a per-value signature would have to
  // build from scratch. autoByScreen/screenTexts are already current (every
  // render updates them regardless of whether a notification fired), so this
  // just needs to trigger the send — updatePageContext() reads them fresh.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () => agent.updatePageContext());
    return () => sub.remove();
  }, []);

  // Registers this screen's scroll container as a voice-agent target — the RN
  // equivalent of the web SDK never needing one (browsers already scroll by
  // dispatching wheel/key events at the DOM; RN has no such generic hook).
  useEffect(() => {
    if (!scroll) return undefined;
    return registerTarget(state.screen, 'scroll', {
      kind: 'scroll',
      label: 'page',
      scrollBy: (amount, direction = 'down') => {
        const node = scrollRef.current;
        if (!node) return;
        if (amount === 'top') {
          node.scrollTo({ y: 0, animated: true });
          return;
        }
        if (amount === 'bottom') {
          node.scrollToEnd({ animated: true });
          return;
        }
        node.scrollTo({ y: Math.max(0, scrollOffsetRef.current + scrollDelta(amount, direction)), animated: true });
      },
    });
  }, [scroll, state.screen]);

  // Lets the agent bring a control into view before it acts on it (feedback/agentFx.ts). The
  // bottom inset keeps it clear of the tab bar / mic button that float over the page.
  useEffect(() => {
    if (!scroll) return undefined;
    return registerScroller(state.screen, {
      scrollToY: y => scrollRef.current?.scrollTo({ y, animated: true }),
      getOffset: () => scrollOffsetRef.current,
      measureViewport: cb => {
        // ScrollView forwards the native measure methods, its type just doesn't declare them
        const node = scrollRef.current as unknown as View | null;
        if (!node) return;
        node.measureInWindow((_x, y, _w, h) => cb(y, h));
      },
      topInset: hasPinnedHeader ? 0 : insets.top,
      bottomInset: bottomNav ? 120 : 70,
    });
  }, [scroll, state.screen, hasPinnedHeader, insets.top, bottomNav]);

  const inner = scroll ? (
    <ScrollView
      ref={scrollRef}
      onScroll={e => onScrollY(e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={16}
      style={{ flex: 1 }}
      contentContainerStyle={[{ paddingTop: contentTopPad }, pad, bottomPad, contentStyle, kbPad > 0 && { paddingBottom: kbPad + (manualKb ? kbReserve : 0) + 24 }]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      // Keyboard handling for forms. Screens WITHOUT a pinned footer let iOS inset the
      // scroll content automatically. Footer screens handle it manually (the hook's
      // `enabled` path) so the focused field is lifted above BOTH the keyboard and the
      // footer — iOS's own contentInset gets overwritten by the auto keyboard inset,
      // so it can't reserve the footer height on its own.
      automaticallyAdjustKeyboardInsets={!manualKb}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      keyboardDismissMode="interactive"
    >
      {children}
    </ScrollView>
  ) : (
    // Non-scrolling screens (e.g. the lender WebView) shrink above the keyboard instead.
    <View style={[{ flex: 1, paddingTop: contentTopPad }, pad, bottomPad, contentStyle, kbPad > 0 && { paddingBottom: kbPad }]}>
      {children}
    </View>
  );

  return (
    // Buttons drawn anywhere inside this screen, however deeply, are reachable by the voice agent.
    <VoiceReachable.Provider value>
    <View ref={rootRef} collapsable={false} style={{ flex: 1, backgroundColor: ground ?? (variant === 'hero' ? colors.inkDeep : colors.paper) }}>
      <StatusBar barStyle={barStyle} translucent backgroundColor="transparent" />
      {/* @ts-ignore Fragment accepts no props */}
      <Bg>
        {/* Pinned top bar (e.g. the back button) — stays fixed while content
            scrolls beneath it. Consumes the top safe-area inset itself. */}
        {headerEl ? (
          <View
            onLayout={e => setHeaderH(e.nativeEvent.layout.height)}
            style={{ paddingTop: insets.top, paddingHorizontal: 20 }}
          >
            {headerEl}
          </View>
        ) : null}
        {inner}
        {/* Footer lives INSIDE the background wrapper (which is absoluteFill for
            the app/hero variants) so the flex:1 scroll area pushes it to the
            bottom. Placed as a sibling of Bg it floated to the top. */}
        {footer ? (
          <Animated.View
            style={{
              paddingHorizontal: 18,
              paddingTop: 10,
              paddingBottom: 10 + insets.bottom,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: ground ? 'rgba(255,255,255,0.12)' : 'rgba(10,63,65,0.12)',
              backgroundColor: ground ?? colors.paper,
              // Rides up with the keyboard (and back down on dismiss). kbLift is the
              // keyboard height minus the home-indicator inset, so the bar lands flush
              // on the keyboard's top edge rather than floating above it.
              transform: [{ translateY: Animated.multiply(kbLift, -1) }],
            }}
          >
            {footer}
          </Animated.View>
        ) : null}
      </Bg>
      {/* Status-bar mask: once the page scrolls up, an opaque band under the clock/
          battery stops text colliding with them. Transparent at the top so the hero
          still bleeds under the bar as designed. Only on headerless screens. */}
      {scroll && !hasPinnedHeader && insets.top > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: insets.top,
            backgroundColor: ground ?? (variant === 'hero' ? colors.inkDeep : colors.paper),
            opacity: topScrim,
          }}
        />
      ) : null}
      {/* The tab bar is rendered once at the app root (App.tsx) as a persistent,
          sliding element — no longer per-screen — so it can animate down/up
          across navigations while the FAB rolls between corner and notch. */}
      <Toast top={headerEl ? (headerH || insets.top + 58) + 4 : insets.top + 8} />
    </View>
    </VoiceReachable.Provider>
  );
}

/**
 * Android keyboard fix. `adjustResize` (AndroidManifest) used to shrink the
 * window when the keyboard opened, so the ScrollView could reach every field.
 * On Android 15+ with targetSdk 35+ the app is forced edge-to-edge and the
 * window is NOT resized any more — the keyboard just covers the bottom of the
 * form and it can't be scrolled any further.
 *
 * So measure what the keyboard actually covers: how far it reaches above the
 * bottom of this screen. Where the window still resizes (older Android) that
 * is 0 and nothing changes; where it doesn't, the scroll content gets that
 * much extra bottom padding (non-scrolling screens like the lender WebView
 * shrink by it instead), and the focused field is scrolled above the keyboard. Returns the padding to add (always 0 on iOS, which handles this
 * with automaticallyAdjustKeyboardInsets).
 */
function useAndroidKeyboardOverlap(
  rootRef: React.RefObject<View | null>,
  scrollRef: React.RefObject<ScrollView | null>,
  offsetRef: React.MutableRefObject<number>,
  // Footer screens reserve the footer's height above the keyboard so the focused
  // field is lifted clear of both.
  enabled = false,
  // How much to keep clear above the keyboard, over the keyboard itself. Defaults
  // to the footer height; a screen with content below the focused field can ask
  // for more so that content is lifted into view too.
  reserveWhenEnabled = FOOTER_RESERVE,
): number {
  const [overlap, setOverlap] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    // Android always runs here (window not resized on edge-to-edge builds); iOS runs
    // only for footer screens (which turn off automaticallyAdjustKeyboardInsets) so
    // we can lift the focused field above both the keyboard and the footer.
    if (!ios && Platform.OS !== 'android') return undefined;
    if (ios && !enabled) return undefined;
    const reserve = enabled ? reserveWhenEnabled : 0;
    const show = Keyboard.addListener('keyboardDidShow', e => {
      const kbTop = e.endCoordinates.screenY;
      rootRef.current?.measureInWindow((_x, y, _w, h) => {
        const covered = Math.max(0, Math.round(y + h - kbTop));
        setOverlap(covered);
        if (covered <= 0) return;
        // Keep the focused field visible above the keyboard (and the footer, on
        // footer screens that reserve space for it).
        const input = TextInput.State.currentlyFocusedInput?.();
        if (!input) return;
        (input as any).measureInWindow?.((_ix: number, iy: number, _iw: number, ih: number) => {
          const gap = iy + ih + 16 + reserve - kbTop;
          if (gap > 0) scrollRef.current?.scrollTo({ y: offsetRef.current + gap, animated: true });
        });
      });
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setOverlap(0));
    return () => { show.remove(); hide.remove(); };
  }, [rootRef, scrollRef, offsetRef, enabled, reserveWhenEnabled]);
  return overlap;
}

/**
 * An Animated.Value that tracks how far a pinned footer should lift so it sits
 * flush on top of the keyboard — the keyboard height minus the home-indicator
 * inset (which the keyboard already covers). It animates with the keyboard's own
 * duration (and iOS easing), so the footer rides UP as the keyboard opens and
 * back DOWN as it closes, in sync. iOS uses WillShow/WillHide (fire just before
 * the animation); Android uses DidShow/DidHide. We deliberately do NOT listen to
 * WillChangeFrame — it also fires on dismiss and mid-gesture, which was animating
 * the footer back down while the keyboard was still up.
 */
function useKeyboardLift(insetBottom: number, rootRef: React.RefObject<View | null>): Animated.Value {
  const lift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const showEvt = ios ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = ios ? 'keyboardWillHide' : 'keyboardDidHide';
    const animateTo = (to: number, duration?: number) =>
      Animated.timing(lift, {
        toValue: to,
        duration: duration && duration > 0 ? duration : 250,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }).start();
    const show = Keyboard.addListener(showEvt, (e) => {
      const h = e?.endCoordinates?.height ?? 0;
      if (h <= 0) return; // ignore a stray show with no frame
      const target = Math.max(0, h - insetBottom);
      if (ios) {
        animateTo(target, e?.duration);
        return;
      }
      // Android: where the window still resizes for the keyboard (adjustResize, pre-Android 15)
      // the footer already sits on the keyboard, so lifting by its full height again threw it up
      // over the form. Lift only by what the keyboard actually covers of this screen (0 if resized).
      const kbTop = e?.endCoordinates?.screenY ?? 0;
      const root = rootRef.current;
      if (!root || !kbTop) {
        animateTo(target, e?.duration);
        return;
      }
      root.measureInWindow((_x, y, _w, rh) => {
        const covered = Math.max(0, Math.round(y + rh - kbTop));
        animateTo(Math.min(target, covered), e?.duration);
      });
    });
    const hide = Keyboard.addListener(hideEvt, (e) => animateTo(0, e?.duration));
    return () => { show.remove(); hide.remove(); };
  }, [lift, insetBottom, rootRef]);
  return lift;
}

/* ─────────────────────────────────────────────────────────────
 * Brand mark — mint rounded square with check + "Swift Loan" wordmark.
 * ───────────────────────────────────────────────────────────── */
export function BrandMark({ size = 34, light = false }: { size?: number; light?: boolean }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.32,
        backgroundColor: light ? '#FFFFFF' : colors.mint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="check" size={size * 0.68} color={light ? colors.primary : '#08312A'} />
    </View>
  );
}

export function BrandRow({ light = false, size = 30 }: { light?: boolean; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <BrandMark size={size} light={light} />
      <Text style={[font(800), { fontSize: size * 0.62, color: light ? '#fff' : colors.ink, letterSpacing: -0.3 }]}>
        Swift<Text style={{ color: light ? '#fff' : colors.primary }}>Loan</Text>
      </Text>
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Funnel header — back arrow + centered "Swift Loan" wordmark.
 * ───────────────────────────────────────────────────────────── */
export function AppHeader({
  onBack,
  title,
  right,
  light = false,
}: {
  onBack?: () => void;
  title?: React.ReactNode;
  right?: React.ReactNode;
  light?: boolean;
}) {
  const { state, back } = useStore();
  const tint = light ? '#fff' : colors.text;
  // The back button lives inside AppHeader (not in <Screen>'s children), so the
  // screen-graph walk can't see it. Register it so the go_back voice tool resolves.
  useEffect(() => {
    return registerTarget(state.screen, 'header:back', {
      kind: 'button',
      label: 'Back',
      onTap: onBack || back,
    });
  }, [state.screen, onBack, back]);
  return (
    <View style={styles.header}>
      <Pressable
        onPress={onBack || back}
        hitSlop={10}
        style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.5 }]}
      >
        <Icon name="arrow_back" size={24} color={tint} />
      </Pressable>
      <View style={{ flex: 1, alignItems: 'center' }}>
        {title != null ? (
          typeof title === 'string' ? (
            <Text style={[font(700), { fontSize: 16, color: tint }]}>{title}</Text>
          ) : (
            title
          )
        ) : (
          <LogoLockup light={light} size={26} />
        )}
      </View>
      <View style={[{ alignItems: 'flex-end', justifyContent: 'center' }, right ? { minWidth: 40 } : { width: 40 }]}>{right}</View>
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Bottom tab nav — Home / Loans / Profile, floating glass pill.
 * ───────────────────────────────────────────────────────────── */
// Bottom tab bar: Home · Offers · Support (centre, raised Ruby avatar) · My Loans
// · Profile. "Offers" opens the loan calculator (fare); "My Loans" the loans list;
// "Support" opens the Ruby help sheet (store.supportOpen).
function NavTab({ tab, active, onPress }: { tab: (typeof NAV_TABS)[number]; active: boolean; onPress: () => void }) {
  const tint = active ? colors.primary : colors.muted;
  const t = useT();
  return (
    <Pressable
      accessibilityLabel={tab.label}
      onPress={() => {
        // Silent for the user's own taps (like everything else they do); the agent's tab switches
        // play this same cue. In manual test mode it sounds here too.
        playManualSound('nav');
        onPress();
      }}
      style={styles.navTab}
    >
      <Icon name={tab.icon} size={22} color={tint} />
      <Text style={[font(active ? 700 : 500), { fontSize: 10.5, color: tint, marginTop: 3 }]} numberOfLines={1}>{t[tab.textKey] || tab.label}</Text>
    </Pressable>
  );
}

/**
 * Height of the strip at the bottom of a non-tab screen that the floating Ruby occupies
 * (her bottom offset 24 + her touch zone, plus a little air). Content that must never be
 * covered — a web page, the last button of a scrolling screen — ends this far above the
 * bottom safe-area edge.
 */
export const RUBY_CLEARANCE = 112;

export function BottomNav() {
  const { state, go } = useStore();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  // Bar shape: a rounded white bar with a smooth concave notch scooped out of the
  // top-centre, which the raised Support "ball" nests into.
  const W = width - 24; // navWrap has 12px padding each side
  const H = 66;
  const cornerR = 26;
  const SHADOW_PAD = 30; // room for the blurred shadow to bleed on every side of the bar
  // Plain rounded bar — no concave notch. The Ruby FAB is now a free-standing
  // person (no round "ball"), so it floats above the bar instead of nesting into
  // a scooped circle; a notch here would leave an odd white cut-out around her.
  const barPath =
    `M0 ${cornerR}` +
    ` Q0 0 ${cornerR} 0` +
    ` L ${W - cornerR} 0` +
    ` Q ${W} 0 ${W} ${cornerR}` +
    ` L ${W} ${H - cornerR}` +
    ` Q ${W} ${H} ${W - cornerR} ${H}` +
    ` L ${cornerR} ${H}` +
    ` Q 0 ${H} 0 ${H - cornerR}` +
    ` Z`;

  useEffect(() => {
    // The bar is persistent but slides off-screen on non-tab screens. Registering its
    // tabs there offered the agent invisible controls (Home / My Offers / My Loans /
    // Profile on language, aboutyou, the funnel...), which it then tapped on its own
    // to jump out of the flow. Only expose them while the bar is really showing.
    if (!TAB_SCREENS.has(state.screen)) return undefined;
    const cleanups = NAV_TABS.filter(t => t.key !== 'support').map(tab =>
      registerTarget(state.screen, `nav:${tab.key}`, {
        kind: 'button',
        label: tab.label,
        // The tab bar floats over the page, so the agent must never scroll the page to "reach" it.
        fixed: true,
        onTap: () => go(tab.key as ScreenName),
      }),
    );
    return () => cleanups.forEach(fn => fn());
  }, [state.screen, go]);

  // Persistent bar: it's mounted for every screen and SLIDES DOWN off-screen on
  // full (non-tab) screens, then springs back up on tab screens — the FAB
  // (rendered above this) stays put and rolls to/from the notch independently.
  const isTab = TAB_SCREENS.has(state.screen);
  const hiddenY = H + (insets.bottom || 14) + 16;
  const slide = useRef(new Animated.Value(isTab ? 0 : hiddenY)).current;
  useEffect(() => {
    Animated.spring(slide, { toValue: isTab ? 0 : hiddenY, useNativeDriver: true, friction: 9, tension: 70 }).start();
  }, [isTab, hiddenY, slide]);

  return (
    <Animated.View
      style={[styles.navWrap, { paddingBottom: insets.bottom || 14, transform: [{ translateY: slide }] }]}
      pointerEvents="box-none"
    >
      <View style={{ width: W, height: H }}>
        {/* The Svg is inflated by SHADOW_PAD on every side (and offset back by the
            same) so the shadow can bleed up and sideways, not just down — giving the
            bar an even, rounded "floating" shadow instead of a bottom-only one. */}
        <Svg
          width={W + SHADOW_PAD * 2}
          height={H + SHADOW_PAD * 2}
          style={{ position: 'absolute', left: -SHADOW_PAD, top: -SHADOW_PAD }}
        >
          <Defs>
            {/* Real Gaussian blur so the shadow fades out softly instead of ending on a
                hard silhouette edge. Region is enlarged well past the bbox so the blur
                isn't clipped. FeGaussianBlur is natively supported (iOS + Android/Fabric). */}
            <Filter id="navShadowSoft" x="-60%" y="-60%" width="220%" height="220%">
              <FeGaussianBlur in="SourceGraphic" stdDeviation="9" />
            </Filter>
            <Filter id="navShadowTight" x="-40%" y="-40%" width="180%" height="180%">
              <FeGaussianBlur in="SourceGraphic" stdDeviation="5" />
            </Filter>
          </Defs>
          <G transform={`translate(${SHADOW_PAD} ${SHADOW_PAD})`}>
            {/* Soft brand-green (mint) shadow — two blurred copies: a wide even halo on
                every side, plus a slightly-lower, tighter one to ground the bar. Both are
                blurred, so there is no sharp edge anywhere. */}
            <Path d={barPath} fill={colors.mint} opacity={0.5} filter="url(#navShadowSoft)" transform="translate(0 2)" />
            <Path d={barPath} fill={colors.mint} opacity={0.45} filter="url(#navShadowTight)" transform="translate(0 6)" />
            {/* The bar itself — hairline stroke so it always separates from the screen. */}
            <Path d={barPath} fill="#FFFFFF" stroke={colors.line} strokeWidth={1} />
          </G>
        </Svg>
        <View style={styles.navRow}>
          {NAV_TABS.map(tab =>
            tab.key === 'support'
              ? <SupportTab key="support" />
              : <NavTab key={tab.key} tab={tab} active={state.screen === tab.key} onPress={() => { if (!state.welcomePending) go(tab.key as ScreenName); }} />,
          )}
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * Centre "Support" tab — a raised Ruby portrait "ball" nested in the notch.
 * Tapping starts the Ruby voice session directly (no sheet): while it's
 * connecting a spinner ring runs around the ball and the label reads
 * "Connecting…"; once connected the ring pulses and a green "online" dot shows.
 * Tapping again ends the session.
 */
function SupportTab() {
  const { state } = useStore();
  const t = useT();
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [starting, setStarting] = useState(false);
  const spin = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;

  useEffect(() => agent.on('statusChange', s => {
    setStatus(s);
    // Once the agent reports any live/terminal state, the local "starting" hop is over.
    if (s !== 'idle') setStarting(false);
  }), []);

  const connecting = starting || status === 'connecting';
  const live = status === 'listening' || status === 'speaking' || status === 'executingTool';
  const online = connecting || live;

  // Talking motion driven by Ruby's live playback loudness (0…1) — a gentle
  // scale + bob so the avatar visibly "speaks" in sync with her voice, on-device.
  const mouth = useRef(new Animated.Value(0)).current;
  useEffect(() => onAudioLevel(l => {
    Animated.timing(mouth, { toValue: l, duration: 70, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }), [mouth]);
  const talkScale = mouth.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const talkBob = mouth.interpolate({ inputRange: [0, 1], outputRange: [0, -2.5] });

  // Spinner ring while connecting.
  useEffect(() => {
    if (!connecting) { spin.setValue(0); return undefined; }
    const l = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 850, easing: Easing.linear, useNativeDriver: true }));
    l.start();
    return () => l.stop();
  }, [connecting, spin]);

  // Pulse glow once connected/live.
  useEffect(() => {
    if (!live) { glow.setValue(0); return undefined; }
    const l = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 1000, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    l.start();
    return () => l.stop();
  }, [live, glow]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const glowScale = glow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] });
  const glowOpacity = glow.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] });

  const onPress = () => {
    // Frozen while the Ruby welcome intro plays.
    if (state.welcomePending) return;
    // Small haptic so the tap registers immediately, before the (async) connect.
    Vibration.vibrate(20);
    if (live || connecting) {
      agent.stop().catch(() => {});
      setStarting(false);
    } else {
      setStarting(true);
      agent.start().catch(() => setStarting(false));
    }
  };

  return (
    <Pressable accessibilityLabel="Support" onPress={onPress} style={styles.navTab}>
      {/* The raised Ruby avatar is the persistent floating FAB (VoiceWidget),
          which rolls INTO this notch on tab screens — so the tab only reserves
          the notch tap-area + label here (no duplicate avatar). */}
      {FAB_OWNS_NOTCH ? (
        <View style={styles.supportWrap} />
      ) : (
      <View style={styles.supportWrap}>
        {live ? <Animated.View style={[styles.supportGlow, { transform: [{ scale: glowScale }], opacity: glowOpacity }]} pointerEvents="none" /> : null}
        {connecting ? <Animated.View style={[styles.supportSpinner, { transform: [{ rotate }] }]} pointerEvents="none" /> : null}
        {/* Shadow on the outer view, clipping on the inner one: iOS drops a shadow on a
            view that also clips (overflow hidden), so the two platforms looked different. */}
        <Animated.View style={[styles.supportAvatarShadow, { transform: [{ scale: talkScale }, { translateY: talkBob }] }]}>
          <View style={styles.supportAvatar}>
            <Image source={require('../../assets/brand/agent-ruby.png')} style={styles.rubyImg} resizeMode="cover" />
          </View>
        </Animated.View>
        {online ? <View style={[styles.supportDot, { backgroundColor: live ? colors.green : colors.amber }]} /> : null}
      </View>
      )}
      <Text style={[font(700), { fontSize: 10.5, color: colors.primary, marginTop: 3 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {connecting
          ? t.navConnecting
          : status === 'speaking'
            ? t.navSpeaking
            : status === 'executingTool'
              ? t.navWorking
              : live
                ? t.navListening /* connected, mic open — ready to talk */
                : t.navSupport}
      </Text>
    </Pressable>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Toast — notification card, driven by store.toast / toastKind.
 *
 * Slides in from the right at the TOP of the screen, just under the pinned top bar (or the
 * status bar on screens without one). It used to sit at the bottom, where the Ruby button and
 * her tip bubble covered it, so a warning such as "Please fill … to continue" could not be read.
 *
 * The card is always white; everything INSIDE it (icon, text, time bar) takes the colour of the
 * kind: error red, warning amber, success green, info deep teal. A thin bar along the bottom
 * runs down the time left, and the × closes it early. Only the card itself takes touches, so
 * nothing around it is blocked, and a long message wraps instead of being cut off.
 * ───────────────────────────────────────────────────────────── */
const TOAST_UNDER_JEST =
  typeof process !== 'undefined' && !!(process as { env?: Record<string, string | undefined> }).env?.JEST_WORKER_ID;

const TOAST_LOOK: Record<ToastKind, { icon: string; color: string }> = {
  error: { icon: 'error', color: colors.redDeep },
  warning: { icon: 'warning', color: colors.amberDeep },
  success: { icon: 'check_circle', color: colors.greenDeep },
  info: { icon: 'info', color: colors.ink },
};

/** How long the card takes to slide back out; it is removed from the screen right after. */
const TOAST_EXIT_MS = 200;

export function Toast({ top }: { top?: number }) {
  const { state, set } = useStore();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // What is on screen. Held HERE, not read straight from the store, so the card stays mounted
  // from the moment it appears until it has slid back out; store.toast only says when to come
  // and go. (The first version rendered from store.toast and a separate "leaving" copy: closing
  // it early unmounted and remounted the card in the middle of its animations, and it froze on
  // screen with the time bar stopped. Found by tapping the × on the simulator.)
  const [card, setCard] = useState<{ text: string; kind: ToastKind; id: number } | null>(
    state.toast ? { text: state.toast, kind: state.toastKind, id: state.toastAt } : null,
  );
  const slide = useRef(new Animated.Value(0)).current;
  const timeLeft = useRef(new Animated.Value(1)).current;
  const removeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardId = card?.id;

  // A toast was shown (or replaced by another): put it on screen.
  useEffect(() => {
    if (!state.toast) return;
    if (removeTimer.current) { clearTimeout(removeTimer.current); removeTimer.current = null; }
    setCard({ text: state.toast, kind: state.toastKind, id: state.toastAt });
  }, [state.toast, state.toastKind, state.toastAt]);

  // Once that card is mounted: slide it in and start its time bar. (`toastAt` is new on every
  // showToast, so the same message shown again restarts the bar.)
  useEffect(() => {
    if (cardId == null) return;
    // No animation under Jest: Animated's 0 ms rAF shim spins on a faked clock.
    if (TOAST_UNDER_JEST) { slide.setValue(1); return; }
    // JS-driven (useNativeDriver: false) so React's own record of where the card is stays true.
    Animated.timing(slide, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    // The bar empties over exactly the time the store keeps the toast up.
    timeLeft.setValue(1);
    Animated.timing(timeLeft, {
      toValue: 0, duration: toastDurationMs(state.toastKind), easing: Easing.linear, useNativeDriver: true,
    }).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, slide, timeLeft]);

  // The toast ended (its time ran out, or the × was tapped): slide out, then remove the card.
  // Removal is on a timer, never on the animation's own callback, so it cannot be left behind.
  useEffect(() => {
    if (state.toast || cardId == null) return;
    if (!TOAST_UNDER_JEST) {
      timeLeft.stopAnimation();
      Animated.timing(slide, { toValue: 0, duration: TOAST_EXIT_MS, easing: Easing.in(Easing.cubic), useNativeDriver: false }).start();
    }
    if (removeTimer.current) clearTimeout(removeTimer.current);
    removeTimer.current = setTimeout(() => { removeTimer.current = null; setCard(null); }, TOAST_EXIT_MS + 20);
  }, [state.toast, cardId, slide, timeLeft]);

  useEffect(() => () => { if (removeTimer.current) clearTimeout(removeTimer.current); }, []);

  const shown = card;
  if (!shown) return null;
  const look = TOAST_LOOK[shown.kind];
  const dismiss = () => set({ toast: '' });
  return (
    <View pointerEvents="box-none" style={[styles.toastWrap, { top: top ?? insets.top + 8 }]}>
      <Animated.View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.toast,
          { maxWidth: Math.min(300, width - 28) },
          { opacity: slide, transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }] },
        ]}
      >
        <View style={styles.toastRow}>
          <Icon name={look.icon} size={17} color={look.color} />
          <Text style={[font(600), styles.toastText, { color: look.color }]}>{shown.text}</Text>
          {/* A bare touch responder, not Pressable: the app's Pressable registers every labelled
              button with the voice agent, and a passing × is not something for her to press. */}
          <View
            onStartShouldSetResponder={() => true}
            onResponderRelease={dismiss}
            hitSlop={12}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            style={styles.toastClose}
          >
            <Icon name="close" size={16} color={colors.muted} />
          </View>
        </View>
        <View style={styles.toastTrack}>
          <Animated.View style={[styles.toastBar, { backgroundColor: look.color, transform: [{ scaleX: timeLeft }] }]} />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 6,
  },
  backBtn: { width: 40, height: 40, alignItems: 'flex-start', justifyContent: 'center' },
  navWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  // Soft shadow for the notched SVG bar (follows the shape's alpha on iOS).
  navShadow: {
    shadowColor: '#143C3A',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  navRow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', paddingBottom: 9 },
  navTab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  // Centre Support avatar — a large, borderless portrait raised into the notch.
  supportWrap: { width: 70, height: 70, marginTop: -42, alignItems: 'center', justifyContent: 'center' },
  supportGlow: { position: 'absolute', width: 70, height: 70, borderRadius: 35, backgroundColor: colors.mint },
  supportSpinner: {
    position: 'absolute',
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3,
    borderColor: 'transparent',
    borderTopColor: colors.primary,
    borderRightColor: colors.primary,
  },
  supportAvatarShadow: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: colors.chip,
    shadowColor: '#0A3F41',
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  supportAvatar: {
    width: 70,
    height: 70,
    borderRadius: 35,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: colors.chip,
  },
  rubyImg: { width: '100%', height: '100%' },
  supportDot: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.green,
    borderWidth: 2.5,
    borderColor: '#fff',
  },
  // Top of the screen, against the right edge. zIndex keeps it over a screen's own floating bits.
  toastWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'flex-end', paddingHorizontal: 14, zIndex: 50 },
  // Always white, with a hairline edge so it also reads on the white cards it may land on; the
  // colour of the kind goes on what is inside (TOAST_LOOK).
  toast: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(10,63,65,0.10)',
    overflow: 'hidden',
    shadowColor: colors.ink,
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 8,
  },
  toastRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingLeft: 11, paddingRight: 5 },
  toastText: { fontSize: 12.5, lineHeight: 17, flexShrink: 1 },
  toastClose: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  // Time-left bar, in the kind's colour, emptying towards the left.
  toastTrack: { height: 3, backgroundColor: 'rgba(10,63,65,0.07)' },
  toastBar: { height: 3, transformOrigin: 'left' },
});
