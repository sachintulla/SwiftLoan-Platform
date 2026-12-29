// My referrals: where each friend stands, the filters, and the sentence for every status and reason.
import React from 'react';
import { Linking, Share } from 'react-native';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { friend, renderWithState, summary } from './test-utils';

const mockReferrals = jest.fn();
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => true,
    trackEvent: jest.fn(),
    api: { ...actual.api, cardReferrals: (...a: unknown[]) => mockReferrals(...a) },
  };
});
import ReferStatus, { friendSentence, friendSteps } from '../src/screens/referstatus';
import { STR } from '../src/i18n/strings';
import { useStore } from '../src/state/store';

const none = { appliedAt: null, approvedAt: null };
const FRIENDS = [
  friend({ id: 'ravi', name: 'Ravi K.', status: 'approved', joinedAt: '2026-12-10T10:00:00.000Z' }),
  friend({ id: 'sneha', name: 'Sneha P.', status: 'applied', approvedAt: null, appliedAt: '2026-12-21T10:00:00.000Z', daysLeft: 12, joinedAt: '2026-12-20T10:00:00.000Z' }),
  friend({ id: 'arjun', name: 'Arjun M.', status: 'joined', ...none, daysLeft: 1, joinedAt: '2026-12-22T10:00:00.000Z' }),
  friend({ id: 'meena', name: 'Meena S.', status: 'expired', approvedAt: null, joinedAt: '2026-11-01T10:00:00.000Z', closedAt: '2026-12-01T10:00:00.000Z' }),
  friend({ id: 'deepa', name: 'Deepa R.', status: 'not_approved', reason: 'had_card_before', ...none, joinedAt: '2026-11-05T10:00:00.000Z' }),
];
const full = () => summary({ friends: FRIENDS, totals: { friends: 5, approved: 1, paid: 0, inRequest: 0 } });

function Where() {
  const { state } = useStore();
  return <>{React.createElement('Text', { testID: 'where' }, state.screen)}</>;
}

let openURL: jest.SpyInstance;
let share: jest.SpyInstance;
beforeEach(() => {
  mockReferrals.mockReset().mockResolvedValue(full());
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
});
afterEach(() => { openURL.mockRestore(); share.mockRestore(); });

describe('UC-RS1 my referrals', () => {
  it('shows the three numbers, the link count and every friend with a plain sentence', async () => {
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Where each friend stands')).toBeTruthy());
    expect(r.getByText('Friends joined')).toBeTruthy();
    expect(r.getByText('5')).toBeTruthy();
    expect(r.getByText('Got the card')).toBeTruthy();
    expect(r.getByText('1')).toBeTruthy();
    expect(r.getByText('Earned so far')).toBeTruthy();
    expect(r.getByText('₹100')).toBeTruthy();
    expect(r.getByText('Your link was opened 12 times')).toBeTruthy();

    expect(r.getByText('Card issued on 18 Dec. ₹100 was added to your rewards.')).toBeTruthy();
    expect(r.getByText('Sneha applied on novio with your code on 21 Dec. ₹100 is added when the card is issued. 12 days left.')).toBeTruthy();
    expect(r.getByText('Arjun joined SwiftLoan with your code but has not applied for the card. 1 day left.')).toBeTruthy();
    expect(r.getByText('Meena did not get the card within 30 days, so no reward was added.')).toBeTruthy();
    expect(r.getByText('Deepa already had a novio card before your invite, so this referral does not count.')).toBeTruthy();

    // Pills, in the design's words
    expect(r.getByText('Waiting for card')).toBeTruthy();
    expect(r.getByText('Not applied yet')).toBeTruthy();
    expect(r.getByText('Expired')).toBeTruthy();
    expect(r.getByText('Not approved')).toBeTruthy();
    // Four steps for each of the five friends; a red X where the two closed ones stopped
    expect(r.getAllByText('Joined')).toHaveLength(5);
    expect(r.getAllByText('₹100 added')).toHaveLength(5);
    expect(r.getAllByTestId('step-stopped')).toHaveLength(2);
    // Only friends who can still get the card can be reminded
    expect(r.getAllByText('Remind on WhatsApp')).toHaveLength(2);
  });

  it('a friend who is not approved yet shows the reward they WILL bring (the server sends 0 until approval)', async () => {
    mockReferrals.mockResolvedValue(summary({
      friends: [friend({ id: 'w', name: 'Sneha P.', status: 'applied', approvedAt: null, daysLeft: 12, reward: 0, appliedAt: '2026-12-21T10:00:00.000Z' })],
    }));
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Sneha applied on novio with your code on 21 Dec. ₹100 is added when the card is issued. 12 days left.')).toBeTruthy());
    expect(r.getByText('₹100 added')).toBeTruthy();
    expect(r.queryByText('₹0 added')).toBeNull();
  });

  it('filters: in progress, approved, closed, all', async () => {
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Ravi K.')).toBeTruthy());
    const names = () => ['Ravi K.', 'Sneha P.', 'Arjun M.', 'Meena S.', 'Deepa R.'].filter(n => r.queryByText(n));

    fireEvent.press(r.getByLabelText('In progress'));
    expect(names()).toEqual(['Sneha P.', 'Arjun M.']);
    fireEvent.press(r.getByLabelText('Approved'));
    expect(names()).toEqual(['Ravi K.']);
    fireEvent.press(r.getByLabelText('Closed'));
    expect(names()).toEqual(['Meena S.', 'Deepa R.']);
    fireEvent.press(r.getByLabelText('All'));
    expect(names()).toHaveLength(5);
  });

  it('a filter with nobody in it says so', async () => {
    mockReferrals.mockResolvedValue(summary());
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Ravi K.')).toBeTruthy());
    fireEvent.press(r.getByLabelText('Closed'));
    expect(r.getByText('No friends in this list.')).toBeTruthy();
  });

  it('a reminder is a text the person sends themselves, with their link', async () => {
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getAllByText('Remind on WhatsApp')).toHaveLength(2));
    fireEvent.press(r.getAllByText('Remind on WhatsApp')[0]);
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    const text = decodeURIComponent(String(openURL.mock.calls[0][0]).slice('whatsapp://send?text='.length));
    expect(text).toContain('https://api.swiftloan.ai/dl?ref=SWIFT7K4Q');
    expect(text).toContain('SWIFT7K4Q');
    expect(text).toMatch(/^Hi (Arjun|Sneha),/); // the newest friend first
  });

  it('with referrals closed there is nothing to remind with', async () => {
    mockReferrals.mockResolvedValue({ ...full(), programmeOn: false, code: null, link: null });
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Sneha P.')).toBeTruthy());
    expect(r.queryByText('Remind on WhatsApp')).toBeNull();
  });

  it('no friends yet: a way back to sharing', async () => {
    mockReferrals.mockResolvedValue(summary({ friends: [], totals: { friends: 0, approved: 0, paid: 0, inRequest: 0 } }));
    const r = renderWithState(<><ReferStatus /><Where /></>);
    await waitFor(() => expect(r.getByText('No friends yet. Share your code to get started.')).toBeTruthy());
    fireEvent.press(r.getByText('Share my code'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('refer'));
  });

  it('a failed load can be tried again', async () => {
    mockReferrals.mockRejectedValueOnce(new TypeError('Network request failed'));
    const r = renderWithState(<ReferStatus />);
    await waitFor(() => expect(r.getByText('Try again')).toBeTruthy());
    fireEvent.press(r.getByText('Try again'));
    await waitFor(() => expect(r.getByText('Where each friend stands')).toBeTruthy());
  });
});

