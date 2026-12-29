/**
 * The novio DCB Bank RuPay Select credit card, drawn from the design's own artwork (front and back) and
 * turning slowly in 3D. The shapes are SVG; the words on the card are ordinary text laid over it, scaled
 * with the card, so they use the app's own font on both platforms.
 *
 * `transform` is always present on every animated view (a neutral angle when the card is at rest):
 * adding or removing it closes the Android debug app on React Native 0.86.
 */
import React from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Circle, Defs, G, LinearGradient as SvgGradient, Path, Rect, Stop } from 'react-native-svg';
import { font } from '../../theme/tokens';
import { card } from '../../theme/cardTheme';
import { useLoop } from './fx';

const ART_W = 545;
const ART_H = 875;
const PERSPECTIVE = 1100;
// The design's own curve: lingers on the front, sweeps through the back.
const SPIN_EASING = Easing.bezier(0.6, 0.05, 0.4, 0.95);

export const novioCardHeight = (width: number): number => Math.round((width * ART_H) / ART_W);

function Front() {
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${ART_W} ${ART_H}`}>
      <Defs>
        <SvgGradient id="cardbg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={card.cardBgFrom} />
          <Stop offset="1" stopColor={card.cardBgTo} />
        </SvgGradient>
        <SvgGradient id="flame" gradientUnits="userSpaceOnUse" x1="40" y1="868" x2="400" y2="300">
          <Stop offset="0" stopColor={card.flame[0]} />
          <Stop offset="0.3" stopColor={card.flame[1]} />
          <Stop offset="0.58" stopColor={card.flame[2]} />
          <Stop offset="0.8" stopColor={card.flame[3]} />
          <Stop offset="1" stopColor={card.flame[4]} />
        </SvgGradient>
        <SvgGradient id="chip" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={card.chipFrom} />
          <Stop offset="1" stopColor={card.chipTo} />
        </SvgGradient>
        <SvgGradient id="logoflame" gradientUnits="userSpaceOnUse" x1="186" y1="100" x2="238" y2="4">
          <Stop offset="0" stopColor={card.logoFlame[0]} />
          <Stop offset="0.3" stopColor={card.logoFlame[1]} />
          <Stop offset="0.6" stopColor={card.logoFlame[2]} />
          <Stop offset="1" stopColor={card.logoFlame[3]} />
        </SvgGradient>
      </Defs>
      <Rect x="0" y="0" width={ART_W} height={ART_H} rx="26" fill="url(#cardbg)" />
      <Path d="M0 740 C 45 620, 148 512, 240 438 C 180 560, 122 720, 104 875 L 26 875 Q 0 875 0 849 Z" fill="url(#flame)" />
      <Path d="M240 438 C 262 372, 330 286, 396 296 C 440 304, 436 356, 392 380 C 345 404, 292 412, 240 438 Z" fill="url(#flame)" />
      {/* novio wordmark */}
      <G transform="translate(44,46) scale(0.44)">
        <Path d="M10 100 V55 a25 25 0 0 1 50 0 V100" fill="none" stroke="#FFFFFF" strokeWidth={20} />
        <Circle cx="115" cy="65" r="25" fill="none" stroke="#FFFFFF" strokeWidth={20} />
        <Path d="M150 30 L172 30 L197 100 L179 100 Z" fill="#FFFFFF" />
        <Path d="M181 90 Q182 102 194 100 C 205 80, 213 55, 217 32 C 204 44, 186 68, 181 90 Z" fill="url(#logoflame)" />
        <Path d="M217 32 C 218 20, 226 6, 236 3 C 243 2, 243 10, 239 16 C 233 24, 225 28, 217 32 Z" fill="url(#logoflame)" />
        <Rect x="229" y="34" width="20" height="66" fill="#FFFFFF" />
        <Circle cx="292" cy="65" r="25" fill="none" stroke="#FFFFFF" strokeWidth={20} />
      </G>
      {/* DCB BANK box (its words are laid over it below) */}
      <Rect x="318" y="50" width="190" height="46" fill="none" stroke="#FFFFFF" strokeWidth={2.5} />
      {/* chip */}
      <Rect x="265" y="124" width="78" height="104" rx="12" fill="url(#chip)" />
      <Path
        d="M265 160 H290 M265 192 H290 M343 160 H318 M343 192 H318 M290 124 V150 Q290 160 300 160 H308 Q318 160 318 150 V124 M290 228 V202 Q290 192 300 192 H308 Q318 192 318 202 V228"
        fill="none" stroke={card.chipLine} strokeWidth={2}
      />
      <Path d="M386 158 L412 176 L386 194 Z" fill={card.rupayOrange} />
      <Path d="M404 162 L426 176 L404 190 L412 176 Z" fill={card.rupayGreen} />
      {/* contactless waves */}
      <Path
        d="M452 156 q10 20 0 40 M468 148 q16 28 0 56 M484 140 q22 36 0 72 M500 132 q28 44 0 88"
        fill="none" stroke="#FFFFFF" strokeWidth={6} strokeLinecap="round"
      />
      {/* RuPay arrows */}
      <Path d="M474 744 L490 768 L474 792 Z" fill={card.rupayOrange} />
      <Path d="M486 744 L502 768 L486 792 L494 768 Z" fill={card.rupayGreen} />
    </Svg>
  );
}

function Back() {
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${ART_W} ${ART_H}`}>
      <Rect x="0" y="0" width={ART_W} height={ART_H} rx="26" fill={card.cardBack} />
      <Rect x="0" y="90" width={ART_W} height="110" fill={card.cardStripe} />
      <Rect x="46" y="250" width="330" height="60" rx="6" fill={card.cardPanel} />
    </Svg>
  );
}

