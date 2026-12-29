import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { font } from '../theme/tokens';
import { card } from '../theme/cardTheme';
import { useStore, useT } from '../state/store';
import { api, isAuthed, ReferralSummary, trackEvent } from '../api/client';
import { cleanReferralCode, fillText, referralErrorText, referralShareText } from '../utils/cardReferral';
import { canCopy, copyText } from '../utils/clipboard';
import { requestContextRefresh, setScreenHint } from '../voice/actionRegistry';
import { GlowPulse, GoldCoin } from '../components/card/fx';
import {
  DarkError, DarkInput, DarkNote, DarkScreen, DarkSkeleton, FinePrint, Hl, Initial, MintButton, OutlineButton, Pill, Step, TextButton, Tile,
} from '../components/card/ui';
import { friendLine, friendPill, friendsNewestFirst, openShareSheet, rupees, shareOnWhatsapp, useReferrals } from '../components/card/referralParts';

/**
 * Refer and earn (design: Refer): the person's code and link, sharing, the reward progress, how it works,
 * their newest friends, and a box to enter a friend's code. Every number comes from the server
 * (GET /card/referrals/me). A referral counts only when the friend's novio credit card is issued.
 */
export default function Refer() {
  const t = useT();
  const { go } = useStore();
  const authed = isAuthed();
  const { data, failed, reload } = useReferrals(authed);

  // The parts of this screen are child components, whose text the voice agent cannot read by itself.
  const facts = data ? {
    referral_programme_on: data.programmeOn, referrals_blocked_for_this_account: data.blocked,
    referral_code: data.code, reward_per_friend_rupees: data.rules.rewardPerFriend,
    friends_needed_for_payout: data.rules.friendsPerPayout, payout_rupees: data.rules.payoutAmount,
    friends_with_card_toward_next_payout: data.progress.towardNext, reward_earned_rupees: data.progress.earned,
    payout_ready: data.progress.ready, friends_total: data.totals.friends,
  } : null;
  const factsKey = JSON.stringify(facts);
  useEffect(() => {
    setScreenHint('refer', JSON.parse(factsKey));
    requestContextRefresh();
    return () => setScreenHint('refer', null);
  }, [factsKey]);

  if (!authed) {
    return (
      <DarkScreen title={t.rfTitle}>
        <DarkNote icon="group_add" title={t.rfLoginTitle} body={t.rfLoginBody}
          action={<MintButton label={t.rfLoginBtn} onPress={() => go('mobile')} />} />
      </DarkScreen>
    );
  }

  return (
    <DarkScreen title={t.rfTitle}>
      {failed ? <DarkError message={t.rfLoadError} onRetry={reload} />
        : !data ? <DarkSkeleton label={t.rfLoading} />
        : <Loaded data={data} reload={reload} />}
    </DarkScreen>
  );
}

