import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from '../components/Icon';
import { font } from '../theme/tokens';
import { card } from '../theme/cardTheme';
import { useStore, useT } from '../state/store';
import { api, isAuthed, ReferralPayout, ReferralSummary, trackEvent } from '../api/client';
import { fillText, isValidUpiId, referralErrorText, shortDate } from '../utils/cardReferral';
import { useDrive } from '../utils/useDrive';
import { requestConfirmation } from '../voice/ui/confirmationBridge';
import { requestContextRefresh, setScreenHint } from '../voice/actionRegistry';
import { GoldCoin, motionAllowed, Sheen } from '../components/card/fx';
import {
  DarkError, DarkInput, DarkNote, DarkScreen, DarkSkeleton, FinePrint, MintButton, Pill, PillTone, Tile,
} from '../components/card/ui';
import { rupees, useReferrals } from '../components/card/referralParts';

/**
 * My rewards (design: ReferRedeem): the reward earned so far, what stands between the person and the
 * payout, the UPI request when it is ready, and the history of rewards and payouts.
 *
 * Money leaves only after the person confirms on the app's own confirmation sheet, which is drawn outside
 * the screen: the voice agent can fill the UPI ID and press "Get my ₹…", but it can never confirm.
 */
export default function Rewards() {
  const t = useT();
  const { go } = useStore();
  const authed = isAuthed();
  const { data, failed, reload, replace } = useReferrals(authed);

  const facts = data ? {
    reward_earned_rupees: data.progress.earned, payout_ready: data.progress.ready, can_request_payout: data.canRequest,
    why_not: data.cannotReason, friends_still_needed: data.progress.friendsToGo, payout_rupees: data.progress.nextPayout,
    open_request_rupees: data.totals.inRequest, paid_so_far_rupees: data.totals.paid,
    payout_note: 'The user must type their own UPI ID and confirm the request themselves.',
  } : null;
  const factsKey = JSON.stringify(facts);
  useEffect(() => {
    setScreenHint('rewards', JSON.parse(factsKey));
    requestContextRefresh();
    return () => setScreenHint('rewards', null);
  }, [factsKey]);

  if (!authed) {
    return (
      <DarkScreen title={t.rfRewardsTitle}>
        <DarkNote icon="redeem" title={t.rfLoginTitle} body={t.rfLoginBody}
          action={<MintButton label={t.rfLoginBtn} onPress={() => go('mobile')} />} />
      </DarkScreen>
    );
  }
  return (
    <DarkScreen title={t.rfRewardsTitle}>
      {failed ? <DarkError message={t.rfLoadError} onRetry={reload} />
        : !data ? <DarkSkeleton label={t.rfLoading} />
        : <Loaded data={data} onChanged={replace} />}
    </DarkScreen>
  );
}

type StateLine = { tone: PillTone; icon: string; text: string };

/** The one line under the balance that says where the person stands. */
export function rewardState(data: ReferralSummary, t: Record<string, string>): StateLine {
  const { progress, rules } = data;
  const open = data.payouts.find(p => p.status === 'requested' || p.status === 'checking');
  if (data.blocked || data.cannotReason === 'blocked') return { tone: 'red', icon: 'block', text: t.rfBlocked };
  if (open || data.cannotReason === 'open_request') {
    return { tone: 'gold', icon: 'hourglass_top', text: fillText(t.rfStateOpen, { amount: rupees(open?.amount ?? data.totals.inRequest) }) };
  }
  if (data.payoutsPaused || data.cannotReason === 'paused') return { tone: 'grey', icon: 'pause_circle', text: t.rfStatePaused };
  if (progress.ready || data.canRequest) {
    return { tone: 'mint', icon: 'lock_open', text: fillText(t.rfStateReady, { m: rules.friendsPerPayout }) };
  }
  return {
    tone: 'gold', icon: 'lock',
    text: fillText(progress.friendsToGo === 1 ? t.rfStateLockedOne : t.rfStateLocked, { togo: progress.friendsToGo, payout: rupees(rules.payoutAmount) }),
  };
}

