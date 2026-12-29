import {
  extractLinkTarget,
  parseLinkUrl,
  resolveLinkTarget,
  webLinkToAppLink,
  parseInboxResponse,
  LINKABLE_SCREENS,
} from '../src/analytics/upshotLinks';
import { resolveScreenName, SCREEN_NAMES } from '../src/state/store';

describe('extractLinkTarget', () => {
  it('reads flat key-value pairs', () => {
    expect(extractLinkTarget({ screen: 'offers', deeplink: 'swiftloan://offers', event: 'offers_got' })).toEqual({
      screen: 'offers',
      url: 'swiftloan://offers',
      kv: { event: 'offers_got' },
    });
  });

  it('finds the pairs however deeply the SDK nests them, including JSON inside strings', () => {
    const payload = { payload: JSON.stringify({ bk: { kv: JSON.stringify({ screen: 'repay', campaign: 'diwali' }) } }) };
    expect(extractLinkTarget(payload)).toEqual({ screen: 'repay', kv: { campaign: 'diwali' } });
  });

  it('reads Upshot-style [{ key, value }] lists', () => {
    const payload = [{ key: 'screen', value: 'loans' }, { key: 'event', value: 'swiftloan_kyc_incomplete' }];
    expect(extractLinkTarget(payload)).toEqual({ screen: 'loans', kv: { event: 'swiftloan_kyc_incomplete' } });
  });

  it('accepts a deeplink-only payload and ignores non-swiftloan URLs', () => {
    expect(extractLinkTarget({ deepLink: 'swiftloan://status' })?.url).toBe('swiftloan://status');
    expect(extractLinkTarget({ deeplink: 'https://evil.example/x' })).toBeNull();
  });

  it('returns null when there is nothing to open', () => {
    expect(extractLinkTarget(null)).toBeNull();
    expect(extractLinkTarget('not json')).toBeNull();
    expect(extractLinkTarget({ title: 'Hello', body: 'World' })).toBeNull();
  });
});

describe('parseLinkUrl', () => {
  it('splits the screen and the query', () => {
    expect(parseLinkUrl('swiftloan://offers?ref=abc&x=1%202')).toEqual({ name: 'offers', query: { ref: 'abc', x: '1 2' } });
  });
  it('ignores other schemes and the lead handoff', () => {
    expect(parseLinkUrl('https://www.swiftloan.ai/offers')).toBeNull();
    expect(parseLinkUrl('swiftloan://onboard?token=abc')).toBeNull();
    expect(parseLinkUrl('swiftloan://')).toBeNull();
  });
});

describe('resolveLinkTarget', () => {
  const resolve = (n: string) => resolveScreenName(n);

  it('resolves screen aliases through the app\'s own resolver ("offers" is My Offers)', () => {
    expect(resolveLinkTarget({ screen: 'offers', kv: {} }, resolve)).toEqual({ screen: 'fare', requiresAuth: true });
  });

  it('falls back to the deep link when there is no screen key', () => {
    expect(resolveLinkTarget({ url: 'swiftloan://repay', kv: {} }, resolve)).toEqual({ screen: 'repay', requiresAuth: true });
  });

  it('lets signed-out visitors reach only the public screens', () => {
    expect(resolveLinkTarget({ screen: 'calculator', kv: {} }, resolve)?.requiresAuth).toBe(false);
    expect(resolveLinkTarget({ screen: 'mobile', kv: {} }, resolve)?.requiresAuth).toBe(false);
    expect(resolveLinkTarget({ screen: 'loans', kv: {} }, resolve)?.requiresAuth).toBe(true);
  });

  it('refuses unknown names and screens that need state', () => {
    expect(resolveLinkTarget({ screen: 'nope', kv: {} }, resolve)).toBeNull();
    expect(resolveLinkTarget({ screen: 'lenderweb', kv: {} }, resolve)).toBeNull();
    expect(resolveLinkTarget({ screen: 'splash', kv: {} }, resolve)).toBeNull();
    expect(resolveLinkTarget(null, resolve)).toBeNull();
  });

  it('every linkable screen is a real screen id', () => {
    for (const s of LINKABLE_SCREENS) expect((SCREEN_NAMES as readonly string[]).includes(s)).toBe(true);
  });

  it('opens the tickets screen on the ticket a link names, after login', () => {
    expect(resolveLinkTarget({ url: 'swiftloan://tickets?ticket=cmabc123', kv: {} }, resolve))
      .toEqual({ screen: 'tickets', requiresAuth: true, ticketId: 'cmabc123' });
    expect(resolveLinkTarget({ screen: 'tickets', kv: { ticket: 'cmabc123' } }, resolve)?.ticketId).toBe('cmabc123');
    // No ticket, or something that is not a plain id: the ticket list.
    expect(resolveLinkTarget({ url: 'swiftloan://tickets', kv: {} }, resolve)).toEqual({ screen: 'tickets', requiresAuth: true });
    expect(resolveLinkTarget({ url: 'swiftloan://tickets?ticket=a%20b%2F..', kv: {} }, resolve)?.ticketId).toBeUndefined();
    // A ticket id means nothing on another screen.
    expect(resolveLinkTarget({ url: 'swiftloan://loans?ticket=cmabc123', kv: {} }, resolve)?.ticketId).toBeUndefined();
  });
  it('opens the card offer and the referral screens from a link, after login', () => {
    expect(resolveLinkTarget({ url: 'swiftloan://cardoffer', kv: {} }, resolve)).toEqual({ screen: 'cardoffer', requiresAuth: true });
    expect(resolveLinkTarget({ url: 'swiftloan://refer', kv: {} }, resolve)).toEqual({ screen: 'refer', requiresAuth: true });
    expect(resolveLinkTarget({ screen: 'my rewards', kv: {} }, resolve)).toEqual({ screen: 'rewards', requiresAuth: true });
    expect(resolveLinkTarget({ screen: 'my referrals', kv: {} }, resolve)).toEqual({ screen: 'referstatus', requiresAuth: true });
    for (const spoken of ['credit card', 'card offer']) expect(resolve(spoken)).toBe('cardoffer');
    for (const spoken of ['refer and earn', 'refer a friend']) expect(resolve(spoken)).toBe('refer');
  });
});

