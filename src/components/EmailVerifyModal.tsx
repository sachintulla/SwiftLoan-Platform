import React from 'react';
import { Modal, View, Text, Pressable, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import Icon from './Icon';
import { Field } from './Controls';
import { colors, font } from '../theme/tokens';
import { cleanCodeInput, resendSecondsLeft } from '../utils/emailVerify';

/**
 * The code step of the optional "verify my email" flow in Profile: the 6-digit code that was
 * emailed, Confirm, "Send a new code" (after a short wait) and Cancel. Same card-over-scrim
 * pattern as PanReplaceModal. A toast is hidden behind a Modal, so errors are shown inside it.
 */
export function EmailVerifyModal({
  visible,
  email,
  code,
  onChangeCode,
  sentAt,
  busy,
  error,
  t,
  onConfirm,
  onResend,
  onCancel,
}: {
  visible: boolean;
  email: string;
  code: string;
  onChangeCode: (code: string) => void;
  /** When the last code was sent (ms): drives the "send a new code" wait. */
  sentAt: number | null;
  busy: boolean;
  error: string | null;
  t: Record<string, string>;
  onConfirm: () => void;
  onResend: () => void;
  onCancel: () => void;
}) {
  const [now, setNow] = React.useState(() => Date.now());
  const wait = visible ? resendSecondsLeft(sentAt, now) : 0;

  // Tick once a second only while the wait is running.
  React.useEffect(() => {
    if (!visible || sentAt == null) return undefined;
    setNow(Date.now());
    const id = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (resendSecondsLeft(sentAt, n) === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [visible, sentAt]);

  const canResend = wait === 0 && !busy;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.scrim}>
        <View style={styles.card}>
          <View style={styles.icon}><Icon name="mark_email_read" size={22} color={colors.primary} /></View>
          <Text style={[font(800), styles.title]}>{t.emailVerifyTitle}</Text>
          <Text style={[font(400), styles.body]}>{t.emailCodeSent.replace('{email}', email)}</Text>

          <View style={{ alignSelf: 'stretch', marginTop: 16 }}>
            <Field
              label={t.emailCodeLabel}
              value={code}
              onChangeText={v => onChangeCode(cleanCodeInput(v))}
              keyboardType="number-pad"
              maxLength={6}
              autoFocus
              onSubmitEditing={onConfirm}
            />
            {error ? <Text style={[font(600), styles.error]} accessibilityRole="alert">{error}</Text> : null}
          </View>

          <Pressable
            onPress={onConfirm}
            disabled={busy}
            style={({ pressed }) => [styles.primary, (pressed || busy) && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <Text style={[font(800), { color: '#fff', fontSize: 15 }]}>{t.emailCodeConfirm}</Text>
          </Pressable>
          <Pressable onPress={onResend} disabled={!canResend} style={styles.link} accessibilityRole="button">
            <Text style={[font(700), { fontSize: 13.5, color: canResend ? colors.primary : colors.muted }]}>
              {wait > 0 ? t.emailCodeResendIn.replace('{n}', String(wait)) : t.emailCodeResend}
            </Text>
          </Pressable>
          <Pressable onPress={onCancel} style={styles.link} accessibilityRole="button">
            <Text style={[font(700), { color: colors.textSoft, fontSize: 13.5 }]}>{t.cancel}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.surface, borderRadius: 24, padding: 24, alignItems: 'center' },
  icon: { width: 44, height: 44, borderRadius: 12, backgroundColor: 'rgba(7,159,160,0.12)', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, color: colors.text, textAlign: 'center', marginTop: 14 },
  body: { fontSize: 13.5, color: colors.textSoft, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  error: { fontSize: 12.5, color: colors.redDeep, marginTop: 8 },
  primary: { marginTop: 18, alignSelf: 'stretch', height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  link: { marginTop: 6, alignSelf: 'stretch', height: 40, alignItems: 'center', justifyContent: 'center' },
});