function Loaded({ data, onChanged }: { data: ReferralSummary; onChanged: (next: ReferralSummary) => void }) {
  const t = useT();
  const { state, showToast } = useStore();
  const { progress, rules } = data;
  const [upi, setUpi] = useState('');
  const [upiError, setUpiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Earned and not paid yet: what is still adding up PLUS what is in a request being checked (showing only the first
  // made the number drop to ₹0 the moment someone asked for their reward).
  const unpaid = progress.earned + (data.totals.inRequest || 0);
  const shown = Math.round(unpaid * useDrive(1500, motionAllowed()));
  const line = rewardState(data, t);
  const amount = progress.nextPayout || rules.payoutAmount;

  const request = async () => {
    const id = upi.trim();
    if (!isValidUpiId(id)) { setUpiError(t.rfUpiBad); return; }
    if (busy) return;
    setUpiError(null);
    const yes = await requestConfirmation(
      fillText(t.rfConfirm, { amount: rupees(amount), upi: id }),
      { confirmLabel: t.rfConfirmYes, cancelLabel: t.cancel },
    );
    if (!yes) return;
    setBusy(true);
    try {
      const r = await api.requestReferralPayout(id);
      trackEvent('card', 'referral_payout_requested', 'rewards', { amount: r?.amount ?? amount });
      setUpi('');
      if (r?.summary) onChanged(r.summary);
      showToast(fillText(t.rfRequested, { amount: rupees(r?.amount ?? amount) }), { kind: 'success' });
    } catch (e) {
      const text = referralErrorText(e, t.rfRequestError, t, state.lang ?? 'en');
      // A refused UPI ID belongs under the box; anything else is a toast.
      if ((e as { refusal?: unknown })?.refusal === 'bad_upi') setUpiError(text);
      else showToast(text, { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // Rewards (one line for each friend who got the card) and payouts, newest first.
  const history: { key: string; at: string; node: React.ReactNode }[] = [
    ...data.friends.filter(f => f.status === 'approved').map(f => ({
      key: `f-${f.id}`, at: String(f.approvedAt ?? ''),
      node: (
        <View style={styles.histRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[font(700), styles.histTitle]}>{fillText(t.rfHistGot, { name: f.name })}</Text>
            {shortDate(f.approvedAt) ? <Text style={[font(400), styles.histSub]}>{shortDate(f.approvedAt)}</Text> : null}
          </View>
          <Text style={[font(800), { fontSize: 15, color: card.mintSoft }]}>+{rupees(f.reward)}</Text>
        </View>
      ),
    })),
    ...data.payouts.map(p => ({ key: `p-${p.id}`, at: String(p.paidAt ?? p.requestedAt ?? ''), node: <PayoutRow payout={p} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <View style={styles.balanceGlow}>
        <LinearGradient colors={[card.premiumFrom, card.premiumTo]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={styles.balance}>
          <Sheen band={0.26} strength={0.14} duration={4500} />
          <Text style={[font(600), { fontSize: 13, color: card.cream }]}>{t.rfRewardEarned}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <GoldCoin size={48} spinning />
            <Text
              allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit
              accessibilityLabel={`${t.rfRewardEarned}: ${rupees(unpaid)}`}
              style={[font(800), styles.amount]}
            >
              {rupees(shown)}
            </Text>
          </View>
          <Text style={[font(600), { fontSize: 15, lineHeight: 21, color: card.white }]}>
            {fillText(t.rfPerFriend, { reward: rupees(rules.rewardPerFriend) })}
          </Text>
          <View style={{ alignSelf: 'flex-start', maxWidth: '100%' }}><Pill tone={line.tone} icon={line.icon} label={line.text} /></View>
          {data.totals.paid > 0 ? (
            <Text style={[font(500), { fontSize: 12.5, color: card.cream }]}>{fillText(t.rfTotalPaid, { amount: rupees(data.totals.paid) })}</Text>
          ) : null}
        </LinearGradient>
      </View>

      {data.canRequest ? (
        <>
          <View style={styles.upiRow}>
            <View style={styles.upiIcon}><Icon name="account_balance" size={22} color={card.mintSoft} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[font(700), { fontSize: 15, color: card.white }]}>{t.rfUpiTitle}</Text>
              <Text style={[font(400), { fontSize: 12, lineHeight: 17, color: card.soft }]}>{t.rfUpiSub}</Text>
            </View>
          </View>
          <DarkInput
            label={t.rfUpiLabel} value={upi} placeholder={t.rfUpiPh} error={upiError}
            onChangeText={(v) => { setUpi(v.replace(/\s/g, '')); if (upiError) setUpiError(null); }}
            autoCapitalize="none" keyboardType="email-address" maxLength={320} returnKeyType="done"
          />
          <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft }]}>{t.rfUpiNote}</Text>
          <MintButton label={busy ? t.rfSending : fillText(t.rfGetMy, { amount: rupees(amount) })} onPress={request} busy={busy} disabled={!upi.trim()} pulse />
        </>
      ) : null}

      <Tile style={{ paddingVertical: 6 }}>
        <Text style={[font(800), { fontSize: 16, color: card.white, paddingTop: 14, paddingBottom: 12 }]}>{t.rfHistory}</Text>
        {history.length === 0 ? (
          <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft, paddingBottom: 14 }]}>{t.rfHistEmpty}</Text>
        ) : history.map(h => <View key={h.key} style={styles.histWrap}>{h.node}</View>)}
      </Tile>

      {data.payouts.length === 0 ? (
        <Tile style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 }}>
          <Icon name="schedule" size={22} color={card.gold} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[font(700), { fontSize: 14, color: card.white }]}>{t.rfAfterTitle}</Text>
            <Text style={[font(400), { fontSize: 12, lineHeight: 17, color: card.soft }]}>{t.rfAfterBody}</Text>
          </View>
        </Tile>
      ) : null}

      <FinePrint>{t.rfRewardsFine}</FinePrint>
    </>
  );
}

