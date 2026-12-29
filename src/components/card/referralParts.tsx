/**
 * What the three referral screens (Refer and earn, My referrals, My rewards) share: loading the person's
 * referral summary, sending a share text, and how a friend's status is worded and coloured.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Share } from 'react-native';
import { api, ReferralFriend, ReferralSummary } from '../../api/client';
import { inr } from '../../theme/tokens';
import { fillText, shortDate, whatsappUrl } from '../../utils/cardReferral';
import type { PillTone } from './ui';

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The server's answer with every list and number present, so a screen never trips on a missing field. */
export function normalizeSummary(raw: Partial<ReferralSummary> | null | undefined): ReferralSummary {
  const r = (raw ?? {}) as Partial<ReferralSummary>;
  const rules = (r.rules ?? {}) as Partial<ReferralSummary['rules']>;
  const p = (r.progress ?? {}) as Partial<ReferralSummary['progress']>;
  const totals = (r.totals ?? {}) as Partial<ReferralSummary['totals']>;
  const friendsPerPayout = num(rules.friendsPerPayout) || num(p.friendsPerPayout);
  return {
    programmeOn: r.programmeOn === true,
    blocked: r.blocked === true,
    payoutsPaused: r.payoutsPaused === true,
    code: typeof r.code === 'string' && r.code ? r.code : null,
    link: typeof r.link === 'string' && r.link ? r.link : null,
    linkOpens: num(r.linkOpens),
    rules: { rewardPerFriend: num(rules.rewardPerFriend), friendsPerPayout, friendDays: num(rules.friendDays), payoutAmount: num(rules.payoutAmount) },
    progress: {
      approvedUnpaid: num(p.approvedUnpaid), friendsPerPayout, towardNext: num(p.towardNext), friendsToGo: num(p.friendsToGo),
      earned: num(p.earned), nextPayout: num(p.nextPayout), ready: p.ready === true,
    },
    totals: { friends: num(totals.friends), approved: num(totals.approved), paid: num(totals.paid), inRequest: num(totals.inRequest) },
    friends: Array.isArray(r.friends) ? r.friends : [],
    payouts: Array.isArray(r.payouts) ? r.payouts : [],
    canRequest: r.canRequest === true,
    cannotReason: r.cannotReason ?? null,
    referredBy: r.referredBy && typeof r.referredBy.name === 'string' ? { name: r.referredBy.name } : null,
    canEnterCode: r.canEnterCode === true,
  };
}

/** Loads GET /card/referrals/me. `data` null = still loading (or failed, when `failed`). */
export function useReferrals(enabled: boolean) {
  const [data, setData] = useState<ReferralSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const reload = useCallback(() => {
    if (!enabled) return;
    setFailed(false);
    api.cardReferrals()
      .then(r => { if (alive.current) setData(normalizeSummary(r)); })
      .catch(() => { if (alive.current) setFailed(true); });
  }, [enabled]);
  useEffect(reload, [reload]);
  const replace = useCallback((next: Partial<ReferralSummary> | null | undefined) => { if (next) setData(normalizeSummary(next)); }, []);
  return { data, failed, reload, replace };
}

/** The phone's own share sheet; the person picks the app and sends the text themselves. */
export function openShareSheet(text: string): void {
  Share.share({ message: text }).catch(() => undefined);
}

/** WhatsApp with the text ready to send; the share sheet when WhatsApp cannot be opened. */
export async function shareOnWhatsapp(text: string): Promise<void> {
  try {
    await Linking.openURL(whatsappUrl(text));
  } catch {
    openShareSheet(text);
  }
}

const newestFirst = (a: ReferralFriend, b: ReferralFriend): number =>
  String(b.joinedAt ?? '').localeCompare(String(a.joinedAt ?? ''));
export const friendsNewestFirst = (friends: ReferralFriend[]): ReferralFriend[] => [...friends].sort(newestFirst);

/** The pill beside a friend's name: its words and colour. */
export function friendPill(f: ReferralFriend, t: Record<string, string>): { label: string; tone: PillTone } {
  switch (f.status) {
    case 'approved': return { label: t.rfPillApproved, tone: 'mint' };
    case 'applied': return { label: t.rfPillWaiting, tone: 'gold' };
    case 'expired': return { label: t.rfPillExpired, tone: 'grey' };
    case 'not_approved': return { label: t.rfPillNotApproved, tone: 'red' };
    default: return { label: t.rfPillNotApplied, tone: 'blue' };
  }
}

/** One short line under a friend's name in the "Your friends" list. */
export function friendLine(f: ReferralFriend, t: Record<string, string>): string {
  switch (f.status) {
    case 'approved': {
      const date = shortDate(f.approvedAt);
      return date ? fillText(t.rfRowApproved, { date }) : t.rfStepIssued;
    }
    case 'applied': return t.rfRowApplied;
    case 'expired': return t.rfRowExpired;
    case 'not_approved': return t.rfRowNotApproved;
    default: return t.rfRowJoined;
  }
}

export const rupees = (n: number): string => '₹' + inr(n);
