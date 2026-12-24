import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import Icon from './Icon';
import { PrimaryButton } from './Controls';
import { colors, font } from '../theme/tokens';
import { useT } from '../state/store';

/**
 * Shown over the lender's page when it has been waiting for the lender's answer for a long time after a
 * step (KYC, e-mandate…) closed. The page underneath keeps waiting; this only gives the customer a way out.
 */
export default function LenderStillChecking({ lender, onKeepWaiting, onLeave }: { lender: string; onKeepWaiting: () => void; onLeave: () => void }) {
  const t = useT();
  return (
    <View style={styles.cover} accessibilityRole="alert">
      <View style={styles.card}>
        <View style={styles.icon}>
          <Icon name="hourglass_top" size={28} color={colors.primary} />
        </View>
        <Text style={[font(800), styles.title]}>{t.swTitle}</Text>
        <Text style={[font(500), styles.body]}>{t.swBody.replace('{lender}', lender)}</Text>
        <View style={styles.btn}>
          <PrimaryButton label={t.swKeep} icon={null} onPress={onKeepWaiting} />
        </View>
        <Pressable onPress={onLeave} hitSlop={8} accessibilityRole="button" style={styles.leave}>
          <Text style={[font(700), styles.leaveText]}>{t.swLoans}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.appBg, padding: 24 },
  card: { width: '100%', maxWidth: 340, alignItems: 'center', gap: 12, padding: 24, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  icon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.chip },
  title: { fontSize: 17, color: colors.text, textAlign: 'center' },
  body: { fontSize: 13, lineHeight: 19, color: colors.textMid, textAlign: 'center' },
  btn: { alignSelf: 'stretch', marginTop: 4 },
  leave: { padding: 6 },
  leaveText: { fontSize: 13.5, color: colors.primary },
});