describe('UC-RS2 the sentence for every status and reason', () => {
  const t = STR.en;
  it.each([
    ['card_cancelled', "Deepa's card was cancelled soon after it was issued, so this referral does not count."],
    ['card_declined', "The bank did not approve Deepa's card, so no reward was added."],
    ['had_card_before', 'Deepa already had a novio card before your invite, so this referral does not count.'],
    ['rule_broken', 'This referral did not follow the referral rules, so it does not count.'],
    ['admin', 'Our team checked this referral and it does not count. Please contact support if you have a question.'],
    [null, 'This referral was not approved.'],
  ] as const)('not approved (%s)', (reason, sentence) => {
    expect(friendSentence(friend({ name: 'Deepa R.', status: 'not_approved', reason }), t, 30)).toBe(sentence);
  });

  it('days left: several, one, the last day, unknown', () => {
    const joined = (daysLeft: number | null) => friendSentence(friend({ name: 'Arjun M.', status: 'joined', ...none, daysLeft }), t, 30);
    expect(joined(9)).toMatch(/9 days left\.$/);
    expect(joined(1)).toMatch(/1 day left\.$/);
    expect(joined(0)).toMatch(/Last day today\.$/);
    expect(joined(null)).toBe('Arjun joined SwiftLoan with your code but has not applied for the card.');
  });

  it('dates that are missing are left out, not shown as blanks', () => {
    expect(friendSentence(friend({ approvedAt: null }), t, 30)).toBe('Card issued. ₹100 was added to your rewards.');
    expect(friendSentence(friend({ name: 'Sneha P.', status: 'applied', ...none }), t, 30))
      .toBe('Sneha applied on novio with your code. ₹100 is added when the card is issued.');
    expect(friendSentence(friend({ name: 'Meena S.', status: 'expired' }), t, 0)).toBe('Meena did not get the card in time, so no reward was added.');
  });

  it.each(['hi', 'te'] as const)('every sentence exists in %s with nothing left unfilled', (lang) => {
    for (const f of [...FRIENDS, friend({ status: 'not_approved', reason: 'card_cancelled' }), friend({ status: 'not_approved', reason: 'admin' })]) {
      const s = friendSentence(f, STR[lang], 30);
      expect(s.length).toBeGreaterThan(10);
      expect(s).not.toMatch(/\{\w+\}|undefined/);
    }
  });
});

describe('UC-RS3 the four steps', () => {
  it('marks how far each friend got, with the X where a closed one stopped', () => {
    expect(friendSteps(friend({ status: 'approved' }))).toEqual(['done', 'done', 'done', 'done']);
    expect(friendSteps(friend({ status: 'applied', approvedAt: null }))).toEqual(['done', 'done', 'todo', 'todo']);
    expect(friendSteps(friend({ status: 'joined', ...none }))).toEqual(['done', 'todo', 'todo', 'todo']);
    // expired after applying: stopped at "Card issued"; expired without applying: stopped at "Applied"
    expect(friendSteps(friend({ status: 'expired', approvedAt: null }))).toEqual(['done', 'done', 'stopped', 'todo']);
    expect(friendSteps(friend({ status: 'expired', ...none }))).toEqual(['done', 'stopped', 'todo', 'todo']);
    // a card that was issued and then cancelled got as far as "Card issued": the reward is what stopped
    expect(friendSteps(friend({ status: 'not_approved', reason: 'card_cancelled' }))).toEqual(['done', 'done', 'done', 'stopped']);
    expect(friendSteps(friend({ status: 'not_approved', reason: 'card_declined', approvedAt: null }))).toEqual(['done', 'done', 'stopped', 'todo']);
  });
});
