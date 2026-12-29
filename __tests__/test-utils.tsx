import React from 'react';
import { render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StoreProvider, useStore, type AppState } from '../src/state/store';
import type { CardFlags, ReferralFriend, ReferralPayout, ReferralSummary } from '../src/api/client';

/** Render a screen/component inside the app's providers. */
export function renderWithProviders(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      <StoreProvider>{ui}</StoreProvider>
    </SafeAreaProvider>,
  );
}

// ── Card offer and referral tests: render a screen with the server's card switches set, and build a
//    referral summary as GET /card/referrals/me returns it. (Kept in this file: Jest treats every other
//    file in __tests__ as a test suite.)
export const FLAGS_ON: CardFlags = { cardOffer: true, cardPopup: true, cardPopupEveryDays: 7, cardReferral: true };

function WithState({ patch, children }: { patch: Partial<AppState>; children: React.ReactNode }) {
  const { set } = useStore();
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => { set(patch); setReady(true); /* once */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready ? <>{children}</> : null;
}

/** Render inside the app's providers after putting `patch` in the store (the card switches by default: all on). */
export function renderWithState(ui: React.ReactElement, patch: Partial<AppState> = { cardFlags: FLAGS_ON }) {
  return renderWithProviders(<WithState patch={patch}>{ui}</WithState>);
}

export const friend = (over: Partial<ReferralFriend> = {}): ReferralFriend => ({
  id: 'f1', name: 'Ravi K.', status: 'approved', reason: null,
  joinedAt: '2026-12-10T10:00:00.000Z', appliedAt: '2026-12-12T10:00:00.000Z', approvedAt: '2026-12-18T10:00:00.000Z',
  closedAt: null, expiresAt: null, daysLeft: null, reward: 100, paid: false,
  ...over,
});

export const payout = (over: Partial<ReferralPayout> = {}): ReferralPayout => ({
  id: 'p1', amount: 500, friends: 5, status: 'requested', reason: null, upi: 'ravi@upi',
  requestedAt: '2026-12-19T10:00:00.000Z', paidAt: null,
  ...over,
});

/** One friend out of five has the card: ₹100 earned, the ₹500 payout still locked. */
export const summary = (over: Partial<ReferralSummary> = {}): ReferralSummary => ({
  programmeOn: true, blocked: false, payoutsPaused: false,
  code: 'SWIFT7K4Q', link: 'https://api.swiftloan.ai/dl?ref=SWIFT7K4Q', linkOpens: 12,
  rules: { rewardPerFriend: 100, friendsPerPayout: 5, friendDays: 30, payoutAmount: 500 },
  progress: { approvedUnpaid: 1, friendsPerPayout: 5, towardNext: 1, friendsToGo: 4, earned: 100, nextPayout: 500, ready: false },
  totals: { friends: 1, approved: 1, paid: 0, inRequest: 0 },
  friends: [friend()],
  payouts: [],
  canRequest: false, cannotReason: 'not_enough_friends',
  referredBy: null, canEnterCode: false,
  ...over,
});

/** Five friends have the card: the ₹500 payout can be asked for. */
export const readySummary = (over: Partial<ReferralSummary> = {}): ReferralSummary => summary({
  progress: { approvedUnpaid: 5, friendsPerPayout: 5, towardNext: 5, friendsToGo: 0, earned: 500, nextPayout: 500, ready: true },
  totals: { friends: 5, approved: 5, paid: 0, inRequest: 0 },
  friends: [1, 2, 3, 4, 5].map(n => friend({ id: `f${n}`, name: `Friend ${n}`, approvedAt: `2026-12-1${n}T10:00:00.000Z` })),
  canRequest: true, cannotReason: null,
  ...over,
});
