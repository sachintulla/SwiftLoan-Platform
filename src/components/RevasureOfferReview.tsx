import React from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import Icon from './Icon';
import { colors, font, rupee } from '../theme/tokens';
import { useT } from '../state/store';
import type { Offer } from '../api/client';

/**
 * A Revasure (AryseFin ONDC) lender's offer, laid out in our own style: "Amount you get",
 * "Amount you pay", "Other charges" and the Key Fact Statement link. Used on our amount screen
 * (the lender's updated offer) and as the review shown over AryseFin's summary page.
 */
export default function RevasureOfferReview({ offer }: { offer: Offer }) {
  const t = useT();
  const raw = offer.rawOffer ?? {};
  const emi = offer.emiOptions?.[0];
  return (
    <>
      <View style={styles.card}>
        <Text style={[font(700), styles.cardTitle]}>{t.raYouGetHeading}</Text>
        <Row k={t.raLoanAmount} v={rupee(offer.amount)} />
        <Row k={t.raFee} v={rupee(offer.processingFeeAmount)} />
        <Row k={t.raNet} v={rupee(offer.netDisbursalAmount)} strong last />
      </View>
      <View style={styles.card}>
        <Text style={[font(700), styles.cardTitle]}>{t.raYouPayHeading}</Text>
        <Row k={t.raLoanAmount} v={rupee(offer.amount)} />
        {emi ? <Row k={t.raInterest} v={rupee(emi.totalInterestPayable)} /> : null}
        <Row k={t.raRate} v={raw.interestRateText || `${offer.apr}% p.a.`} />
        {emi ? <Row k={t.raEmi} v={rupee(emi.monthlyEmi)} strong /> : null}
        <Row k={t.raTenure} v={raw.tenureText || (emi ? `${emi.tenureMonths} months` : '—')} />
        {raw.installments ? <Row k={t.raInstallments} v={String(raw.installments)} /> : null}
        {emi ? <Row k={t.raTotal} v={rupee(emi.totalRepaymentAmount)} last /> : null}
      </View>
      {raw.foreclosureFee || raw.latePaymentFee ? (
        <View style={styles.card}>
          <Text style={[font(700), styles.cardTitle]}>{t.raOtherCharges}</Text>
          {raw.foreclosureFee ? <Row k={t.raForeclosure} v={String(raw.foreclosureFee)} /> : null}
          {raw.latePaymentFee ? <Row k={t.raLate} v={String(raw.latePaymentFee)} last /> : null}
        </View>
      ) : null}
      {raw.kfsUrl ? (
        <Pressable onPress={() => Linking.openURL(raw.kfsUrl).catch(() => {})} style={styles.kfs} accessibilityRole="link">
          <Icon name="description" size={16} color={colors.primary} />
          <Text style={[font(600), styles.kfsText]}>{t.raKfs}</Text>
        </Pressable>
      ) : null}
    </>
  );
}

function Row({ k, v, strong, last }: { k: string; v: string; strong?: boolean; last?: boolean }) {
  return (
    <View style={[styles.row, last && styles.rowLast]}>
      <Text style={[font(500), styles.rowKey]}>{k}</Text>
      <Text style={[font(strong ? 800 : 600), styles.rowVal]}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginTop: 14, padding: 16, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, gap: 8 },
  cardTitle: { fontSize: 15, color: colors.text, marginBottom: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  rowLast: { borderBottomWidth: 0 },
  rowKey: { fontSize: 13.5, color: colors.textMid, flex: 1, paddingRight: 10 },
  rowVal: { fontSize: 14, color: colors.text, flexShrink: 1, textAlign: 'right' },
  kfs: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', marginTop: 14, padding: 6 },
  kfsText: { color: colors.primary, fontSize: 13 },
});
