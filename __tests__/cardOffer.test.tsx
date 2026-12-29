// The partner credit card offer: the Home banner, the pop-up and the card screen.
import React from 'react';
import { Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { FLAGS_ON, renderWithState } from './test-utils';

const mockOffer = jest.fn();
const mockClick = jest.fn();
const mockTrack = jest.fn();
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => true, // the store sends a signed-out person to the login on every navigation
    trackEvent: (...a: unknown[]) => mockTrack(...a),
    api: {
      ...actual.api,
      cardOffer: (...a: unknown[]) => mockOffer(...a),
      cardClick: (...a: unknown[]) => mockClick(...a),
    },
  };
});
import { CardApiError } from '../src/api/client';
import { CardOfferBanner } from '../src/components/card/CardOfferBanner';
import { CardOfferPopup } from '../src/components/card/CardOfferPopup';
import CardOffer from '../src/screens/cardoffer';
import Home from '../src/screens/home';
import { CARD_KEYS } from '../src/utils/cardReferral';
import { useStore } from '../src/state/store';

const OFFER = { ...FLAGS_ON, rewardPerFriend: 100, friendsPerPayout: 5, payoutAmount: 500 };
const FLAGS_OFF = { cardOffer: false, cardPopup: false, cardPopupEveryDays: 7, cardReferral: false };
const tick = () => act(async () => { await new Promise<void>(r => setTimeout(() => r(), 0)); });

/** Shows which screen the store is on, so a test can see where a tap led. */
function Where() {
  const { state } = useStore();
  return <>{React.createElement('Text', { testID: 'where' }, state.screen)}</>;
}

