import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import Icon from './Icon';
import { colors, font } from '../theme/tokens';
import { useT } from '../state/store';

/** What the server reports about the running Revasure search (GET /applications/:id → revasureOffers). */
export interface RevasureSearchInfo {
  startedAt?: string;
  lendersAsked?: number;
  offerCount?: number;
}

/** About how long the search runs on the server (it keeps the partner page open ~75 s). */
const EXPECTED_MS = 75_000;

/** Progress shown on the bar: grows with time, never reaches the end while still searching (pure). */
export function searchProgress(elapsedMs: number): number {
  if (!(elapsedMs > 0)) return 0.05;
  return Math.min(0.95, 0.05 + (elapsedMs / EXPECTED_MS) * 0.9);
}

/**
 * "Finding more offers for you" while Revasure's lenders are still being asked, so the customer can see
 * the search is still running: spinner, live counts, a progress bar and a placeholder card where the new
 * offers will appear (they are listed first).
 */
export default function RevasureSearchCard({ info }: { info?: RevasureSearchInfo | null }) {
  const t = useT();
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const started = info?.startedAt ? Date.parse(info.startedAt) : NaN;
  const elapsed = now - (Number.isFinite(started) ? Math.min(started, mountedAt) : mountedAt);
  const pct = searchProgress(elapsed);
  const pulse = Math.floor(now / 500) % 2 === 0;
  const asked = info?.lendersAsked ?? 0;
  const found = info?.offerCount ?? 0;

  const line = found > 0
    ? t.rsFound.replace('{k}', String(found))
    : asked > 0 ? t.rsChecked.replace('{n}', String(asked)) : t.rsAsking;

  return (
    <View style={styles.card} accessibilityRole="progressbar" accessibilityLabel={`${t.rsTitle}. ${line}`}>
      <View style={styles.head}>
        <View style={styles.iconWrap}>
          <ActivityIndicator color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[font(800), styles.title]}>{t.rsTitle}</Text>
          <Text style={[font(600), styles.line]}>{line}</Text>
        </View>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(pct * 100)}%` }]} />
      </View>
      <Text style={[font(500), styles.note]}>{t.rsTakes}</Text>
      {/* Where the new offers will appear. */}
      <View style={[styles.skeleton, { opacity: pulse ? 1 : 0.55 }]}>
        <View style={styles.skelLogo}><Icon name="account_balance" size={18} color={colors.muted} /></View>
        <View style={{ flex: 1, gap: 7 }}>
          <View style={[styles.bar, { width: '55%' }]} />
          <View style={[styles.bar, { width: '80%' }]} />
          <View style={[styles.bar, { width: '35%' }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1.5, borderColor: colors.primary, borderStyle: 'dashed', backgroundColor: colors.chip, padding: 14, marginBottom: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconWrap: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, color: colors.text },
  line: { fontSize: 12.5, color: colors.primary, marginTop: 2 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.surface, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  note: { fontSize: 12, color: colors.textSoft, lineHeight: 17 },
  skeleton: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, backgroundColor: colors.surface },
  skelLogo: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.surfaceSoft, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 9, borderRadius: 5, backgroundColor: colors.surfaceSoft },
});
