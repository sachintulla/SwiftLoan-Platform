// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./leads', () => ({ apiBase: () => 'http://api.test' }));
const session = vi.hoisted(() => ({
  token: null as string | null,
  refreshed: null as string | null,
  authFetch: vi.fn(),
  refreshSession: vi.fn(),
}));
vi.mock('./session', () => ({
  getAccessToken: () => session.token,
  refreshSession: (...a: unknown[]) => session.refreshSession(...a),
  authFetch: (...a: unknown[]) => session.authFetch(...a),
}));

import { fetchCardRewards, openCardOffer, resetCardRewardsCache } from './cardOffer';

const PARTNER = 'https://novio.example/apply?click=abc';

function fakeTab() {
  return { closed: false, opener: {} as unknown, location: { href: 'about:blank' }, close: vi.fn() };
}

describe('openCardOffer', () => {
  let assign: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    session.token = null;
    session.authFetch.mockReset();
    session.refreshSession.mockReset().mockResolvedValue(null);
    assign = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, search: '' } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('signed out: opens a blank tab at once, posts the click as the website, then sends the tab to the partner', async () => {
    const tab = fakeTab();
    const open = vi.fn().mockReturnValue(tab);
    vi.stubGlobal('open', open);
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { url: PARTNER } }) });
    vi.stubGlobal('fetch', f);

    const pending = openCardOffer('web_card_page');
    // The tab is opened before anything is awaited (otherwise the browser blocks it as a pop-up).
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(f).not.toHaveBeenCalled();

    expect(await pending).toEqual({ ok: true, where: 'new_tab' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('http://api.test/api/card/click');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ placement: 'web_card_page' });
    expect(init.headers['X-SwiftLoan-Surface']).toBe('website');
    expect(init.headers.Authorization).toBeUndefined();
    expect(tab.location.href).toBe(PARTNER);
    expect(tab.opener).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(session.authFetch).not.toHaveBeenCalled();
  });

  it('signed in: the click goes through authFetch (which carries the token and the website header)', async () => {
    session.token = 'tok';
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab));
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    session.authFetch.mockResolvedValue({ success: true, data: { url: PARTNER } });

    expect(await openCardOffer('web_banner')).toEqual({ ok: true, where: 'new_tab' });
    expect(session.authFetch).toHaveBeenCalledWith('/api/card/click', { method: 'POST', body: JSON.stringify({ placement: 'web_banner' }) });
    expect(session.refreshSession).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
    expect(tab.location.href).toBe(PARTNER);
  });

  it('a returning visitor with only the sign-in cookie is signed in first, so the click is theirs', async () => {
    session.refreshSession.mockResolvedValue('fresh');
    vi.stubGlobal('open', vi.fn().mockReturnValue(fakeTab()));
    session.authFetch.mockResolvedValue({ data: { url: PARTNER } });
    expect((await openCardOffer('web_strip')).ok).toBe(true);
    expect(session.authFetch).toHaveBeenCalledTimes(1);
  });

  it('no tab could be opened (pop-ups blocked): this tab goes to the partner instead', async () => {
    vi.stubGlobal('open', vi.fn().mockReturnValue(null));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { url: PARTNER } }) }));
    expect(await openCardOffer('web_card_page')).toEqual({ ok: true, where: 'same_tab' });
    expect(assign).toHaveBeenCalledWith(PARTNER);
  });

  it.each([
    ['the offer is off (404)', () => vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ success: false }) })],
    ['the network fails', () => vi.fn().mockRejectedValue(new Error('down'))],
    ['the answer has no address', () => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {} }) })],
    ['the address is not a web address', () => vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { url: 'javascript:alert(1)' } }) })],
  ])('when %s: the blank tab is closed, nothing navigates, and the caller is told', async (_n, make) => {
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab));
    vi.stubGlobal('fetch', make());
    expect(await openCardOffer('web_card_page')).toEqual({ ok: false });
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe('about:blank');
    expect(assign).not.toHaveBeenCalled();
  });

  it('signed in and the server refuses: same failure path', async () => {
    session.token = 'tok';
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab));
    session.authFetch.mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
    expect(await openCardOffer('web_card_page')).toEqual({ ok: false });
    expect(tab.close).toHaveBeenCalled();
  });
});

describe('fetchCardRewards', () => {
  beforeEach(() => resetCardRewardsCache());
  afterEach(() => vi.unstubAllGlobals());

  it('reads the reward numbers from GET /api/card/offer, once', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { rewardPerFriend: 100, friendsPerPayout: 5, payoutAmount: 500 } }) });
    vi.stubGlobal('fetch', f);
    expect(await fetchCardRewards()).toEqual({ rewardPerFriend: 100, friendsPerPayout: 5, payoutAmount: 500 });
    await fetchCardRewards();
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe('http://api.test/api/card/offer');
  });
  it('gives nothing on a failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(await fetchCardRewards()).toBeNull();
  });
});
