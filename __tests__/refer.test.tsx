// Refer and earn: the code, sharing, the reward progress, the code box, and the states where it is closed.
import React from 'react';
import { Linking, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { friend, readySummary, renderWithState, summary, FLAGS_ON } from './test-utils';

const mockReferrals = jest.fn();
const mockApplyCode = jest.fn();
let mockAuthed = true;
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => mockAuthed,
    trackEvent: jest.fn(),
    api: {
      ...actual.api,
      cardReferrals: (...a: unknown[]) => mockReferrals(...a),
      applyReferralCode: (...a: unknown[]) => mockApplyCode(...a),
    },
  };
});
import { CardApiError } from '../src/api/client';
import Refer from '../src/screens/refer';
import { CARD_KEYS } from '../src/utils/cardReferral';
import { useStore } from '../src/state/store';

const LINK = 'https://api.swiftloan.ai/dl?ref=SWIFT7K4Q';

/** Shows which screen the store is on and its toast, so a test can see where a tap led and what was said. */
function Probe() {
  const { state } = useStore();
  return <>{React.createElement('Text', { testID: 'where' }, state.screen)}{React.createElement('Text', { testID: 'toast' }, state.toast)}</>;
}

let openURL: jest.SpyInstance;
let share: jest.SpyInstance;
beforeEach(async () => {
  await AsyncStorage.clear();
  mockAuthed = true;
  mockReferrals.mockReset().mockResolvedValue(summary());
  mockApplyCode.mockReset();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
});
afterEach(() => { openURL.mockRestore(); share.mockRestore(); });

