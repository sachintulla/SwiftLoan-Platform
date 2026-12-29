// My rewards: the balance, what stands before the payout, the UPI request with its confirmation, and the history.
import React from 'react';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { payout, readySummary, renderWithState, summary } from './test-utils';

const mockReferrals = jest.fn();
const mockPayout = jest.fn();
const mockConfirm = jest.fn();
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => true,
    trackEvent: jest.fn(),
    api: {
      ...actual.api,
      cardReferrals: (...a: unknown[]) => mockReferrals(...a),
      requestReferralPayout: (...a: unknown[]) => mockPayout(...a),
    },
  };
});
// The confirmation sheet is drawn at the app root, outside every screen; here only its answer matters.
jest.mock('../src/voice/ui/confirmationBridge', () => ({
  ...jest.requireActual('../src/voice/ui/confirmationBridge'),
  requestConfirmation: (...a: unknown[]) => mockConfirm(...a),
}));
import { CardApiError } from '../src/api/client';
import Rewards, { rewardState } from '../src/screens/rewards';
import { STR } from '../src/i18n/strings';
import { useStore } from '../src/state/store';

function Toast() {
  const { state } = useStore();
  return <>{React.createElement('Text', { testID: 'toast' }, state.toast)}</>;
}

/** What the server sends back after a request: the progress starts again and the request is being looked at. */
const afterRequest = () => summary({
  progress: { approvedUnpaid: 0, friendsPerPayout: 5, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 500, ready: false },
  totals: { friends: 5, approved: 5, paid: 0, inRequest: 500 },
  payouts: [payout({ status: 'requested' })],
  canRequest: false, cannotReason: 'open_request',
});

beforeEach(() => {
  mockReferrals.mockReset().mockResolvedValue(summary());
  mockPayout.mockReset();
  mockConfirm.mockReset().mockResolvedValue(true);
});