const PAYOUT_PILL: Record<ReferralPayout['status'], { tone: PillTone; key: string }> = {
  requested: { tone: 'blue', key: 'rfPayRequested' },
  checking: { tone: 'gold', key: 'rfPayChecking' },
  paid: { tone: 'mint', key: 'rfPayPaid' },
  rejected: { tone: 'red', key: 'rfPayRejected' },
};

function PayoutRow({ payout }: { payout: ReferralPayout }) {
  const t = useT();
  const pill = PAYOUT_PILL[payout.status] ?? PAYOUT_PILL.requested;
  const paidOn = shortDate(payout.paidAt);
  const askedOn = shortDate(payout.requestedAt);
  const detail =
    payout.status === 'paid' && paidOn
      ? (payout.upi ? fillText(t.rfPaidOn, { date: paidOn, upi: payout.upi }) : fillText(t.rfPaidOnNoUpi, { date: paidOn }))
      : askedOn ? fillText(t.rfRequestedOn, { date: askedOn }) : '';
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.histRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[font(700), styles.histTitle]}>{fillText(t.rfHistPayout, { amount: rupees(payout.amount) })}</Text>
          {detail ? <Text style={[font(400), styles.histSub]}>{detail}</Text> : null}
        </View>
        <Pill tone={pill.tone} label={t[pill.key]} />
      </View>
      {payout.status === 'rejected' && payout.reason ? (
        <Text style={[font(500), { fontSize: 12.5, lineHeight: 18, color: card.redText }]}>{payout.reason}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  balanceGlow: { borderRadius: 24, shadowColor: card.gold, shadowOpacity: 0.25, shadowRadius: 22, shadowOffset: { width: 0, height: 0 } },
  balance: { borderRadius: 24, paddingVertical: 22, paddingHorizontal: 20, gap: 10, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(245,197,99,0.5)' },
  amount: {
    flexShrink: 1, fontSize: 46, lineHeight: 52, letterSpacing: -1, color: card.gold,
    textShadowColor: 'rgba(245,197,99,0.6)', textShadowRadius: 18, textShadowOffset: { width: 0, height: 0 },
  },
  upiRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14,
    borderWidth: 2, borderColor: card.mint, backgroundColor: 'rgba(47,177,131,0.14)',
  },
  upiIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: card.tileStrong, alignItems: 'center', justifyContent: 'center' },
  histWrap: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: card.hair },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  histTitle: { fontSize: 14, color: card.white },
  histSub: { fontSize: 12, lineHeight: 17, color: card.soft },
});