export function NovioCard({ width, spinning = true }: { width: number; spinning?: boolean }) {
  const height = novioCardHeight(width);
  const k = width / ART_W; // artwork units → points
  const radius = 26 * k;
  const turn = useLoop(7000, { easing: SPIN_EASING, run: spinning });
  const shine = useLoop(3500, { run: spinning });
  const frontTurn = turn.interpolate({ inputRange: [0, 1], outputRange: ['-24deg', '336deg'] });
  const backTurn = turn.interpolate({ inputRange: [0, 1], outputRange: ['156deg', '516deg'] });
  const shineW = width * 0.38;
  const face = [styles.face, { width, height, borderRadius: radius }];
  const label = { allowFontScaling: false, numberOfLines: 1 } as const;

  return (
    <View
      accessible accessibilityRole="image" accessibilityLabel="novio DCB Bank RuPay Select credit card"
      style={{ width, height, transform: [{ perspective: PERSPECTIVE }, { rotateX: '8deg' }, { rotateZ: '-3deg' }] }}
    >
      <Animated.View style={[face, styles.glow, { transform: [{ perspective: PERSPECTIVE }, { rotateY: frontTurn }] }]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
          <Front />
          <Text {...label} style={[font(700), styles.onCard, { left: 318 * k, top: 50 * k, width: 190 * k, height: 46 * k, lineHeight: 46 * k, fontSize: 27 * k, textAlign: 'center', letterSpacing: 0.5 * k }]}>DCB BANK</Text>
          <Text {...label} style={[font(800), styles.onCard, { right: (ART_W - 468) * k, top: 730 * k, lineHeight: 70 * k, fontSize: 56 * k, fontStyle: 'italic' }]}>RuPay</Text>
          <Text {...label} style={[font(800), styles.onCard, { right: (ART_W - 502) * k, top: 818 * k, lineHeight: 34 * k, fontSize: 27 * k, letterSpacing: 1 * k }]}>SELECT</Text>
          {/* the light that crosses the card */}
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute', top: 0, bottom: 0, left: 0, width: shineW,
              transform: [{ translateX: shine.interpolate({ inputRange: [0, 1], outputRange: [-1.4 * shineW, 2.6 * shineW] }) }],
            }}
          >
            <LinearGradient
              colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.28)', 'rgba(255,255,255,0)']}
              start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        </View>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, { borderRadius: radius }]} />
      </Animated.View>

      <Animated.View style={[face, { transform: [{ perspective: PERSPECTIVE }, { rotateY: backTurn }] }]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
          <Back />
          <Text allowFontScaling={false} style={[font(700), styles.onCard, { left: 46 * k, top: 722 * k, fontSize: 36 * k, lineHeight: 48 * k, color: card.cardBackText }]}>
            {'90% of your FD\nas credit limit'}
          </Text>
        </View>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, { borderRadius: radius }]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  face: { position: 'absolute', top: 0, left: 0, backfaceVisibility: 'hidden' },
  // The teal glow under the card (iOS draws it; Android keeps the breathing glow behind the card instead:
  // an elevation shadow on a view that turns in 3D flickers there).
  glow: { shadowColor: '#079FA0', shadowOpacity: 0.45, shadowRadius: 24, shadowOffset: { width: 0, height: 14 } },
  edge: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
  onCard: { position: 'absolute', color: '#FFFFFF', includeFontPadding: false, textAlignVertical: 'center' },
});