describe('UC-RW1 my rewards', () => {
  it('locked: the balance, how many friends are still needed, and no way to ask yet', async () => {
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Reward earned')).toBeTruthy());
    expect(r.getByLabelText('Reward earned: ₹100')).toBeTruthy();
    expect(r.getByText('₹100 for each friend who gets the card')).toBeTruthy();
    expect(r.getByText('4 more friends with a card to unlock ₹500')).toBeTruthy();
    expect(r.queryByPlaceholderText('name@bank')).toBeNull();
    expect(r.queryByText(/^Get my/)).toBeNull();
    // History: the friend who got the card
    expect(r.getByText('Ravi K. got the card')).toBeTruthy();
    expect(r.getByText('18 Dec')).toBeTruthy();
    expect(r.getByText('+₹100')).toBeTruthy();
    expect(r.getByText(/A reward can be taken back if the friend's card is cancelled/)).toBeTruthy();
  });

  it('ready → confirm → request → the server\'s fresh numbers and a note', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    mockPayout.mockResolvedValue({ id: 'p1', amount: 500, summary: afterRequest() });
    const r = renderWithState(<><Rewards /><Toast /></>);
    await waitFor(() => expect(r.getByText('Unlocked: 5 friends got the card')).toBeTruthy());
    expect(r.getByText('The UPI ID must be in your own name, the same as on your SwiftLoan account.')).toBeTruthy();

    fireEvent.changeText(r.getByPlaceholderText('name@bank'), 'ravi@upi');
    fireEvent.press(r.getByText('Get my ₹500'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(mockConfirm.mock.calls[0][0]).toBe('Send ₹500 to ravi@upi? The UPI ID must be in your own name.');
    expect(mockConfirm.mock.calls[0][1]).toEqual({ confirmLabel: 'Yes, send', cancelLabel: 'Cancel' });

    await waitFor(() => expect(mockPayout).toHaveBeenCalledWith('ravi@upi'));
    await waitFor(() => expect(r.getByText('Your request for ₹500 is being checked')).toBeTruthy());
    expect(r.getByTestId('toast').props.children).toBe('Request sent. We will check it and pay ₹500 to your UPI ID.');
    expect(r.queryByPlaceholderText('name@bank')).toBeNull();
    expect(r.getByText('Payout of ₹500')).toBeTruthy();
    expect(r.getByText('Requested')).toBeTruthy();
    expect(mockReferrals).toHaveBeenCalledTimes(1); // refreshed from the answer, not by asking again
  });

  it('saying no on the confirmation sends nothing', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    mockConfirm.mockResolvedValue(false);
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Get my ₹500')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('name@bank'), 'ravi@upi');
    fireEvent.press(r.getByText('Get my ₹500'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
    expect(mockPayout).not.toHaveBeenCalled();
    expect(r.getByText('Get my ₹500')).toBeTruthy();
  });

  it('a UPI ID that is not one is stopped before the confirmation', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Get my ₹500')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('name@bank'), 'ravi');
    fireEvent.press(r.getByText('Get my ₹500'));
    expect(r.getByText('Enter a valid UPI ID, like name@bank.')).toBeTruthy();
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(mockPayout).not.toHaveBeenCalled();
  });

  it('the server refusing the UPI ID shows its sentence under the box', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    mockPayout.mockRejectedValue(new CardApiError(400, 'That UPI ID does not look right.', 'bad_upi'));
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Get my ₹500')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('name@bank'), 'ravi@upi');
    fireEvent.press(r.getByText('Get my ₹500'));
    await waitFor(() => expect(r.getByText('That UPI ID does not look right.')).toBeTruthy());
    expect(r.getByPlaceholderText('name@bank').props.value).toBe('ravi@upi');
  });

  it('any other refusal is a toast with the server\'s sentence', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    mockPayout.mockRejectedValue(new CardApiError(409, 'You already have a request being checked.', 'open_request'));
    const r = renderWithState(<><Rewards /><Toast /></>);
    await waitFor(() => expect(r.getByText('Get my ₹500')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('name@bank'), 'ravi@upi');
    fireEvent.press(r.getByText('Get my ₹500'));
    await waitFor(() => expect(r.getByTestId('toast').props.children).toBe('You already have a request being checked.'));
  });

  it('an open request: says it is being checked and offers no second one', async () => {
    mockReferrals.mockResolvedValue(afterRequest());
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Your request for ₹500 is being checked')).toBeTruthy());
    expect(r.queryByPlaceholderText('name@bank')).toBeNull();
    expect(r.getByText('Requested on 19 Dec')).toBeTruthy();
  });

  it('the balance keeps the amount that is being checked (it must not drop to ₹0 after asking)', async () => {
    mockReferrals.mockResolvedValue(summary({
      progress: { approvedUnpaid: 0, friendsPerPayout: 5, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 0, ready: false },
      totals: { friends: 5, approved: 5, paid: 0, inRequest: 500 },
      payouts: [payout({ status: 'requested', amount: 500 })], canRequest: false, cannotReason: 'open_request',
    }));
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByLabelText('Reward earned: ₹500')).toBeTruthy());
  });

  it('history: a paid payout with its date and UPI ID, and a rejected one with the reason', async () => {
    mockReferrals.mockResolvedValue(summary({
      totals: { friends: 10, approved: 10, paid: 500, inRequest: 0 },
      payouts: [
        payout({ id: 'p1', status: 'paid', paidAt: '2026-12-20T10:00:00.000Z' }),
        payout({ id: 'p2', status: 'rejected', reason: 'The name on the UPI ID did not match your SwiftLoan account.', requestedAt: '2026-12-22T10:00:00.000Z' }),
        payout({ id: 'p3', status: 'checking', requestedAt: '2026-12-24T10:00:00.000Z' }),
      ],
    }));
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Reward history')).toBeTruthy());
    expect(r.getByText('Paid on 20 Dec to ravi@upi')).toBeTruthy();
    expect(r.getByText('Paid')).toBeTruthy();
    expect(r.getByText('Rejected')).toBeTruthy();
    expect(r.getByText('The name on the UPI ID did not match your SwiftLoan account.')).toBeTruthy();
    expect(r.getByText('Checking')).toBeTruthy();
    expect(r.getByText('Paid to you so far: ₹500')).toBeTruthy();
    expect(r.getAllByText('Payout of ₹500')).toHaveLength(3);
  });

  it('a failed load can be tried again', async () => {
    mockReferrals.mockRejectedValueOnce(new TypeError('Network request failed'));
    const r = renderWithState(<Rewards />);
    await waitFor(() => expect(r.getByText('Try again')).toBeTruthy());
    fireEvent.press(r.getByText('Try again'));
    await waitFor(() => expect(r.getByText('Reward earned')).toBeTruthy());
  });
});

describe('UC-RW2 the line under the balance', () => {
  const t = STR.en;
  it('locked, with one friend to go', () => {
    const s = summary({ progress: { approvedUnpaid: 4, friendsPerPayout: 5, towardNext: 4, friendsToGo: 1, earned: 400, nextPayout: 500, ready: false } });
    expect(rewardState(s, t).text).toBe('1 more friend with a card to unlock ₹500');
  });
  it('ready', () => expect(rewardState(readySummary(), t)).toMatchObject({ tone: 'mint', text: 'Unlocked: 5 friends got the card' }));
  it('paused', () => {
    expect(rewardState(readySummary({ payoutsPaused: true, canRequest: false, cannotReason: 'paused' }), t).text).toBe('Payouts are paused for now. Your reward is safe.');
  });
  it('blocked', () => {
    expect(rewardState(summary({ blocked: true, cannotReason: 'blocked' }), t))
      .toMatchObject({ tone: 'red', text: 'Referrals are not available on your account. Please contact support.' });
  });
  it('an open request comes before "paused" and "ready"', () => {
    expect(rewardState(summary({ payoutsPaused: true, payouts: [payout({ status: 'checking', amount: 750 })] }), t).text).toBe('Your request for ₹750 is being checked');
  });
});