let openURL: jest.SpyInstance;
beforeEach(async () => {
  await AsyncStorage.clear();
  mockOffer.mockReset().mockResolvedValue(OFFER);
  mockClick.mockReset().mockResolvedValue({ url: 'https://novio.example/apply?c=abc' });
  mockTrack.mockReset();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(() => { openURL.mockRestore(); });

describe('UC-CD1 the card banner on Home', () => {
  it('is not drawn while the offer is switched off', async () => {
    const r = renderWithState(<CardOfferBanner />, { cardFlags: FLAGS_OFF });
    await tick();
    expect(r.queryByText('Apply now')).toBeNull();
    expect(r.queryByText('AD · NOVIO CREDIT CARD')).toBeNull();
  });

  it('shows the advertisement, with novio\'s slogan and the features line, when the offer is on', async () => {
    const r = renderWithState(<CardOfferBanner />);
    await waitFor(() => expect(r.getByText('Apply now')).toBeTruthy());
    expect(r.getByText('AD · NOVIO CREDIT CARD')).toBeTruthy();
    expect(r.getByText('Fixed Deposit banao, Credit Card le jao!')).toBeTruthy();
    expect(r.getByText(/No CIBIL .* Lifetime free .* FD from ₹2,000/)).toBeTruthy();
    expect(r.getByLabelText('novio DCB Bank RuPay Select credit card')).toBeTruthy();
  });

  it('opens the card screen when tapped', async () => {
    const r = renderWithState(<><CardOfferBanner /><Where /></>);
    await waitFor(() => expect(r.getByText('Apply now')).toBeTruthy());
    fireEvent.press(r.getByLabelText('Advertisement: novio credit card. See the card.'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('cardoffer'));
  });

  it('the X hides it and it stays hidden for the day', async () => {
    const r = renderWithState(<CardOfferBanner />);
    await waitFor(() => expect(r.getByText('Apply now')).toBeTruthy());
    fireEvent.press(r.getByLabelText('Close advertisement'));
    expect(r.queryByText('Apply now')).toBeNull();
    await waitFor(async () => expect(Number(await AsyncStorage.getItem(CARD_KEYS.bannerClosedAt))).toBeGreaterThan(0));
    r.unmount();

    const again = renderWithState(<CardOfferBanner />);
    await tick();
    expect(again.queryByText('Apply now')).toBeNull();
  });

  it('comes back once 24 hours have passed', async () => {
    await AsyncStorage.setItem(CARD_KEYS.bannerClosedAt, String(Date.now() - 25 * 60 * 60 * 1000));
    const r = renderWithState(<CardOfferBanner />);
    await waitFor(() => expect(r.getByText('Apply now')).toBeTruthy());
  });

  it('Home draws it above the featured offers only when the switch is on', async () => {
    const on = renderWithState(<Home />);
    await waitFor(() => expect(on.getByText('AD · NOVIO CREDIT CARD')).toBeTruthy());
    on.unmount();
    const off = renderWithState(<Home />, { cardFlags: FLAGS_OFF });
    await tick();
    expect(off.queryByText('AD · NOVIO CREDIT CARD')).toBeNull();
  });
});

describe('UC-CD2 the card pop-up', () => {
  const signedInOnHome = { cardFlags: FLAGS_ON, screen: 'home' as const, authUser: { id: 'u1' } };
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });
  const wait = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };

  it('appears two seconds after Home, for a signed-in person, and is remembered', async () => {
    const r = renderWithState(<><CardOfferPopup /><Where /></>, signedInOnHome);
    await wait(1500);
    expect(r.queryByText('See the card')).toBeNull();
    await wait(600);
    await waitFor(() => expect(r.getByText('See the card')).toBeTruthy());
    expect(r.getByText('SWIFTLOAN × NOVIO')).toBeTruthy();
    expect(Number(await AsyncStorage.getItem(CARD_KEYS.popupAt))).toBeGreaterThan(0);

    fireEvent.press(r.getByText('See the card'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('cardoffer'));
    expect(r.queryByText('See the card')).toBeNull();
  });

  it('"Maybe later" closes it, and it does not come back inside the server\'s number of days', async () => {
    const r = renderWithState(<CardOfferPopup />, signedInOnHome);
    await wait(2100);
    await waitFor(() => expect(r.getByText('Maybe later')).toBeTruthy());
    fireEvent.press(r.getByText('Maybe later'));
    expect(r.queryByText('See the card')).toBeNull();
    r.unmount();

    const again = renderWithState(<CardOfferPopup />, signedInOnHome);
    await wait(2500);
    await wait(10);
    expect(again.queryByText('See the card')).toBeNull();
  });

  it.each([
    ['the pop-up switch is off', { ...signedInOnHome, cardFlags: { ...FLAGS_ON, cardPopup: false } }],
    ['nobody is signed in', { cardFlags: FLAGS_ON, screen: 'home' as const, authUser: null }],
    ['another screen is up', { ...signedInOnHome, screen: 'profile' as const }],
    ['the support sheet is open', { ...signedInOnHome, supportOpen: true }],
  ])('stays away when %s', async (_why, patch) => {
    const r = renderWithState(<CardOfferPopup />, patch);
    await wait(2500);
    await wait(10);
    expect(r.queryByText('See the card')).toBeNull();
    expect(await AsyncStorage.getItem(CARD_KEYS.popupAt)).toBeNull();
  });
});

describe('UC-CD3 the card screen', () => {
  it('shows every section of the offer, with the disclosure', async () => {
    const r = renderWithState(<CardOffer />);
    await waitFor(() => expect(r.getByText('REWARDS')).toBeTruthy());
    for (const heading of ['PREMIUM UPGRADE', 'CREDIT SCORE', 'FIXED DEPOSIT', 'HOW IT WORKS']) expect(r.getByText(heading)).toBeTruthy();
    expect(r.getByText('LIFETIME FREE FD BACKED RUPAY CREDIT CARD')).toBeTruthy();
    expect(r.getByText(/Save ₹23,000\s+on daily spends/)).toBeTruthy();
    expect(r.getByText('Start with only ₹2,000 FD')).toBeTruthy();
    expect(r.getByLabelText('Amazon: save ₹12,000 a year on shopping')).toBeTruthy();
    expect(r.getAllByText('novio coins')).toHaveLength(3);
    expect(r.getByText('Airport lounge access')).toBeTruthy();
    expect(r.getByLabelText('Credit score gauge moving from 500 up to 750')).toBeTruthy();
    expect(r.getByText('Fixed deposit interest rate')).toBeTruthy();
    expect(r.getByText('Finish video KYC')).toBeTruthy();
    expect(r.getByText('44,90,000+')).toBeTruthy();
    expect(r.getByText('Brought to you by SwiftLoan')).toBeTruthy();
    expect(r.getByText(/Card issued by DCB Bank and offered by novio \(Credilio\)\..*SwiftLoan shows you this offer and may earn a commission\./)).toBeTruthy();
    expect(r.getByText('Apply on novio')).toBeTruthy();
    expect(r.getByText('Not now')).toBeTruthy();
    expect(mockTrack.mock.calls.filter(c => c[1] === 'card_offer_viewed')).toHaveLength(1);
  });

  it('Apply records the tap and opens novio\'s page in the browser', async () => {
    const r = renderWithState(<CardOffer />);
    await waitFor(() => expect(r.getByText('Apply on novio')).toBeTruthy());
    fireEvent.press(r.getByText('Apply on novio'));
    await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://novio.example/apply?c=abc'));
    expect(mockClick).toHaveBeenCalledTimes(1);
    expect(mockClick).toHaveBeenCalledWith('card_screen');
    expect(mockTrack.mock.calls.some(c => c[1] === 'card_offer_apply_tapped')).toBe(true);
    await waitFor(() => expect(r.getByText('Apply on novio')).toBeTruthy()); // no longer busy
  });

  it('a refused Apply shows the server\'s sentence and opens nothing', async () => {
    mockClick.mockRejectedValue(new CardApiError(404, 'The card offer is not available right now.', null));
    const r = renderWithState(<CardOffer />);
    await waitFor(() => expect(r.getByText('Apply on novio')).toBeTruthy());
    fireEvent.press(r.getByText('Apply on novio'));
    await waitFor(() => expect(r.getByText('The card offer is not available right now.')).toBeTruthy());
    expect(openURL).not.toHaveBeenCalled();
  });

  it('no connection: the app\'s own message', async () => {
    mockClick.mockRejectedValue(new TypeError('Network request failed'));
    const r = renderWithState(<CardOffer />);
    await waitFor(() => expect(r.getByText('Apply on novio')).toBeTruthy());
    fireEvent.press(r.getByText('Apply on novio'));
    await waitFor(() => expect(r.getByText('Could not open the card page. Please try again.')).toBeTruthy());
  });

  it('with referrals on, "Refer and earn" shows the server\'s reward and opens the referral screen', async () => {
    mockOffer.mockResolvedValue({ ...OFFER, rewardPerFriend: 150 });
    const r = renderWithState(<><CardOffer /><Where /></>);
    await waitFor(() => expect(r.getByText('Refer and earn ₹150')).toBeTruthy());
    fireEvent.press(r.getByLabelText('Refer and earn ₹150'));
    await waitFor(() => expect(r.getByTestId('where').props.children).toBe('refer'));
  });

  it('with referrals off, there is no referral teaser', async () => {
    mockOffer.mockResolvedValue({ ...OFFER, cardReferral: false });
    const r = renderWithState(<CardOffer />, { cardFlags: { ...FLAGS_ON, cardReferral: false } });
    await waitFor(() => expect(r.getByText('REWARDS')).toBeTruthy());
    await tick();
    expect(r.queryByText(/Refer and earn/)).toBeNull();
  });

  it('with the offer switched off, it says so instead of advertising', async () => {
    const r = renderWithState(<CardOffer />, { cardFlags: FLAGS_OFF });
    await waitFor(() => expect(r.getByText('This offer is not available right now')).toBeTruthy());
    expect(r.queryByText('Apply on novio')).toBeNull();
  });
});