describe('UC-RF1 refer and earn', () => {
  it('shows the code and one lit circle out of five, with the server\'s numbers', async () => {
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('SWIFT7K4Q')).toBeTruthy());
    expect(r.getByText('Invite a friend. Earn ₹100 for each friend who gets the card.')).toBeTruthy();
    expect(r.getByText('Get 5 friends to take the novio credit card with your code and we pay you ₹500.')).toBeTruthy();
    expect(r.getByText('Your ₹500 reward')).toBeTruthy();
    expect(r.getByText('Locked')).toBeTruthy();
    expect(r.getAllByTestId('refer-circle-on')).toHaveLength(1);
    expect(r.getAllByTestId('refer-circle-off')).toHaveLength(4);
    for (const step of ['₹100', '₹200', '₹300', '₹400', '₹500']) expect(r.getAllByText(step).length).toBeGreaterThan(0);
    expect(r.getByText('1 of 5')).toBeTruthy();
    expect(r.getByText(/You have earned ₹100 so far\. 4 more friends with a card and we pay you ₹500\./)).toBeTruthy();
    // How it works, built from the same numbers
    expect(r.getByText('You earn ₹100')).toBeTruthy();
    expect(r.getByText('Get ₹500')).toBeTruthy();
    // The newest friend, with the reward
    expect(r.getByText('Ravi K.')).toBeTruthy();
    expect(r.getByText('Card issued on 18 Dec')).toBeTruthy();
    expect(r.getByText('+₹100')).toBeTruthy();
    expect(r.getByText('See all 1')).toBeTruthy();
  });

  it('uses whatever numbers the server sends (never 100 / 5 / 500 of its own)', async () => {
    mockReferrals.mockResolvedValue(summary({
      rules: { rewardPerFriend: 250, friendsPerPayout: 3, friendDays: 45, payoutAmount: 750 },
      progress: { approvedUnpaid: 2, friendsPerPayout: 3, towardNext: 2, friendsToGo: 1, earned: 500, nextPayout: 750, ready: false },
    }));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Your ₹750 reward')).toBeTruthy());
    expect(r.getByText('Invite a friend. Earn ₹250 for each friend who gets the card.')).toBeTruthy();
    expect(r.getAllByTestId('refer-circle-on')).toHaveLength(2);
    expect(r.getAllByTestId('refer-circle-off')).toHaveLength(1);
    expect(r.getByText('2 of 3')).toBeTruthy();
    expect(r.getByText(/You have earned ₹500 so far\. 1 more friend with a card and we pay you ₹750\./)).toBeTruthy();
  });

  it('ready: all circles lit and a pointer to My rewards', async () => {
    mockReferrals.mockResolvedValue(readySummary());
    const r = renderWithState(<><Refer /><Probe /></>);
    await waitFor(() => expect(r.getByText('Ready')).toBeTruthy());
    expect(r.getAllByTestId('refer-circle-on')).toHaveLength(5);
    expect(r.queryByTestId('refer-circle-off')).toBeNull();
    expect(r.getByText('5 of 5')).toBeTruthy();
    expect(r.getByText('Your ₹500 is ready. Open My rewards to get it.')).toBeTruthy();
    fireEvent.press(r.getByText('See my rewards'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('rewards'));
  });

  it('shows only the three newest friends and links to all of them', async () => {
    mockReferrals.mockResolvedValue(summary({
      totals: { friends: 4, approved: 1, paid: 0, inRequest: 0 },
      friends: [
        friend({ id: 'a', name: 'Oldest O.', joinedAt: '2026-12-01T10:00:00.000Z' }),
        friend({ id: 'b', name: 'Sneha P.', status: 'applied', approvedAt: null, joinedAt: '2026-12-20T10:00:00.000Z' }),
        friend({ id: 'c', name: 'Arjun M.', status: 'joined', appliedAt: null, approvedAt: null, joinedAt: '2026-12-22T10:00:00.000Z' }),
        friend({ id: 'd', name: 'Meena S.', status: 'expired', approvedAt: null, joinedAt: '2026-12-15T10:00:00.000Z' }),
      ],
    }));
    const r = renderWithState(<><Refer /><Probe /></>);
    await waitFor(() => expect(r.getByText('Arjun M.')).toBeTruthy());
    expect(r.getByText('Not applied yet')).toBeTruthy();
    expect(r.getByText('Waiting for card')).toBeTruthy();
    expect(r.getByText('Expired')).toBeTruthy();
    expect(r.queryByText('Oldest O.')).toBeNull();
    fireEvent.press(r.getByText('See all 4'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('referstatus'));
  });

  it('blocked: says so, with no code and nothing to share', async () => {
    mockReferrals.mockResolvedValue(summary({ blocked: true, programmeOn: false, code: null, link: null, friends: [], totals: { friends: 0, approved: 0, paid: 0, inRequest: 0 }, progress: { approvedUnpaid: 0, friendsPerPayout: 5, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 500, ready: false } }));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Referrals are not available on your account. Please contact support.')).toBeTruthy());
    expect(r.queryByText('Share on WhatsApp')).toBeNull();
    expect(r.queryByText('YOUR CODE')).toBeNull();
    expect(r.queryByText('Have a referral code?')).toBeNull();
  });

  it('programme off: no code or sharing, but the rewards and friends already earned are still there', async () => {
    mockReferrals.mockResolvedValue(summary({ programmeOn: false, code: null, link: null }));
    const r = renderWithState(<Refer />, { cardFlags: { ...FLAGS_ON, cardReferral: false } });
    await waitFor(() => expect(r.getByText('Referrals are closed for now')).toBeTruthy());
    expect(r.queryByText('Share on WhatsApp')).toBeNull();
    expect(r.queryByText('YOUR CODE')).toBeNull();
    expect(r.queryByText('How it works')).toBeNull();
    expect(r.getByText('Your ₹500 reward')).toBeTruthy();
    expect(r.getByText('See my rewards')).toBeTruthy();
    expect(r.getByText('Ravi K.')).toBeTruthy();
  });

  it('programme off and nothing earned: only the notice', async () => {
    mockReferrals.mockResolvedValue(summary({
      programmeOn: false, code: null, link: null, friends: [], totals: { friends: 0, approved: 0, paid: 0, inRequest: 0 },
      progress: { approvedUnpaid: 0, friendsPerPayout: 5, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 500, ready: false },
    }));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Referrals are closed for now')).toBeTruthy());
    expect(r.queryByText('Your ₹500 reward')).toBeNull();
    expect(r.queryByText('Your friends')).toBeNull();
  });

  it('a failed load can be tried again', async () => {
    mockReferrals.mockRejectedValueOnce(new TypeError('Network request failed'));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Could not load your referrals. Check your connection and try again.')).toBeTruthy());
    fireEvent.press(r.getByText('Try again'));
    await waitFor(() => expect(r.getByText('SWIFT7K4Q')).toBeTruthy());
  });

  it('signed out: asks to log in and calls nothing', async () => {
    mockAuthed = false;
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Log in to refer friends')).toBeTruthy());
    expect(r.getByText('Log in')).toBeTruthy();
    expect(mockReferrals).not.toHaveBeenCalled();
  });
});

