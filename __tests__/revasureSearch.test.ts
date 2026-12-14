import { REVASURE_MAX_POLL_MS, revasureStillSearching, shouldPollRevasure } from '../src/utils/revasureSearch';

describe('Revasure background search (My Offers keeps checking while it runs)', () => {
  it('reads the server state', () => {
    expect(revasureStillSearching({ revasureOffers: { state: 'searching' } })).toBe(true);
    expect(revasureStillSearching({ revasureOffers: { state: 'done' } })).toBe(false);
    expect(revasureStillSearching({ revasureOffers: { state: 'off' } })).toBe(false);
    expect(revasureStillSearching({})).toBe(false);
    expect(revasureStillSearching(null)).toBe(false);
  });

  it('stops checking after the time limit even if the server still says searching', () => {
    const res = { revasureOffers: { state: 'searching' } };
    expect(shouldPollRevasure(res, 0, 10_000)).toBe(true);
    expect(shouldPollRevasure(res, 0, REVASURE_MAX_POLL_MS + 1)).toBe(false);
    expect(shouldPollRevasure({ revasureOffers: { state: 'none' } }, 0, 10_000)).toBe(false);
  });
});
