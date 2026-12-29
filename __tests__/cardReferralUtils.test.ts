// The small rules behind the card offer and card referrals (src/utils/cardReferral.ts) and the switches
// read from /config/features.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  applyPendingReferralCode, bannerHidden, CARD_KEYS, cleanReferralCode, clearPendingReferralCode, fillText, firstNameOf,
  isValidUpiId, loadPendingReferralCode, popupDue, referralErrorText, referralShareText, savePendingReferralCode, shortDate, whatsappUrl,
} from '../src/utils/cardReferral';
import { readCardFlags, CardApiError } from '../src/api/client';
import { STR } from '../src/i18n/strings';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

beforeEach(async () => { await AsyncStorage.clear(); });

describe('the referral code that comes with an install link', () => {
  it('keeps only something shaped like a code', async () => {
    expect(cleanReferralCode(' swift7k4q ')).toBe('SWIFT7K4Q');
    expect(cleanReferralCode('ab')).toBeNull();
    expect(cleanReferralCode(null)).toBeNull();
    expect(cleanReferralCode('X'.repeat(40))).toBeNull();
    expect(await savePendingReferralCode('')).toBe(false);
    expect(await savePendingReferralCode('swift7k4q')).toBe(true);
    expect(await AsyncStorage.getItem(CARD_KEYS.pendingCode)).toBe('SWIFT7K4Q');
    expect(await loadPendingReferralCode()).toBe('SWIFT7K4Q');
  });

  it('nothing saved: the server is not called', async () => {
    const apply = jest.fn();
    expect(await applyPendingReferralCode(apply)).toEqual({ outcome: 'none' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('saved on the account: sent as a link code, then forgotten, and the friend is named', async () => {
    await savePendingReferralCode('SWIFT7K4Q');
    const apply = jest.fn().mockResolvedValue({ referrerName: 'Ravi K.' });
    expect(await applyPendingReferralCode(apply)).toEqual({ outcome: 'applied', referrerName: 'Ravi K.' });
    expect(apply).toHaveBeenCalledWith('SWIFT7K4Q', 'link');
    expect(await loadPendingReferralCode()).toBeNull();
  });

  it('refused by the server: dropped without a word', async () => {
    await savePendingReferralCode('SWIFT7K4Q');
    const apply = jest.fn().mockRejectedValue(new CardApiError(409, 'You cannot use your own code.', 'own_code'));
    expect(await applyPendingReferralCode(apply)).toEqual({ outcome: 'refused' });
    expect(await loadPendingReferralCode()).toBeNull();
  });

  it('never reached the server (or the server itself failed): kept for the next login', async () => {
    await savePendingReferralCode('SWIFT7K4Q');
    expect(await applyPendingReferralCode(jest.fn().mockRejectedValue(new TypeError('Network request failed')))).toEqual({ outcome: 'kept' });
    expect(await loadPendingReferralCode()).toBe('SWIFT7K4Q');
    expect(await applyPendingReferralCode(jest.fn().mockRejectedValue(new CardApiError(503, 'Service unavailable', null)))).toEqual({ outcome: 'kept' });
    expect(await loadPendingReferralCode()).toBe('SWIFT7K4Q');
    await clearPendingReferralCode();
    expect(await loadPendingReferralCode()).toBeNull();
  });

  it('two sign-in moments at once send the code only once', async () => {
    await savePendingReferralCode('SWIFT7K4Q');
    const apply = jest.fn().mockResolvedValue({ referrerName: 'Ravi K.' });
    const [a, b] = await Promise.all([applyPendingReferralCode(apply), applyPendingReferralCode(apply)]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect([a.outcome, b.outcome].sort()).toEqual(['applied', 'none']);
  });
});

describe('when the banner and the pop-up may show', () => {
  const now = Date.UTC(2026, 11, 28, 10);
  it('the banner stays hidden for 24 hours after its X', () => {
    expect(bannerHidden(null, now)).toBe(false);
    expect(bannerHidden(now - HOUR, now)).toBe(true);
    expect(bannerHidden(now - 23 * HOUR, now)).toBe(true);
    expect(bannerHidden(now - 25 * HOUR, now)).toBe(false);
  });
  it('the pop-up shows at most once in the server\'s number of days', () => {
    expect(popupDue(null, 7, now)).toBe(true);
    expect(popupDue(now - 6 * DAY, 7, now)).toBe(false);
    expect(popupDue(now - 7 * DAY, 7, now)).toBe(true);
    expect(popupDue(now - 2 * DAY, 1, now)).toBe(true);
    expect(popupDue(now - HOUR, Number.NaN, now)).toBe(false); // an unreadable setting falls back to 7 days
  });
});

describe('the card switches from /config/features', () => {
  it('missing keys mean off, and 7 days', () => {
    expect(readCardFlags(undefined)).toEqual({ cardOffer: false, cardPopup: false, cardPopupEveryDays: 7, cardReferral: false });
    expect(readCardFlags({ altOffers: true })).toEqual({ cardOffer: false, cardPopup: false, cardPopupEveryDays: 7, cardReferral: false });
  });
  it('reads the four keys', () => {
    expect(readCardFlags({ cardOffer: true, cardPopup: true, cardPopupEveryDays: 3, cardReferral: true }))
      .toEqual({ cardOffer: true, cardPopup: true, cardPopupEveryDays: 3, cardReferral: true });
  });
  it('with the offer off, nothing else is on', () => {
    expect(readCardFlags({ cardOffer: false, cardPopup: true, cardReferral: true }))
      .toEqual({ cardOffer: false, cardPopup: false, cardPopupEveryDays: 7, cardReferral: false });
  });
});

describe('UPI ID', () => {
  it.each(['ravi@upi', 'ravi.kumar-1@okhdfcbank', '9876543210@ybl'])('accepts %s', (v) => expect(isValidUpiId(v)).toBe(true));
  it.each(['', 'ravi', 'r@upi', 'ravi@', 'ravi@1bank', 'ra vi@upi', 'ravi@@upi'])('refuses "%s"', (v) => expect(isValidUpiId(v)).toBe(false));
});

describe('texts', () => {
  it('fills the named places and leaves unknown ones alone', () => {
    expect(fillText('Hi {name}, {n} left {x}', { name: 'Ravi', n: 3 })).toBe('Hi Ravi, 3 left {x}');
  });
  it.each(['en', 'hi', 'te'])('the %s share text carries the code, the link and the reward note', (lang) => {
    const text = referralShareText(STR[lang].rfShareText, 'SWIFT7K4Q', 'https://api.swiftloan.ai/dl?ref=SWIFT7K4Q');
    expect(text).toContain('SWIFT7K4Q');
    expect(text).toContain('https://api.swiftloan.ai/dl?ref=SWIFT7K4Q');
    expect(text).toContain('SwiftLoan');
    expect(text).not.toMatch(/\{\w+\}/);
    expect(whatsappUrl(text)).toBe(`whatsapp://send?text=${encodeURIComponent(text)}`);
  });
  it('the English share text says the sender may get a reward, and promises nothing', () => {
    expect(STR.en.rfShareText).toContain('(I may get a reward from SwiftLoan when you get the card.)');
    expect(STR.en.rfShareText).not.toMatch(/guarantee|easy money|earn money/i);
  });
  it('names and dates', () => {
    expect(firstNameOf('Ravi K.')).toBe('Ravi');
    expect(shortDate('2026-12-18T10:00:00.000Z')).toBe('18 Dec');
    expect(shortDate(null)).toBe('');
    expect(shortDate('nonsense')).toBe('');
  });
  it('a refusal: the server\'s sentence in English, the app\'s own by code in Hindi and Telugu', () => {
    const e = new CardApiError(409, 'You cannot use your own code.', 'own_code');
    expect(referralErrorText(e, 'fallback', STR.en, 'en')).toBe('You cannot use your own code.');
    expect(referralErrorText(e, 'fallback', STR.hi, 'hi')).toBe(STR.hi.rfRefOwn);
    expect(referralErrorText(e, 'fallback', STR.te, 'te')).toBe(STR.te.rfRefOwn);
    expect(referralErrorText(new CardApiError(400, 'x', 'something_new'), 'fallback', STR.hi, 'hi')).toBe('fallback');
    expect(referralErrorText(new TypeError('Network request failed'), 'fallback', STR.en, 'en')).toBe('fallback');
  });
  it('the Telugu copy never uses the word the owner ruled out', () => {
    for (const [key, value] of Object.entries(STR.te)) {
      if (/^(cd|rf)[A-Z]/.test(key)) expect(value).not.toContain('మొదలుపెడదాం');
    }
  });
  it('the slogan is novio\'s own words in every language', () => {
    for (const lang of ['en', 'hi', 'te']) expect(STR[lang].cdSlogan).toBe('Fixed Deposit banao, Credit Card le jao!');
  });
});