describe('webLinkToAppLink (the link in our ticket emails)', () => {
  it('turns the website Support page address into the app\'s tickets link, keeping the ticket', () => {
    expect(webLinkToAppLink('https://swiftloan.ai/account/support?ticket=cmabc123')).toBe('swiftloan://tickets?ticket=cmabc123');
    expect(webLinkToAppLink('https://www.swiftloan.ai/account/support/?ticket=cmabc123#top')).toBe('swiftloan://tickets?ticket=cmabc123');
    expect(webLinkToAppLink('https://SwiftLoan.ai/account/support')).toBe('swiftloan://tickets');
  });

  it('leaves every other address alone', () => {
    for (const url of [
      'https://swiftloan.ai/',
      'https://swiftloan.ai/account',
      'https://swiftloan.ai/account/support/other',
      'https://swiftloan.ai/apply?ticket=cmabc123',
      'https://evil.example/account/support?ticket=cmabc123',
      'https://swiftloan.ai.evil.example/account/support',
      'swiftloan://tickets',
      '',
    ]) expect(webLinkToAppLink(url)).toBeNull();
  });

  it('the result goes through the same rules as any app link', () => {
    const resolve = (n: string) => resolveScreenName(n);
    const url = webLinkToAppLink('https://swiftloan.ai/account/support?ticket=cmabc123')!;
    expect(resolveLinkTarget({ url, kv: {} }, resolve)).toEqual({ screen: 'tickets', requiresAuth: true, ticketId: 'cmabc123' });
  });
});

describe('parseInboxResponse', () => {
  const response = {
    statusCode: 200,
    pageId: 1,
    status: 'success',
    data: [
      { id: 'n1', msg_id: 'm1', title: 'Offers ready', message: 'You have 4 offers', read: 0, appData: { screen: 'offers' } },
      { id: 'n2', title: '', etitle: 'Reminder', message: '', emsg: 'Your EMI is due', read: '1', appData: JSON.stringify([{ key: 'deeplink', value: 'swiftloan://repay' }]), image_url: 'https://x/y.png' },
      { id: 'n3', title: '', message: '' },
    ],
  };

  it('parses a JSON string or an object', () => {
    expect(parseInboxResponse(JSON.stringify(response))).toHaveLength(2);
    expect(parseInboxResponse(response)).toHaveLength(2);
  });

  it('maps fields, read flags and link targets', () => {
    const [a, b] = parseInboxResponse(response);
    expect(a).toMatchObject({ id: 'n1', title: 'Offers ready', message: 'You have 4 offers', read: false, imageUrl: null });
    expect(a.target).toEqual({ screen: 'offers', kv: {} });
    expect(b).toMatchObject({ id: 'n2', title: 'Reminder', message: 'Your EMI is due', read: true, imageUrl: 'https://x/y.png' });
    expect(b.target?.url).toBe('swiftloan://repay');
  });

  it('survives garbage', () => {
    expect(parseInboxResponse(null)).toEqual([]);
    expect(parseInboxResponse('oops')).toEqual([]);
    expect(parseInboxResponse({ data: 'nope' })).toEqual([]);
  });
});
