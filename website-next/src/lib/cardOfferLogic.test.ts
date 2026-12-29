import { describe, expect, it } from 'vitest';
import {
  BANNER_DISMISS_MS,
  appInstallUrl,
  cardClickUrl,
  cardOfferUrl,
  cardPageHref,
  countUpValue,
  isDismissed,
  parseCardRewards,
  partnerUrlFrom,
  placementFromSearch,
  rememberDismissed,
  rupees,
} from './cardOfferLogic';

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}
const brokenStore = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); },
};

describe('links', () => {
  it('builds the API addresses, with or without a trailing slash on the base', () => {
    expect(cardClickUrl('http://api.test')).toBe('http://api.test/api/card/click');
    expect(cardClickUrl('http://api.test/')).toBe('http://api.test/api/card/click');
    expect(cardOfferUrl('http://api.test')).toBe('http://api.test/api/card/offer');
  });
  it('sends "Get the app" to the server install link with the card referral campaign', () => {
    expect(appInstallUrl('https://api.swiftloan.ai')).toBe('https://api.swiftloan.ai/dl?campaign=card_referral');
    expect(appInstallUrl('https://api.swiftloan.ai//')).toBe('https://api.swiftloan.ai/dl?campaign=card_referral');
  });
  it('the card page link remembers which advertisement was tapped', () => {
    expect(cardPageHref()).toBe('/card');
    expect(cardPageHref('web_strip')).toBe('/card?from=web_strip');
    expect(cardPageHref('web_banner')).toBe('/card?from=web_banner');
    expect(cardPageHref('web_account')).toBe('/card?from=web_account');
    expect(cardPageHref('web_card_page')).toBe('/card');
  });
});

describe('placementFromSearch', () => {
  it('reports the advertisement the visitor came from', () => {
    expect(placementFromSearch('?from=web_strip')).toBe('web_strip');
    expect(placementFromSearch('?x=1&from=web_account')).toBe('web_account');
  });
  it('falls back to the card page for nothing, or anything it does not know', () => {
    expect(placementFromSearch('')).toBe('web_card_page');
    expect(placementFromSearch(null)).toBe('web_card_page');
    expect(placementFromSearch('?from=popup')).toBe('web_card_page');
    expect(placementFromSearch('?from=<script>')).toBe('web_card_page');
  });
});

describe('partnerUrlFrom', () => {
  it('takes a web address from the click answer', () => {
    expect(partnerUrlFrom({ success: true, data: { url: 'https://novio.example/apply?x=1' } })).toBe('https://novio.example/apply?x=1');
  });
  it.each([
    ['no body', null],
    ['no url', { data: {} }],
    ['an empty url', { data: { url: '' } }],
    ['not a string', { data: { url: 42 } }],
    ['not an address', { data: { url: 'novio' } }],
    ['a script address', { data: { url: 'javascript:alert(1)' } }],
    ['a data address', { data: { url: 'data:text/html,hi' } }],
  ])('refuses %s', (_n, body) => {
    expect(partnerUrlFrom(body)).toBeNull();
  });
});

describe('parseCardRewards', () => {
  it('reads the three numbers the server sends (whole rupees, never converted)', () => {
    expect(parseCardRewards({ cardOffer: true, rewardPerFriend: 100, friendsPerPayout: 5, payoutAmount: 500 })).toEqual({
      rewardPerFriend: 100,
      friendsPerPayout: 5,
      payoutAmount: 500,
    });
  });
  it('gives nothing when any number is missing, zero or not a number: no made-up figure is shown', () => {
    expect(parseCardRewards({ rewardPerFriend: 100, friendsPerPayout: 5 })).toBeNull();
    expect(parseCardRewards({ rewardPerFriend: 0, friendsPerPayout: 5, payoutAmount: 500 })).toBeNull();
    expect(parseCardRewards({ rewardPerFriend: '100', friendsPerPayout: 5, payoutAmount: 500 })).toBeNull();
    expect(parseCardRewards(null)).toBeNull();
  });
});

describe('numbers', () => {
  it('groups rupees the Indian way', () => {
    expect(rupees(23000)).toBe('23,000');
    expect(rupees(500)).toBe('500');
    expect(rupees(4490000)).toBe('44,90,000');
  });
  it('counts up from 0 to the target and never past it', () => {
    expect(countUpValue(23000, 0, 1800)).toBe(0);
    expect(countUpValue(23000, 1800, 1800)).toBe(23000);
    expect(countUpValue(23000, 5000, 1800)).toBe(23000);
    expect(countUpValue(23000, -10, 1800)).toBe(0);
    expect(countUpValue(23000, 100, 0)).toBe(23000);
    const mid = countUpValue(23000, 900, 1800);
    expect(mid).toBeGreaterThan(11500); // eased: past half way at half time
    expect(mid).toBeLessThan(23000);
  });
});

describe('remembering a closed advertisement', () => {
  const NOW = 1_800_000_000_000;

  it('is not closed until it is closed', () => {
    expect(isDismissed(memoryStore(), 'k', NOW)).toBe(false);
  });
  it('a session close counts for as long as the storage keeps it', () => {
    const s = memoryStore();
    rememberDismissed(s, 'k', NOW);
    expect(isDismissed(s, 'k', NOW + 1)).toBe(true);
    expect(isDismissed(s, 'k', NOW + 10 * BANNER_DISMISS_MS)).toBe(true);
    expect(isDismissed(s, 'other', NOW + 1)).toBe(false);
  });
  it('a 24-hour close ends after 24 hours, and the old mark is cleared', () => {
    const s = memoryStore();
    rememberDismissed(s, 'k', NOW);
    expect(isDismissed(s, 'k', NOW + BANNER_DISMISS_MS - 1, BANNER_DISMISS_MS)).toBe(true);
    expect(isDismissed(s, 'k', NOW + BANNER_DISMISS_MS, BANNER_DISMISS_MS)).toBe(false);
    expect(s.data.has('k')).toBe(false);
  });
  it('ignores a stored value it cannot trust', () => {
    expect(isDismissed(memoryStore({ k: 'yes' }), 'k', NOW)).toBe(false);
    expect(isDismissed(memoryStore({ k: '0' }), 'k', NOW)).toBe(false);
    expect(isDismissed(memoryStore({ k: String(NOW + 60_000) }), 'k', NOW, BANNER_DISMISS_MS)).toBe(false); // a clock set forward
  });
  it('never throws when storage is missing or blocked', () => {
    expect(() => rememberDismissed(null, 'k', NOW)).not.toThrow();
    expect(() => rememberDismissed(brokenStore, 'k', NOW)).not.toThrow();
    expect(isDismissed(null, 'k', NOW)).toBe(false);
    expect(isDismissed(brokenStore, 'k', NOW)).toBe(false);
  });
});