function Loaded({ data, reload }: { data: ReferralSummary; reload: () => void }) {
  const t = useT();
  const { go, showToast } = useStore();
  const { rules, progress } = data;
  const hasHistory = data.totals.friends > 0 || progress.earned > 0 || data.payouts.length > 0 || data.totals.paid > 0;

  if (data.blocked) {
    return (
      <>
        <DarkNote icon="block" title={t.rfBlockedTitle} body={t.rfBlocked} />
        {hasHistory ? <HistoryLinks /> : null}
      </>
    );
  }

  const sharing = data.programmeOn && !!data.code;
  const link = data.link ?? '';
  const shareText = sharing ? referralShareText(t.rfShareText, data.code as string, link) : '';
  const friends = friendsNewestFirst(data.friends);

  return (
    <>
      {sharing ? (
        <>
          <View style={styles.stage}>
            <GlowPulse size={220} tone="gold" />
            <GoldCoin size={44} floating style={{ position: 'absolute', left: '16%', top: 22 }} />
            <GoldCoin size={34} floating delay={700} style={{ position: 'absolute', right: '17%', top: 84 }} />
            <GoldCoin size={26} floating delay={1400} style={{ position: 'absolute', right: '25%', top: 14 }} />
            <GoldCoin size={96} spinning />
          </View>
          <Hl text={fillText(t.rfHeadline, { reward: rupees(rules.rewardPerFriend) })} style={[font(800), styles.headline]} hl={styles.gold} />
          <Text style={[font(400), styles.sub]}>
            {fillText(t.rfSub, { n: rules.friendsPerPayout, payout: rupees(rules.payoutAmount) })}
          </Text>

          <View style={styles.codeBox}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[font(800), { fontSize: 11, letterSpacing: 1.5, color: card.gold }]}>{t.rfYourCode}</Text>
              <Text selectable numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[font(800), styles.code]}>{data.code}</Text>
            </View>
            {canCopy() ? (
              <OutlineButton
                label={t.rfCopy} icon="content_copy" tone="gold"
                onPress={() => {
                  if (copyText(data.code as string)) showToast(t.rfCopied, { kind: 'success' });
                  trackEvent('card', 'referral_code_copied', 'refer');
                }}
              />
            ) : null}
          </View>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <MintButton
              label={t.rfShareWhatsapp} icon="chat" pulse style={{ flex: 1 }}
              onPress={() => { trackEvent('card', 'referral_shared', 'refer', { via: 'whatsapp' }); shareOnWhatsapp(shareText); }}
            />
            <Pressable
              onPress={() => { trackEvent('card', 'referral_shared', 'refer', { via: 'sheet' }); openShareSheet(shareText); }}
              accessibilityRole="button" accessibilityLabel={t.rfShareMore}
              style={({ pressed }) => [styles.shareMore, pressed && { opacity: 0.6 }]}
            >
              <Icon name="ios_share" size={22} color={card.mintSoft} />
            </Pressable>
          </View>
        </>
      ) : (
        <DarkNote icon="pause_circle" title={t.rfClosedTitle} body={t.rfClosedBody} />
      )}

      {sharing || hasHistory ? <RewardProgress data={data} /> : null}

      {sharing ? (
        <Tile style={{ gap: 14 }}>
          <Text style={[font(800), styles.tileTitle]}>{t.rfHow}</Text>
          <Step n={1} title={t.rfHow1T} body={t.rfHow1B} />
          <Step n={2} title={t.rfHow2T} body={t.rfHow2B} />
          <Step n={3} title={fillText(t.rfHow3T, { reward: rupees(rules.rewardPerFriend) })} body={fillText(t.rfHow3B, { reward: rupees(rules.rewardPerFriend) })} />
          <Step n={4} title={fillText(t.rfHow4T, { payout: rupees(rules.payoutAmount) })}
            body={fillText(t.rfHow4B, { m: rules.friendsPerPayout, payout: rupees(rules.payoutAmount) })} />
        </Tile>
      ) : null}

      {sharing || friends.length > 0 ? (
        <Tile style={{ paddingVertical: 6 }}>
          <View style={styles.friendsHead}>
            <Text style={[font(800), styles.tileTitle]}>{t.rfYourFriends}</Text>
            {friends.length > 0 ? (
              <TextButton label={fillText(t.rfSeeAll, { n: friends.length })} onPress={() => go('referstatus')} style={{ paddingHorizontal: 0 }} />
            ) : null}
          </View>
          {friends.length === 0 ? (
            <Text style={[font(400), styles.noFriends]}>{t.rfNoFriendsYet}</Text>
          ) : friends.slice(0, 3).map((f) => {
            const pill = friendPill(f, t);
            return (
              <View key={f.id} style={styles.friendRow}>
                <Initial name={f.name} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[font(700), { fontSize: 14, color: card.white }]} numberOfLines={1}>{f.name}</Text>
                  <Text style={[font(400), { fontSize: 12, color: card.soft }]}>{friendLine(f, t)}</Text>
                </View>
                {f.status === 'approved' && f.reward > 0
                  ? <Pill tone="mint" label={`+${rupees(f.reward)}`} />
                  : <Pill tone={pill.tone} label={pill.label} />}
              </View>
            );
          })}
        </Tile>
      ) : null}

      {data.referredBy ? (
        <View style={styles.joinedWith}>
          <Icon name="handshake" size={18} color={card.mintSoft} />
          <Text style={[font(600), { flex: 1, fontSize: 13.5, lineHeight: 19, color: card.pale }]}>
            {fillText(t.rfJoinedWith, { name: data.referredBy.name })}
          </Text>
        </View>
      ) : data.canEnterCode ? (
        <CodeEntry onSaved={reload} />
      ) : null}

      {sharing ? (
        <FinePrint>{fillText(t.rfFine, { payout: rupees(rules.payoutAmount), m: rules.friendsPerPayout })}</FinePrint>
      ) : null}
    </>
  );
}

