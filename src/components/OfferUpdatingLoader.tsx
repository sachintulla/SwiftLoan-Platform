import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing } from 'react-native';
import Icon from './Icon';
import { LogoMark } from './Logo';
import { colors, font } from '../theme/tokens';

// Animated loops spin forever on Jest's faked clock (see CLAUDE.md), so they are off under tests.
const UNDER_JEST = typeof process !== 'undefined' && !!(process as { env?: Record<string, string | undefined> }).env?.JEST_WORKER_ID;

/** The lender usually answers in 10-30 s; the bar fills over this long and then waits near the end. */
const EXPECTED_MS = 25_000;

/** Which step is "in progress" after this long (pure): 0 sending, 1 lender preparing, 2 finalising. */
export function updatingStep(elapsedMs: number): 0 | 1 | 2 {
  if (elapsedMs < 4_000) return 0;
  if (elapsedMs < 14_000) return 1;
  return 2;
}

/** Bar fill for the wait (pure): grows with time, never completes on its own. */
export function updatingProgress(elapsedMs: number): number {
  if (!(elapsedMs > 0)) return 0.06;
  return Math.min(0.94, 0.06 + (elapsedMs / EXPECTED_MS) * 0.88);
}

/**
 * The wait after "See my offer": the SwiftLoan logo inside a spinning ring, what is happening right
 * now as three steps, and a progress bar, so the customer sees the offer is being worked on.
 */
export default function OfferUpdatingLoader({ title, steps, note }: { title: string; steps: [string, string, string]; note: string }) {
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 400);
    if (UNDER_JEST) return () => clearInterval(id);
    const a = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: true }));
    const b = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    a.start();
    b.start();
    return () => { clearInterval(id); a.stop(); b.stop(); };
  }, [spin, pulse]);

  const elapsed = now - startedAt;
  const active = updatingStep(elapsed);
  const pct = Math.round(updatingProgress(elapsed) * 100);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.06] });

  return (
    <View style={styles.wrap} accessibilityRole="progressbar" accessibilityLabel={`${title}. ${steps[active]}`}>
      <View style={styles.ringBox}>
        <View style={styles.ringTrack} />
        <Animated.View style={[styles.ringArc, { transform: [{ rotate }] }]} />
        <Animated.View style={{ transform: [{ scale }] }}>
          <LogoMark size={52} style={styles.logo} />
        </Animated.View>
      </View>
      <Text style={[font(800), styles.title]}>{title}</Text>
      <View style={styles.steps}>
        {steps.map((s, i) => {
          const done = i < active;
          const current = i === active;
          return (
            <View key={s} style={styles.step}>
              <View style={[styles.dot, done && styles.dotDone, current && styles.dotCurrent]}>
                {done ? <Icon name="check" size={12} color="#fff" /> : null}
              </View>
              <Text style={[font(current ? 700 : 500), styles.stepText, (done || current) && styles.stepTextOn]}>{s}</Text>
            </View>
          );
        })}
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${pct}%` }]} />
      </View>
      <Text style={[font(500), styles.note]}>{note}</Text>
    </View>
  );
}

const RING = 96;
const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 12, paddingVertical: 10 },
  ringBox: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  ringTrack: { position: 'absolute', width: RING, height: RING, borderRadius: RING / 2, borderWidth: 4, borderColor: colors.chip },
  ringArc: { position: 'absolute', width: RING, height: RING, borderRadius: RING / 2, borderWidth: 4, borderColor: 'transparent', borderTopColor: colors.primary, borderRightColor: colors.mint },
  logo: { borderRadius: 14 },
  title: { fontSize: 17, color: colors.text, textAlign: 'center' },
  steps: { alignSelf: 'stretch', gap: 9, marginTop: 2 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  dotDone: { backgroundColor: colors.mint, borderColor: colors.mint },
  dotCurrent: { borderColor: colors.primary },
  stepText: { flex: 1, fontSize: 13.5, color: colors.muted },
  stepTextOn: { color: colors.text },
  track: { alignSelf: 'stretch', height: 6, borderRadius: 3, backgroundColor: colors.surfaceSoft, overflow: 'hidden', marginTop: 2 },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  note: { fontSize: 12, color: colors.textSoft, textAlign: 'center' },
});
