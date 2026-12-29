/**
 * Building blocks of the dark card-offer and referral screens: the screen shell with its pinned back row,
 * tiles, pills, buttons, numbered steps and the loading / error / empty states. Colours come from
 * theme/cardTheme.ts only.
 */
import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleProp, StyleSheet, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { Screen } from '../Frame';
import LinearGradient from 'react-native-linear-gradient';
import Icon from '../Icon';
import { LogoMark } from '../Logo';
import { ErrorState } from '../common/ErrorState';
import { Skeleton } from '../common/Loading';
import { font } from '../../theme/tokens';
import { card } from '../../theme/cardTheme';
import { useStore, useT } from '../../state/store';
import { registerTarget } from '../../voice/actionRegistry';
import { CtaPulse } from './fx';

/** The page's side padding; full-width bands inside a screen undo it with a negative margin. */
export const DARK_PAD = 20;

/** Back arrow + title (or the SwiftLoan lockup), pinned at the top of a dark screen. */
function DarkHeader({ title, onBack }: { title?: string; onBack?: () => void }) {
  const { state, back } = useStore();
  const t = useT();
  const goBack = onBack || back;
  // The arrow sits outside the screen's own children, so it is registered for the voice agent's go_back by hand.
  useEffect(() => registerTarget(state.screen, 'header:back', { kind: 'button', label: 'Back', onTap: goBack }), [state.screen, goBack]);
  return (
    <View style={styles.header}>
      <Pressable onPress={goBack} hitSlop={6} accessibilityRole="button" accessibilityLabel={t.cdBack} style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.5 }]}>
        <Icon name="arrow_back" size={24} color={card.white} />
      </Pressable>
      {title != null ? (
        <Text style={[font(700), styles.headerTitle]} numberOfLines={1}>{title}</Text>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <LogoMark size={32} style={{ borderRadius: 9, shadowOpacity: 0 }} />
          <Text style={[font(800), { fontSize: 19, letterSpacing: -0.5 }]}>
            <Text style={{ color: card.mintLogo }}>Swift</Text>
            <Text style={{ color: card.white }}>Loan</Text>
          </Text>
        </View>
      )}
    </View>
  );
}

/** The soft teal light at the top of every dark screen (the design's radial highlight). */
export function TopGlow({ height = 420 }: { height?: number }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height }}>
      <LinearGradient colors={[card.groundGlow, card.groundAlt, card.ground]} locations={[0, 0.6, 1]} style={StyleSheet.absoluteFill} />
    </View>
  );
}

/**
 * A dark screen. `title` = the words beside the back arrow (omit for the SwiftLoan lockup).
 * `bare` = the screen lays out its own full-width bands (the long card page); otherwise children get the
 * page padding and a 16 pt gap, as in the referral mock-ups.
 */
export function DarkScreen({ title, onBack, footer, bare = false, children }: {
  title?: string; onBack?: () => void; footer?: React.ReactNode; bare?: boolean; children: React.ReactNode;
}) {
  return (
    <Screen
      variant="plain" ground={card.ground} statusBar="light-content" padded={false} scroll
      header={<DarkHeader title={title} onBack={onBack} />}
      footer={footer}
      contentStyle={{ paddingTop: 0 }}
    >
      <TopGlow />
      {bare ? children : <View style={styles.page}>{children}</View>}
    </Screen>
  );
}

export function Tile({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.tile, style]}>{children}</View>;
}

export type PillTone = 'mint' | 'gold' | 'blue' | 'red' | 'grey';
const PILL: Record<PillTone, { bg: string; fg: string }> = {
  mint: { bg: card.mintPill, fg: card.mintSoft },
  gold: { bg: card.goldPill, fg: card.gold },
  blue: { bg: card.bluePill, fg: card.blueText },
  red: { bg: card.redPill, fg: card.redText },
  grey: { bg: card.greyPill, fg: card.dimStrong },
};
export function Pill({ label, tone, icon }: { label: string; tone: PillTone; icon?: string }) {
  const c = PILL[tone];
  return (
    <View style={[styles.pill, { backgroundColor: c.bg }]}>
      {icon ? <Icon name={icon} size={14} color={c.fg} /> : null}
      <Text style={[font(700), { fontSize: 12, color: c.fg, flexShrink: 1 }]}>{label}</Text>
    </View>
  );
}

/** The mint call-to-action. `pulse` adds the design's breathing ring; `busy` shows a spinner and ignores taps. */
export function MintButton({ label, onPress, icon, busy = false, disabled = false, pulse = false, height = 54, style }: {
  label: string; onPress: () => void; icon?: string; busy?: boolean; disabled?: boolean; pulse?: boolean; height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || busy;
  return (
    <View style={style}>
      {pulse && !off ? <CtaPulse radius={16} /> : null}
      <Pressable
        onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled: off, busy }}
        style={({ pressed }) => [styles.mintBtn, { minHeight: height }, disabled && !busy && { opacity: 0.45 }, pressed && { opacity: 0.85 }]}
      >
        {busy ? <ActivityIndicator color={card.mintInk} /> : icon ? <Icon name={icon} size={20} color={card.mintInk} /> : null}
        <Text style={[font(700), styles.mintLabel]}>{label}</Text>
      </Pressable>
    </View>
  );
}