/** "My referrals" and "My rewards", for a person who can no longer invite but has friends or rewards. */
function HistoryLinks() {
  const t = useT();
  const { go } = useStore();
  return (
    <Tile style={{ paddingVertical: 6 }}>
      <TextButton label={t.rfStatusTitle} chevron onPress={() => go('referstatus')} style={styles.historyLink} />
      <View style={{ height: 1, backgroundColor: card.hair }} />
      <TextButton label={t.rfRewardsTitle} chevron onPress={() => go('rewards')} style={styles.historyLink} />
    </Tile>
  );
}

/** "Your ₹500 reward": one circle for each friend still needed, lit as friends get the card. */
function RewardProgress({ data }: { data: ReferralSummary }) {
  const t = useT();
  const { go } = useStore();
  const { rules, progress } = data;
  const m = Math.max(1, Math.min(12, rules.friendsPerPayout || progress.friendsPerPayout || 1));
  const lit = Math.max(0, Math.min(m, progress.towardNext));
  const small = m > 6;
  const size = small ? 24 : 36;
  const line = progress.ready
    ? fillText(t.rfProgressReady, { amount: rupees(progress.nextPayout || rules.payoutAmount) })
    : progress.earned > 0
      ? fillText(progress.friendsToGo === 1 ? t.rfProgressLineOne : t.rfProgressLine, {
        earned: rupees(progress.earned), togo: progress.friendsToGo, payout: rupees(rules.payoutAmount), m: rules.friendsPerPayout,
      })
      : fillText(t.rfProgressNone, { m: rules.friendsPerPayout, payout: rupees(rules.payoutAmount) });

  return (
    <Tile style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Text style={[font(800), styles.tileTitle, { flex: 1 }]}>{fillText(t.rfRewardTitle, { payout: rupees(rules.payoutAmount) })}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name={progress.ready ? 'lock_open' : 'lock'} size={16} color={progress.ready ? card.mintSoft : card.gold} />
          <Text style={[font(700), { fontSize: 12, color: progress.ready ? card.mintSoft : card.gold }]}>{progress.ready ? t.rfReady : t.rfLocked}</Text>
        </View>
      </View>

      <View
        style={{ flexDirection: 'row', alignItems: 'flex-start' }}
        accessible accessibilityLabel={`${t.rfFriendsGot}: ${fillText(t.rfNofM, { n: lit, m })}`}
      >
        {Array.from({ length: m }, (_, i) => {
          const on = i < lit;
          const amount = i === m - 1 ? rules.payoutAmount : rules.rewardPerFriend * (i + 1);
          return (
            // Earlier circles are drawn above the line that reaches them from the next one.
            <View key={i} style={{ flex: 1, alignItems: 'center', gap: 6, zIndex: m - i }}>
              {i > 0 ? <View style={[styles.link, { top: size / 2 - 2, backgroundColor: on ? card.gold : card.track }]} /> : null}
              <View testID={on ? 'refer-circle-on' : 'refer-circle-off'} style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }, on ? styles.circleOn : styles.circleOff]}>
                <Text allowFontScaling={false} style={[font(800), { fontSize: small ? 11 : 13, color: on ? card.coinInk : card.dimStrong }]}>{i + 1}</Text>
              </View>
              {!small || i === m - 1 ? (
                <Text allowFontScaling={false} numberOfLines={1} style={[font(700), { fontSize: 11, color: on ? card.gold : card.dim }]}>{rupees(amount)}</Text>
              ) : null}
            </View>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text style={[font(600), { flex: 1, fontSize: 13, color: card.pale }]}>{t.rfFriendsGot}</Text>
        <Text style={[font(600), { fontSize: 13, color: card.white }]}>{fillText(t.rfNofM, { n: lit, m })}</Text>
      </View>
      <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft }]}>{line}</Text>
      <TextButton label={t.rfSeeRewards} chevron onPress={() => go('rewards')} />
    </Tile>
  );
}

