import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./leads', () => ({ apiBase: () => 'http://api.test' }));

import { FEATURES_OFF, fetchFeatures, parseFeatures, resetFeaturesCache } from './features';
import { fetchAltOffersEnabled } from './altOffers';
import { fetchSupportPhone } from './supportContact';

vi.mock('./session', () => ({ authFetch: vi.fn() }));

beforeEach(() => resetFeaturesCache());
afterEach(() => vi.unstubAllGlobals());

describe('parseFeatures', () => {
  it('reads every flag the website uses', () => {
    expect(
      parseFeatures({
        altOffers: true,
        supportPhone: { display: '+91 80654 81266', tel: '+918065481266' },
        cardOffer: true,
        cardPopup: true,
        cardPopupEveryDays: 3,
        cardReferral: true,
      }),
    ).toEqual({ altOffers: true, supportPhone: { display: '+91 80654 81266', tel: '+918065481266' }, cardOffer: true, cardReferral: true });
  });
  it('an older server (no card keys) means the card is off', () => {
    expect(parseFeatures({ altOffers: true, supportPhone: null })).toEqual({ ...FEATURES_OFF, altOffers: true });
  });
  it('only a real `true` switches something on', () => {
    expect(parseFeatures({ cardOffer: 'true', cardReferral: 1, altOffers: 'yes' })).toEqual(FEATURES_OFF);
    expect(parseFeatures(null)).toEqual(FEATURES_OFF);
  });
  it('referral is never on while the card offer is off', () => {
    expect(parseFeatures({ cardOffer: false, cardReferral: true }).cardReferral).toBe(false);
  });
});

describe('fetchFeatures', () => {
  it('asks the server ONCE per page load, however many readers there are', async () => {
    const f = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { altOffers: true, cardOffer: true, cardReferral: false, supportPhone: { display: '+91 1', tel: '+911' } } }),
    });
    vi.stubGlobal('fetch', f);
    const [features, alt, phone] = await Promise.all([fetchFeatures(), fetchAltOffersEnabled(), fetchSupportPhone()]);
    expect(features.cardOffer).toBe(true);
    expect(features.cardReferral).toBe(false);
    expect(alt).toBe(true);
    expect(phone).toEqual({ display: '+91 1', tel: '+911' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith('http://api.test/api/config/features');
  });
  it.each([
    ['a non-2xx response', () => vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) })],
    ['a network error', () => vi.fn().mockRejectedValue(new Error('down'))],
    ['an unparseable body', () => vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error('bad'); } })],
  ])('everything is off on %s', async (_n, make) => {
    vi.stubGlobal('fetch', make());
    expect(await fetchFeatures()).toEqual(FEATURES_OFF);
  });
});
