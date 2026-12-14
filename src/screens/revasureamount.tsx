import React, { useState } from 'react';
import { View, Text, Image, StyleSheet, TextInput } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { Screen, AppHeader } from '../components/Frame';
import Icon from '../components/Icon';
import { PrimaryButton, Slider } from '../components/Controls';
import { colors, font, rupee, inr } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { api, Offer } from '../api/client';
import { useOfferSelect, displayLenderName } from './offers';
import RevasureOfferReview from '../components/RevasureOfferReview';
import OfferUpdatingLoader from '../components/OfferUpdatingLoader';
import { amountFailureAction } from '../utils/lenderFrame';

/**
 * Our own "choose your loan amount" screen for a Revasure (AryseFin ONDC) lender, in place of AryseFin's
 * page for that step. The amount is sent to the lender (server lib/revasureAmount.ts); the lender's
 * updated offer is shown here, and Continue goes on to AryseFin's page, which picks up at the next step.
 */
export default function RevasureAmount() {
  const { state, back } = useStore();
  const t = useT();
  const ctx = state.revasureAmountOffer;
  const [amount, setAmount] = useState<number>(() => (ctx ? ctx.max : 0));
  const [typed, setTyped] = useState<string>(() => (ctx ? inr(ctx.max) : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Offer | null>(null);
  const select = useOfferSelect();

  if (!ctx || !state.applicationId) {
    return (
      <Screen variant="plain">
        <AppHeader onBack={back} title={t.raTitle} />
        <Text style={[font(500), styles.muted, { margin: 20 }]}>{t.offersLoadProblem}</Text>
      </Screen>
    );
  }
  const { offer, min, max, step } = ctx;
  const lender = displayLenderName(offer.lenderName || offer.partner?.name);
  const logo = offer.lenderLogoUrl || offer.partner?.logoUrl;

  const clampToStep = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  const onSlide = (v: number) => { setAmount(v); setTyped(inr(v)); };
  const onType = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 9);
    setTyped(digits ? inr(Number(digits)) : '');
    if (digits) setAmount(Number(digits));
  };
  const typedOutOfRange = amount < min || amount > max;

  const submit = async () => {
    const chosen = clampToStep(amount);
    setAmount(chosen);
    setTyped(inr(chosen));
    setBusy(true);
    setError(null);
    try {
      const r = await api.revasureSetAmount(state.applicationId!, offer.id, chosen);
      setUpdated(r.offer);
    } catch (e) {
      const action = amountFailureAction(e);
      if (action === 'continue') {
        // The lender already has an amount: carry on to its page.
        void select(offer, undefined, { amountChosen: true });
      } else if (action === 'refresh') {
        // The offer changed underneath (the search saved it again): use the same lender's current offer.
        let current: Offer | undefined;
        try {
          const app: any = await api.getApplication(state.applicationId!);
          current = ((app?.application?.offers ?? []) as Offer[]).find(o => o.offerType === 'revasure_ondc' && o.externalPartnerId === offer.externalPartnerId && !o.applied);
          if (current && current.id !== offer.id) {
            const r = await api.revasureSetAmount(state.applicationId!, current.id, chosen);
            setUpdated(r.offer);
          } else setError(t.raFailed);
        } catch (e2) {
          // Carry on with the offer that exists NOW: the one this screen opened with is gone.
          if (amountFailureAction(e2) === 'continue' && current) void select(current, undefined, { amountChosen: true });
          else setError(t.raFailed);
        }
      } else setError(t.raFailed);
    } finally {
      setBusy(false);
    }
  };


  return (
    <Screen variant="plain">
      <AppHeader onBack={back} title={t.raTitle} />

      <LinearGradient colors={[colors.ink, colors.primary]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.logoBox}>
          {logo ? <Image source={{ uri: logo }} style={styles.logo} resizeMode="contain" /> : <Icon name="account_balance" size={30} color={colors.primary} />}
        </View>
        <Text style={[font(600), styles.heroSub]}>{t.raCongrats.replace('{lender}', lender)}</Text>
        <Text style={[font(800), styles.heroAmount]}>{rupee(max)}</Text>
      </LinearGradient>

      {!updated && busy ? (
        <View style={styles.card}>
          <OfferUpdatingLoader
            title={t.ruTitle.replace('{amount}', rupee(amount))}
            steps={[t.ruStep1.replace('{lender}', lender), t.ruStep2.replace('{lender}', lender), t.ruStep3]}
            note={t.ruNote}
          />
        </View>
      ) : !updated ? (
        <View style={styles.card}>
          <Text style={[font(700), styles.cardTitle]}>{t.raChoose}</Text>
          <View style={[styles.inputBox, typedOutOfRange && styles.inputBad]}>
            <Text style={[font(700), styles.rupee]}>₹</Text>
            <TextInput
              value={typed}
              onChangeText={onType}
              keyboardType="number-pad"
              style={[font(800), styles.input]}
              accessibilityLabel={t.raChoose}
              maxLength={11}
            />
          </View>
          <Text style={[font(500), typedOutOfRange ? styles.error : styles.muted, { textAlign: 'center' }]}>
            {t.raRange.replace('{min}', rupee(min)).replace('{max}', rupee(max))}
          </Text>
          <View>
            <Slider value={Math.min(max, Math.max(min, amount))} min={min} max={max} step={step} onChange={onSlide} label={t.raChoose} role="amount" />
          </View>
          <View style={styles.rangeRow}>
            <Text style={[font(600), styles.muted]}>{rupee(min)}</Text>
            <Text style={[font(600), styles.muted]}>{rupee(max)}</Text>
          </View>
          {error ? <Text style={[font(600), styles.error]}>{error}</Text> : null}
          <PrimaryButton label={t.raGetOffer} onPress={submit} disabled={typedOutOfRange || !typed} />
        </View>
      ) : (
        <>
          <RevasureOfferReview offer={updated} />
          <View style={{ marginHorizontal: 16, marginTop: 4, marginBottom: 24 }}>
            <PrimaryButton label={t.raContinueTo.replace('{lender}', lender)} onPress={() => { void select(updated, undefined, { amountChosen: true }); }} />
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { marginHorizontal: 16, marginTop: 4, borderRadius: 22, padding: 20, alignItems: 'center', gap: 6 },
  logoBox: { width: 120, height: 56, borderRadius: 14, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  logo: { width: 104, height: 44 },
  heroSub: { fontSize: 14, color: 'rgba(255,255,255,0.9)', textAlign: 'center' },
  heroAmount: { fontSize: 34, color: '#fff' },
  card: { marginHorizontal: 16, marginTop: 14, padding: 16, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, gap: 8 },
  cardTitle: { fontSize: 15, color: colors.text, marginBottom: 2 },
  inputBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.primary, borderRadius: 14, paddingHorizontal: 14, height: 56 },
  inputBad: { borderColor: colors.redDeep },
  rupee: { fontSize: 22, color: colors.text, marginRight: 4 },
  input: { flex: 1, fontSize: 24, color: colors.text, textAlign: 'center', padding: 0 },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  muted: { fontSize: 12.5, color: colors.textSoft },
  error: { fontSize: 13, color: colors.redDeep },
});
