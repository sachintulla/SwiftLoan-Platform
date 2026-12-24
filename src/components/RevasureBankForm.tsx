import React, { useState } from 'react';
import { View, Text, StyleSheet, Image, ScrollView, ActivityIndicator } from 'react-native';
import Icon from './Icon';
import { Field, Chips, PrimaryButton } from './Controls';
import { lenderInitials } from './ApplyConfirm';
import { colors, font } from '../theme/tokens';
import { useT } from '../state/store';
import { bankDetailErrors, tidyBankDetails, type BankDetails, type BankField, type BankAccountType } from '../utils/lenderFrame';

/**
 * Our own "bank details" form, shown over AryseFin's bank-details page (which stays live underneath).
 * On Continue the caller types these values into their page and presses its Next. Nothing typed here
 * is sent to SwiftLoan or kept after it is handed over.
 */
export default function RevasureBankForm({ lender, logo, sending, retry, onSubmit }: {
  lender: string;
  logo?: string | null;
  /** The details were handed to the lender's page; waiting for it to move on. */
  sending: boolean;
  /** The lender's page came back to this step after an attempt (it could not verify the account). */
  retry: boolean;
  onSubmit: (d: BankDetails) => void;
}) {
  const t = useT();
  const [d, setD] = useState<BankDetails>({ name: '', type: '', ifsc: '', account: '' });
  const [bad, setBad] = useState<BankField[]>([]);
  const [logoFailed, setLogoFailed] = useState(false);
  const set = (k: BankField) => (v: string) => { setD(p => ({ ...p, [k]: v })); setBad(b => b.filter(x => x !== k)); };
  const err = (k: BankField, text: string) => (bad.includes(k) ? <Text style={[font(500), styles.err]}>{text}</Text> : null);

  const submit = () => {
    const wrong = bankDetailErrors(d);
    setBad(wrong);
    if (wrong.length) return;
    onSubmit(tidyBankDetails(d));
  };

  return (
    <View style={styles.cover}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.head}>
          <View style={styles.logoBox}>
            {logo && !logoFailed ? (
              <Image source={{ uri: logo }} style={styles.logoImg} resizeMode="contain" onError={() => setLogoFailed(true)} />
            ) : (
              <Text style={[font(800), styles.initials]}>{lenderInitials(lender)}</Text>
            )}
          </View>
          <Text style={[font(800), styles.title]}>{t.bkTitle}</Text>
          <Text style={[font(500), styles.sub]}>{t.bkSub.replace('{lender}', lender)}</Text>
        </View>

        {retry && !sending ? (
          <View style={styles.retry} accessibilityRole="alert">
            <Icon name="error" size={16} color={colors.red} />
            <Text style={[font(500), styles.retryText]}>{t.bkRetry.replace('{lender}', lender)}</Text>
          </View>
        ) : null}

        <View style={styles.card} pointerEvents={sending ? 'none' : 'auto'}>
          <Field label={t.bkName} required value={d.name} onChangeText={set('name')} autoCapitalize="words" autoCorrect={false} maxLength={80} editable={!sending} />
          {err('name', t.bkErrName)}

          <View style={styles.group}>
            <Text style={[font(600), styles.label]}>{t.bkType}<Text style={{ color: colors.red }}> *</Text></Text>
            <Chips
              group={t.bkType}
              value={d.type || null}
              onChange={v => { setD(p => ({ ...p, type: v as BankAccountType })); setBad(b => b.filter(x => x !== 'type')); }}
              options={[{ label: t.bkSaving, value: 'Saving' }, { label: t.bkCurrent, value: 'Current' }]}
            />
          </View>
          {err('type', t.bkErrType)}

          <Field label={t.bkIfsc} required value={d.ifsc} onChangeText={v => set('ifsc')(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} maxLength={11} placeholder="e.g. HDFC0001234" editable={!sending} />
          {err('ifsc', t.bkErrIfsc)}

          {/* The fixed English voiceId marks it sensitive in every app language (src/voice/sensitive.ts), so the
              voice assistant never reads the account number back or types it. */}
          <Field label={t.bkAccount} voiceId="Bank account number" required value={d.account} onChangeText={v => set('account')(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={18} autoComplete="off" editable={!sending} />
          {err('account', t.bkErrAccount)}
        </View>

        <View style={styles.secure}>
          <Icon name="lock" size={15} color={colors.primary} />
          <Text style={[font(500), styles.secureText]}>{t.bkSecure.replace('{lender}', lender)}</Text>
        </View>

        {sending ? (
          <View style={styles.sending} accessibilityRole="progressbar" accessibilityLabel={t.bkSending.replace('{lender}', lender)}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[font(600), styles.sendingText]}>{t.bkSending.replace('{lender}', lender)}</Text>
          </View>
        ) : (
          <View style={styles.btn}>
            <PrimaryButton label={t.raContinueTo.replace('{lender}', lender)} onPress={submit} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.appBg },
  scroll: { paddingBottom: 28 },
  head: { alignItems: 'center', gap: 8, paddingTop: 10, paddingHorizontal: 20 },
  logoBox: { width: 132, height: 64, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  logoImg: { width: 116, height: 50 },
  initials: { fontSize: 24, color: colors.primary },
  title: { fontSize: 20, color: colors.text },
  sub: { fontSize: 13, color: colors.textSoft, textAlign: 'center' },
  card: { marginHorizontal: 16, marginTop: 14, padding: 16, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, gap: 12 },
  group: { gap: 6 },
  label: { fontSize: 13, color: colors.text },
  err: { fontSize: 12, color: colors.red, marginTop: -6 },
  retry: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 16, marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.red },
  retryText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.text },
  secure: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginHorizontal: 20, marginTop: 12 },
  secureText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.textSoft },
  btn: { marginHorizontal: 16, marginTop: 16 },
  sending: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 20 },
  sendingText: { fontSize: 13.5, color: colors.textMid },
});