/** An outlined button (mint line by default, gold for the code box). */
export function OutlineButton({ label, onPress, icon, tone = 'mint', style, disabled = false }: {
  label: string; onPress: () => void; icon?: string; tone?: 'mint' | 'gold'; style?: StyleProp<ViewStyle>; disabled?: boolean;
}) {
  const fg = tone === 'gold' ? card.gold : card.mintSoft;
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.outlineBtn, { borderColor: tone === 'gold' ? card.goldDash : card.mintLineSoft }, disabled && { opacity: 0.45 }, pressed && { opacity: 0.6 }, style]}
    >
      {icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[font(700), { fontSize: 13.5, color: fg, flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

/** A plain text button (44 pt tall): "Not now", "See my rewards", "See all". */
export function TextButton({ label, onPress, chevron = false, color = card.mintSoft, style, labelStyle }: {
  label: string; onPress: () => void; chevron?: boolean; color?: string; style?: StyleProp<ViewStyle>; labelStyle?: StyleProp<TextStyle>;
}) {
  return (
    <Pressable
      onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.textBtn, pressed && { opacity: 0.6 }, style]}
    >
      <Text style={[font(700), { fontSize: 14, color, flexShrink: 1, textAlign: 'center' }, labelStyle]}>{label}</Text>
      {chevron ? <Icon name="chevron_right" size={18} color={color} /> : null}
    </Pressable>
  );
}

/** A numbered step: gold circle, title, one line of help. */
export function Step({ n, title, body, size = 30 }: { n: number; title: string; body: string; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: card.gold, alignItems: 'center', justifyContent: 'center' }}>
        <Text allowFontScaling={false} style={[font(800), { fontSize: size * 0.46, color: card.goldInk }]}>{n}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[font(700), { fontSize: 15, color: card.white }]}>{title}</Text>
        <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft }]}>{body}</Text>
      </View>
    </View>
  );
}

/** The round initial beside a friend's name. */
export function Initial({ name, size = 38 }: { name: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(127,227,196,0.18)', alignItems: 'center', justifyContent: 'center' }}>
      <Text allowFontScaling={false} style={[font(800), { fontSize: size * 0.4, color: card.pale }]}>{(name || '?').trim().charAt(0).toUpperCase()}</Text>
    </View>
  );
}

/** Placeholder blocks while a referral screen loads. */
export function DarkSkeleton({ label }: { label: string }) {
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={{ gap: 4 }}>
      <Skeleton height={120} style={styles.skeleton} />
      <Skeleton height={72} style={styles.skeleton} />
      <Skeleton height={180} style={styles.skeleton} />
      <Skeleton height={140} style={styles.skeleton} />
    </View>
  );
}

/** The app's shared error state (with Try again) on a white card, so it reads on the dark ground. */
export function DarkError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.errorCard}>
      <ErrorState message={message} onRetry={onRetry} />
    </View>
  );
}

/** A short centred note with an icon, and an optional button. */
export function DarkNote({ icon, title, body, action }: { icon: string; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <Tile style={{ alignItems: 'center', gap: 10, paddingVertical: 28 }}>
      <View style={styles.noteIcon}><Icon name={icon} size={26} color={card.gold} /></View>
      <Text style={[font(700), { fontSize: 16, color: card.white, textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[font(400), { fontSize: 13.5, lineHeight: 20, color: card.soft, textAlign: 'center' }]}>{body}</Text> : null}
      {action ? <View style={{ alignSelf: 'stretch', marginTop: 6 }}>{action}</View> : null}
    </Tile>
  );
}

/**
 * A sentence with highlighted words: the parts between asterisks in a translated string
 * ("Upgrade your *travel*") are drawn with `hl`. The asterisks themselves are never shown.
 */
export function Hl({ text, style, hl }: { text: string; style?: StyleProp<TextStyle>; hl: StyleProp<TextStyle> }) {
  const parts = String(text ?? '').split('*');
  return (
    <Text style={style}>
      {parts.map((part, i) => (i % 2 === 1 ? <Text key={i} style={hl}>{part}</Text> : part))}
    </Text>
  );
}

/** A text box for the dark screens (referral code, UPI ID). `error` turns the line red and shows the sentence under it. */
export function DarkInput({ label, error, style, ...input }: TextInputProps & { label?: string; error?: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={[font(600), { fontSize: 13, color: card.pale }]}>{label}</Text> : null}
      <TextInput
        accessibilityLabel={label || input.placeholder}
        placeholderTextColor={card.dim}
        selectionColor={card.mintSoft}
        autoCorrect={false}
        {...input}
        style={[font(500), styles.input, error ? { borderColor: card.redText } : null, style]}
      />
      {error ? <Text style={[font(600), { fontSize: 12.5, lineHeight: 18, color: card.redText }]}>{error}</Text> : null}
    </View>
  );
}

/** Small print at the foot of a screen. */
export function FinePrint({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[font(400), { fontSize: 12, lineHeight: 18, color: card.faint }, style]}>{children}</Text>;
}

const styles = StyleSheet.create({
  header: { height: 48, flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: -10 },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, fontSize: 17, color: card.white },
  page: { paddingHorizontal: DARK_PAD, paddingTop: 12, gap: 16 },
  tile: { borderRadius: 20, backgroundColor: card.tile, borderWidth: 1, borderColor: card.tileLine, padding: 18 },
  // 14, not 999: a one-line pill looks the same, and a sentence that wraps to two lines keeps sane corners.
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, flexShrink: 1 },
  mintBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 16, backgroundColor: card.mint, paddingHorizontal: 16, paddingVertical: 10,
  },
  mintLabel: { fontSize: 16, color: card.mintInk, textAlign: 'center', flexShrink: 1 },
  outlineBtn: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8,
  },
  textBtn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 8 },
  input: {
    minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: card.inputLine, backgroundColor: card.tile,
    color: card.white, fontSize: 16, paddingHorizontal: 14, paddingVertical: 10,
  },
  skeleton: { backgroundColor: card.tile, borderRadius: 20 },
  errorCard: { backgroundColor: '#FFFFFF', borderRadius: 20 },
  noteIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: card.goldSoft, alignItems: 'center', justifyContent: 'center' },
});