describe('UC-RF2 sharing the code', () => {
  it('WhatsApp opens with a text that carries the code, the link and the reward note', async () => {
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Share on WhatsApp')).toBeTruthy());
    fireEvent.press(r.getByText('Share on WhatsApp'));
    await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
    const url = String(openURL.mock.calls[0][0]);
    expect(url.startsWith('whatsapp://send?text=')).toBe(true);
    const text = decodeURIComponent(url.slice('whatsapp://send?text='.length));
    expect(text).toContain('SWIFT7K4Q');
    expect(text).toContain(LINK);
    expect(text).toContain('(I may get a reward from SwiftLoan when you get the card.)');
    expect(share).not.toHaveBeenCalled();
  });

  it('without WhatsApp, the same text goes to the phone\'s share sheet', async () => {
    openURL.mockRejectedValue(new Error('No app can open this'));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Share on WhatsApp')).toBeTruthy());
    fireEvent.press(r.getByText('Share on WhatsApp'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const { message } = share.mock.calls[0][0] as { message: string };
    expect(message).toContain('SWIFT7K4Q');
    expect(message).toContain(LINK);
  });

  it('"More ways to share" opens the share sheet directly', async () => {
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByLabelText('More ways to share')).toBeTruthy());
    fireEvent.press(r.getByLabelText('More ways to share'));
    expect(share).toHaveBeenCalledTimes(1);
    expect((share.mock.calls[0][0] as { message: string }).message).toContain(LINK);
    expect(openURL).not.toHaveBeenCalled();
  });
});

