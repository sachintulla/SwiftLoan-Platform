import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { font } from '../theme/tokens';
import { card } from '../theme/cardTheme';
import { useStore, useT } from '../state/store';
import { isAuthed, ReferralFriend, ReferralSummary, trackEvent } from '../api/client';
import { fillText, firstNameOf, shortDate } from '../utils/cardReferral';
import {
  DarkError, DarkNote, DarkScreen, DarkSkeleton, FinePrint, Initial, MintButton, OutlineButton, Pill, Tile,
} from '../components/card/ui';
import { friendPill, friendsNewestFirst, rupees, shareOnWhatsapp, useReferrals } from '../components/card/referralParts';

/**
 * My referrals (design: ReferStatus): where each friend stands. Three numbers on top, a filter, then one
 * card per friend with the four steps (Joined → Applied → Card issued → reward added) and a plain sentence
 * that says what happened and why.
 */
type Filter = 'all' | 'progress' | 'approved' | 'closed';
const FILTERS: { id: Filter; key: string }[] = [
  { id: 'all', key: 'rfFilterAll' }, { id: 'progress', key: 'rfFilterProgress' },
  { id: 'approved', key: 'rfFilterApproved' }, { id: 'closed', key: 'rfFilterClosed' },
];
const inFilter = (f: ReferralFriend, filter: Filter): boolean =>
  filter === 'all' ? true
    : filter === 'progress' ? f.status === 'joined' || f.status === 'applied'
      : filter === 'approved' ? f.status === 'approved'
        : f.status === 'expired' || f.status === 'not_approved';

const REASON_KEY: Record<string, string> = {
  card_cancelled: 'rfWhyCancelled', card_declined: 'rfWhyDeclined', had_card_before: 'rfWhyHadCard',
  rule_broken: 'rfWhyRule', admin: 'rfWhyAdmin',
};

/** The sentence under a friend's steps: what happened, in plain words. */
export function friendSentence(f: ReferralFriend, t: Record<string, string>, friendDays: number): string {
  const name = firstNameOf(f.name) || f.name;
  const reward = rupees(f.reward);
  const left = f.daysLeft == null ? ''
    : f.daysLeft <= 0 ? t.rfLastDay
      : f.daysLeft === 1 ? t.rfDaysLeftOne
        : fillText(t.rfDaysLeft, { n: f.daysLeft });
  const withLeft = (s: string) => (left ? `${s} ${left}.` : s);
  switch (f.status) {
    case 'approved': {
      const date = shortDate(f.approvedAt);
      return date ? fillText(t.rfSentApproved, { date, reward }) : fillText(t.rfSentApprovedNoDate, { reward });
    }
    case 'applied': {
      const date = shortDate(f.appliedAt);
      return withLeft(date ? fillText(t.rfSentApplied, { name, date, reward }) : fillText(t.rfSentAppliedNoDate, { name, reward }));
    }
    case 'expired':
      return friendDays > 0 ? fillText(t.rfSentExpired, { name, days: friendDays }) : fillText(t.rfSentExpiredNoDays, { name });
    case 'not_approved':
      return fillText(t[REASON_KEY[f.reason ?? '']] ?? t.rfWhyOther, { name });
    default:
      return withLeft(fillText(t.rfSentJoined, { name }));
  }
}

/** For each of the four steps: done, stopped here (the red X), or not reached. */
type StepState = 'done' | 'stopped' | 'todo';
export function friendSteps(f: ReferralFriend): StepState[] {
  const closed = f.status === 'expired' || f.status === 'not_approved';
  // How far this friend really got. A card that was issued and later cancelled got as far as "Card issued".
  const reached =
    f.status === 'approved' ? 4
      : f.approvedAt || (f.status === 'not_approved' && f.reason === 'card_cancelled') ? 3
        : f.status === 'applied' || f.appliedAt ? 2
          : 1;
  return [0, 1, 2, 3].map(i => (i < reached ? 'done' : i === reached && closed ? 'stopped' : 'todo'));
}

export default function ReferStatus() {
  const t = useT();
  const { go } = useStore();
  const authed = isAuthed();
  const { data, failed, reload } = useReferrals(authed);

  if (!authed) {
    return (
      <DarkScreen title={t.rfStatusTitle}>
        <DarkNote icon="group_add" title={t.rfLoginTitle} body={t.rfLoginBody}
          action={<MintButton label={t.rfLoginBtn} onPress={() => go('mobile')} />} />
      </DarkScreen>
    );
  }
  return (
    <DarkScreen title={t.rfStatusTitle}>
      {failed ? <DarkError message={t.rfLoadError} onRetry={reload} />
        : !data ? <DarkSkeleton label={t.rfLoading} />
        : <Loaded data={data} />}
    </DarkScreen>
  );
}

