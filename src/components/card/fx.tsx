/**
 * Motion pieces shared by the card offer and referral screens: the glow that breathes behind the card,
 * the floating sparkles, the light that sweeps over a tile, the gold coin and a gentle bob.
 *
 * Every loop runs on the native driver, stops when its owner leaves the screen, and is skipped under Jest
 * and when the phone asks for reduced motion (the piece is then drawn at rest).
 */
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { font } from '../../theme/tokens';
import { card, CARD_UNDER_JEST } from '../../theme/cardTheme';

let reduceMotion = false;
if (!CARD_UNDER_JEST) {
  try {
    AccessibilityInfo.isReduceMotionEnabled?.().then(v => { reduceMotion = !!v; }).catch(() => {});
    AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => { reduceMotion = !!v; });
  } catch {
    // no accessibility module: animate as usual
  }
}
/** False under Jest and when the phone asks for less motion. */
export const motionAllowed = (): boolean => !CARD_UNDER_JEST && !reduceMotion;

interface LoopOptions {
  /** Wait this long before the first run (the design's negative animation delays, as a start offset). */
  delay?: number;
  easing?: (n: number) => number;
  /** Go 0 → 1 → 0 inside `duration` instead of 0 → 1 and jump back. */
  yoyo?: boolean;
  /** Set false to hold the piece at rest. */
  run?: boolean;
}

/** A value that runs 0 → 1 over `duration` ms, for ever, on the native driver. Stays 0 when motion is off. */
export function useLoop(duration: number, { delay = 0, easing, yoyo = false, run = true }: LoopOptions = {}): Animated.Value {
  const value = useRef(new Animated.Value(0)).current;
  // The easing function is the same every render in practice; a ref keeps the effect from restarting on a new closure.
  const easingRef = useRef(easing);
  easingRef.current = easing;
  useEffect(() => {
    if (!run || !motionAllowed()) return undefined;
    const ease = easingRef.current ?? Easing.inOut(Easing.ease);
    const step = (toValue: number, ms: number) => Animated.timing(value, { toValue, duration: ms, easing: ease, useNativeDriver: true });
    const loop = Animated.loop(yoyo ? Animated.sequence([step(1, duration / 2), step(0, duration / 2)]) : step(1, duration));
    value.setValue(0);
    const timer = setTimeout(() => loop.start(), delay);
    return () => {
      clearTimeout(timer);
      loop.stop();
      value.setValue(0);
    };
  }, [value, duration, delay, yoyo, run]);
  return value;
}

/** The soft round glow that breathes behind the card (mint) or the coin (gold). */
export function GlowPulse({ size, tone = 'mint', style }: { size: number; tone?: 'mint' | 'gold'; style?: StyleProp<ViewStyle> }) {
  const v = useLoop(3200, { yoyo: true });
  const stops = tone === 'gold'
    ? [['0', card.gold, 0.45], ['0.45', card.gold, 0.12], ['0.7', card.gold, 0]] as const
    : [['0', card.mint, 0.55], ['0.4', '#079FA0', 0.28], ['0.7', '#079FA0', 0]] as const;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', width: size, height: size },
        style,
        {
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
          transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.06] }) }],
        },
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id="glow" cx="50" cy="50" r="50" gradientUnits="userSpaceOnUse">
            {stops.map(([offset, color, opacity]) => <Stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />)}
          </RadialGradient>
        </Defs>
        <Circle cx="50" cy="50" r="50" fill="url(#glow)" />
      </Svg>
    </Animated.View>
  );
}

/** A small glowing dot that floats up and down. Position it with `style` (absolute). */
export function Sparkle({ size, color, style, duration = 4000, delay = 0 }: {
  size: number; color: string; style?: StyleProp<ViewStyle>; duration?: number; delay?: number;
}) {
  const v = useLoop(duration, { yoyo: true, delay });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color,
          shadowColor: color, shadowOpacity: 0.9, shadowRadius: size, shadowOffset: { width: 0, height: 0 },
        },
        style,
        { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -12] }) }] },
      ]}
    />
  );
}

/** Children rise and settle a few points, slowly. */
export function Bob({ children, duration = 4500, delay = 0, distance = 5, style }: {
  children: React.ReactNode; duration?: number; delay?: number; distance?: number; style?: StyleProp<ViewStyle>;
}) {
  const v = useLoop(duration, { yoyo: true, delay });
  return (
    <Animated.View style={[style, { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -distance] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/**
 * A band of light that crosses its parent now and then. The parent must clip (`overflow: 'hidden'`).
 * `band` is the band's share of the parent's width; `strength` the white's opacity at its centre.
 */
export function Sheen({ band = 0.3, strength = 0.14, duration = 4000 }: { band?: number; strength?: number; duration?: number }) {
  const [width, setWidth] = useState(0);
  const v = useLoop(duration, { run: width > 0 });
  const w = width * band;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View
        style={{
          position: 'absolute', top: -20, bottom: -20, left: 0, width: w || 1, opacity: width > 0 && motionAllowed() ? 1 : 0,
          // Waits off-screen for the first third of each turn, then crosses (the design's 0–35% hold).
          transform: [
            { translateX: v.interpolate({ inputRange: [0, 0.35, 1], outputRange: [-1.6 * w, -1.6 * w, width + 0.6 * w] }) },
            { rotate: '14deg' },
          ],
        }}
      >
        <LinearGradient
          colors={['rgba(255,255,255,0)', `rgba(255,255,255,${strength})`, 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

/** A ring that swells out from behind a button and fades: the design's pulsing call to action. */
export function CtaPulse({ radius }: { radius: number }) {
  const v = useLoop(2600, { easing: Easing.out(Easing.ease) });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: radius, backgroundColor: card.mint,
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
          transform: [
            { scaleX: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }) },
            { scaleY: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.4] }) },
          ],
        },
      ]}
    />
  );
}

/** The gold SwiftLoan coin. `spinning` turns it like a coin on a table; otherwise it can float (`floating`). */
export function GoldCoin({ size, spinning = false, floating = false, delay = 0, style }: {
  size: number; spinning?: boolean; floating?: boolean; delay?: number; style?: StyleProp<ViewStyle>;
}) {
  const spin = useLoop(3400, { easing: Easing.linear, run: spinning });
  const float = useLoop(floating && delay ? 5200 : 4000, { yoyo: true, delay, run: floating });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
          shadowColor: card.gold, shadowOpacity: 0.7, shadowRadius: size / 3, shadowOffset: { width: 0, height: 0 },
        },
        style,
        {
          transform: [
            { perspective: 800 },
            { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -12] }) },
            { rotateY: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
          ],
        },
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100" style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="coin" cx="35" cy="30" r="75" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={card.coinLight} />
            <Stop offset="0.55" stopColor={card.gold} />
            <Stop offset="1" stopColor={card.coinDark} />
          </RadialGradient>
        </Defs>
        <Circle cx="50" cy="50" r="50" fill="url(#coin)" />
        <Circle cx="50" cy="50" r="46.5" fill="none" stroke="#FFFFFF" strokeOpacity={0.35} strokeWidth={6} />
      </Svg>
      <Text allowFontScaling={false} style={[font(800), { fontSize: size * 0.5, lineHeight: size * 0.62, color: card.coinInk }]}>S</Text>
    </Animated.View>
  );
}