/** "Have a referral code?": the person who was invited types their friend's code. */
function CodeEntry({ onSaved }: { onSaved: () => void }) {
  const t = useT();
  const { state, showToast } = useStore();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const clean = cleanReferralCode(code);
    if (!clean) { setError(t.rfCodeTooShort); return; }
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.applyReferralCode(clean, 'code');
      trackEvent('card', 'referral_code_entered', 'refer');
      showToast(r?.referrerName ? fillText(t.rfCodeSavedFrom, { name: r.referrerName }) : t.rfCodeSaved, { kind: 'success' });
      setCode('');
      onSaved();
    } catch (e) {
      setError(referralErrorText(e, t.rfCodeError, t, state.lang ?? 'en'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Tile style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <Text style={[font(800), styles.tileTitle]}>{t.rfHaveCode}</Text>
        <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft }]}>{t.rfHaveCodeSub}</Text>
      </View>
      <DarkInput
        value={code} onChangeText={(v) => { setCode(v.toUpperCase()); if (error) setError(null); }}
        placeholder={t.rfCodePh} autoCapitalize="characters" maxLength={16} error={error}
        returnKeyType="done" onSubmitEditing={submit}
      />
      <MintButton label={busy ? t.rfApplying : t.rfApplyCode} onPress={submit} busy={busy} disabled={!code.trim()} height={48} />
    </Tile>
  );
}

const styles = StyleSheet.create({
  stage: { height: 150, alignItems: 'center', justifyContent: 'center' },
  headline: { fontSize: 26, lineHeight: 31, letterSpacing: -0.4, color: card.white, textAlign: 'center' },
  gold: { color: card.gold, textShadowColor: 'rgba(245,197,99,0.6)', textShadowRadius: 18, textShadowOffset: { width: 0, height: 0 } },
  sub: { fontSize: 14, lineHeight: 21, color: card.soft, textAlign: 'center' },
  codeBox: {
    flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, padding: 16,
    backgroundColor: card.goldBox, borderWidth: 2, borderStyle: 'dashed', borderColor: card.goldDash,
  },
  code: { fontSize: 26, letterSpacing: 3, color: card.white },
  shareMore: { width: 54, height: 54, borderRadius: 16, borderWidth: 1, borderColor: card.mintLineSoft, alignItems: 'center', justifyContent: 'center' },
  tileTitle: { fontSize: 16, color: card.white },
  friendsHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 56, gap: 10 },
  friendRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: card.hair },
  noFriends: { fontSize: 13, lineHeight: 19, color: card.soft, paddingBottom: 14 },
  joinedWith: {
    flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, padding: 14,
    backgroundColor: card.mintChip, borderWidth: 1, borderColor: card.mintChipLine,
  },
  historyLink: { justifyContent: 'space-between', minHeight: 52 },
  circle: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  circleOn: {
    backgroundColor: card.gold, borderColor: card.gold,
    shadowColor: card.gold, shadowOpacity: 0.7, shadowRadius: 7, shadowOffset: { width: 0, height: 0 },
  },
  circleOff: { backgroundColor: card.circleOff, borderColor: card.ringOff },
  link: { position: 'absolute', left: '-50%', right: '50%', height: 4 },
});