function Loaded({ data }: { data: ReferralSummary }) {
  const t = useT();
  const { go, back, state } = useStore();
  const [filter, setFilter] = useState<Filter>('all');
  const friends = friendsNewestFirst(data.friends);
  const shown = friends.filter(f => inFilter(f, filter));
  // Rewards added for friends who got the card (paid out or not).
  const earned = friends.reduce((sum, f) => sum + (f.status === 'approved' ? f.reward : 0), 0);
  const canRemind = data.programmeOn && !data.blocked && !!data.code && !!data.link;

  if (friends.length === 0) {
    // Came here from Refer and earn: go back to it; opened some other way (a link): open it.
    const toRefer = () => (state.history?.[state.history.length - 1] === 'refer' ? back() : go('refer'));
    return (
      <DarkNote icon="group" title={t.rfNoFriendsYet}
        action={data.programmeOn && !data.blocked ? <MintButton label={t.rfShareCodeBtn} onPress={toRefer} /> : undefined} />
    );
  }

  const remind = (f: ReferralFriend) => {
    trackEvent('card', 'referral_reminder', 'referstatus', { status: f.status });
    shareOnWhatsapp(fillText(t.rfRemindText, { name: firstNameOf(f.name), code: data.code, link: data.link }));
  };

  return (
    <>
      <Text style={[font(800), { fontSize: 22, lineHeight: 27, color: card.white }]}>{t.rfStatusHeading}</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Stat value={String(data.totals.friends)} label={t.rfStatFriends} color={card.white} />
        <Stat value={String(data.totals.approved)} label={t.rfStatGotCard} color={card.mintSoft} />
        <Stat value={rupees(earned)} label={t.rfStatEarned} color={card.gold} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="link" size={18} color={card.soft} />
        <Text style={[font(500), { flex: 1, fontSize: 13, lineHeight: 19, color: card.soft }]}>
          {data.linkOpens === 1 ? t.rfLinkOpensOne : fillText(t.rfLinkOpens, { n: data.linkOpens })}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {FILTERS.map(({ id, key }) => {
          const on = filter === id;
          return (
            <Pressable
              key={id} onPress={() => setFilter(id)} accessibilityRole="button" accessibilityLabel={t[key]} accessibilityState={{ selected: on }}
              style={[styles.filter, on && styles.filterOn]}
            >
              <Text style={[font(700), { fontSize: 13, color: on ? card.mintInk : card.pale }]}>{t[key]}</Text>
            </Pressable>
          );
        })}
      </View>

      {shown.length === 0 ? (
        <Tile><Text style={[font(400), { fontSize: 13.5, lineHeight: 20, color: card.soft, textAlign: 'center' }]}>{t.rfEmptyFilter}</Text></Tile>
      ) : shown.map(f => (
        <FriendCard key={f.id} friend={{ ...f, reward: f.reward || data.rules.rewardPerFriend }} friendDays={data.rules.friendDays}
          onRemind={canRemind && (f.status === 'joined' || f.status === 'applied') ? () => remind(f) : undefined} />
      ))}

      <FinePrint>{t.rfPrivacyNote}</FinePrint>
    </>
  );
}

function Stat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={styles.stat}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[font(800), { fontSize: 24, color }]}>{value}</Text>
      <Text style={[font(400), { fontSize: 12, lineHeight: 16, color: card.soft, textAlign: 'center' }]}>{label}</Text>
    </View>
  );
}

function FriendCard({ friend, friendDays, onRemind }: { friend: ReferralFriend; friendDays: number; onRemind?: () => void }) {
  const t = useT();
  const pill = friendPill(friend, t);
  const steps = friendSteps(friend);
  const labels = [t.rfStepJoined, t.rfStepApplied, t.rfStepIssued, fillText(t.rfStepAdded, { reward: rupees(friend.reward) })];
  return (
    <Tile style={{ padding: 16, gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Initial name={friend.name} size={40} />
        <Text style={[font(700), { flex: 1, fontSize: 15, color: card.white }]} numberOfLines={1}>{friend.name}</Text>
        <Pill tone={pill.tone} label={pill.label} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        {steps.map((step, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center', gap: 6, zIndex: steps.length - i }}>
            {i > 0 ? <View style={[styles.link, { backgroundColor: step === 'done' ? card.mint : card.track }]} /> : null}
            <View
              testID={`step-${step}`}
              style={[styles.dot, { backgroundColor: step === 'done' ? card.mint : step === 'stopped' ? card.red : card.circleOff }]}
            >
              {step === 'done' ? <Icon name="check" size={14} color={card.white} /> : step === 'stopped' ? <Icon name="close" size={14} color={card.white} /> : null}
            </View>
            <Text style={[font(600), { fontSize: 11, lineHeight: 14, textAlign: 'center', color: step === 'done' ? card.white : step === 'stopped' ? card.redText : card.dim }]}>
              {labels[i]}
            </Text>
          </View>
        ))}
      </View>

      <Text style={[font(400), { fontSize: 13, lineHeight: 19, color: card.soft }]}>{friendSentence(friend, t, friendDays)}</Text>
      {onRemind ? <OutlineButton label={t.rfRemind} icon="chat" onPress={onRemind} style={{ alignSelf: 'flex-start' }} /> : null}
    </Tile>
  );
}

const styles = StyleSheet.create({
  stat: {
    flex: 1, minWidth: 0, alignItems: 'center', gap: 2, borderRadius: 20, paddingVertical: 12, paddingHorizontal: 8,
    backgroundColor: card.tile, borderWidth: 1, borderColor: card.tileLine,
  },
  filter: {
    minHeight: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: card.ringOff,
    alignItems: 'center', justifyContent: 'center',
  },
  filterOn: { backgroundColor: card.mint, borderColor: card.mint },
  dot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  link: { position: 'absolute', left: '-50%', right: '50%', top: 9.5, height: 3 },
});