describe('UC-RF3 entering a friend\'s code', () => {
  const canEnter = () => summary({ canEnterCode: true, friends: [], totals: { friends: 0, approved: 0, paid: 0, inRequest: 0 }, progress: { approvedUnpaid: 0, friendsPerPayout: 5, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 500, ready: false } });

  it('saves the code, names the friend and reloads', async () => {
    mockReferrals.mockResolvedValueOnce(canEnter()).mockResolvedValue(summary({ referredBy: { name: 'Ravi K.' } }));
    mockApplyCode.mockResolvedValue({ referrerName: 'Ravi K.' });
    const r = renderWithState(<><Refer /><Probe /></>);
    await waitFor(() => expect(r.getByText('Have a referral code?')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('Enter code'), 'ravi1234');
    fireEvent.press(r.getByText('Apply'));
    await waitFor(() => expect(mockApplyCode).toHaveBeenCalledWith('RAVI1234', 'code'));
    await waitFor(() => expect(r.getByText("You joined with Ravi K.'s code")).toBeTruthy());
    expect(r.getByTestId('toast').props.children).toBe('Referral code from Ravi K. saved');
    expect(r.queryByText('Have a referral code?')).toBeNull();
    expect(mockReferrals).toHaveBeenCalledTimes(2);
  });

  it('a refusal shows the server\'s sentence under the box', async () => {
    mockReferrals.mockResolvedValue(canEnter());
    mockApplyCode.mockRejectedValue(new CardApiError(409, 'You cannot use your own code.', 'own_code'));
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Have a referral code?')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('Enter code'), 'SWIFT7K4Q');
    fireEvent.press(r.getByText('Apply'));
    await waitFor(() => expect(r.getByText('You cannot use your own code.')).toBeTruthy());
    expect(r.getByText('Have a referral code?')).toBeTruthy();
  });

  it('in Hindi, the refusal is said in Hindi (the server answers in English only)', async () => {
    mockReferrals.mockResolvedValue(canEnter());
    mockApplyCode.mockRejectedValue(new CardApiError(400, 'That code is not valid.', 'invalid_code'));
    const r = renderWithState(<Refer />, { cardFlags: FLAGS_ON, lang: 'hi' });
    await waitFor(() => expect(r.getByText('रेफरल कोड है?')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('कोड डालें'), 'NOPE1234');
    fireEvent.press(r.getByText('लगाएं'));
    await waitFor(() => expect(r.getByText('यह कोड सही नहीं है। चेक करके दोबारा कोशिश करें।')).toBeTruthy());
    expect(r.queryByText('That code is not valid.')).toBeNull();
  });

  it('something too short to be a code is not sent', async () => {
    mockReferrals.mockResolvedValue(canEnter());
    const r = renderWithState(<Refer />);
    await waitFor(() => expect(r.getByText('Have a referral code?')).toBeTruthy());
    fireEvent.changeText(r.getByPlaceholderText('Enter code'), 'ab');
    fireEvent.press(r.getByText('Apply'));
    expect(r.getByText('Enter the code your friend sent you.')).toBeTruthy();
    expect(mockApplyCode).not.toHaveBeenCalled();
  });
});

describe('UC-RF4 the code that came with the install link', () => {
  const tick = () => act(async () => { await new Promise<void>(res => setTimeout(() => res(), 0)); });

  it('is saved on the account as soon as someone is signed in, with a short note', async () => {
    await AsyncStorage.setItem(CARD_KEYS.pendingCode, 'SWIFT7K4Q');
    mockApplyCode.mockResolvedValue({ referrerName: 'Ravi K.' });
    const r = renderWithState(<Probe />, { authUser: { id: 'u1' } });
    await waitFor(() => expect(mockApplyCode).toHaveBeenCalledWith('SWIFT7K4Q', 'link'));
    await waitFor(() => expect(r.getByTestId('toast').props.children).toBe('Referral code from Ravi K. saved'));
    expect(await AsyncStorage.getItem(CARD_KEYS.pendingCode)).toBeNull();
  });

  it('a refusal drops it without a word', async () => {
    await AsyncStorage.setItem(CARD_KEYS.pendingCode, 'SWIFT7K4Q');
    mockApplyCode.mockRejectedValue(new CardApiError(409, 'Your account is too old for a referral code.', 'account_too_old'));
    const r = renderWithState(<Probe />, { authUser: { id: 'u1' } });
    await waitFor(() => expect(mockApplyCode).toHaveBeenCalled());
    await waitFor(async () => expect(await AsyncStorage.getItem(CARD_KEYS.pendingCode)).toBeNull());
    expect(r.getByTestId('toast').props.children).toBe('');
  });

  it('no connection keeps it for the next sign-in; signed out sends nothing', async () => {
    await AsyncStorage.setItem(CARD_KEYS.pendingCode, 'SWIFT7K4Q');
    const out = renderWithState(<Probe />, {});
    await tick();
    expect(mockApplyCode).not.toHaveBeenCalled();
    out.unmount();

    mockApplyCode.mockRejectedValue(new TypeError('Network request failed'));
    renderWithState(<Probe />, { authUser: { id: 'u1' } });
    await waitFor(() => expect(mockApplyCode).toHaveBeenCalledTimes(1));
    await tick();
    expect(await AsyncStorage.getItem(CARD_KEYS.pendingCode)).toBe('SWIFT7K4Q');
  });
});
