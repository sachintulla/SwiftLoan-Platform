// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/leads', () => ({ apiBase: () => 'http://api.test' }));
const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/lib/session', () => ({ getAccessToken: () => null, refreshSession: async () => null, authFetch: vi.fn() }));
vi.mock('./card.css', () => ({}));

import { resetFeaturesCache } from '@/lib/features';
import { resetCardRewardsCache } from '@/lib/cardOffer';
import { BANNER_DISMISS_KEY, BANNER_DISMISS_MS, STRIP_DISMISS_KEY } from '@/lib/cardOfferLogic';
import { CardStrip } from './CardStrip';
import { CardBanner } from './CardBanner';
import { CardAccountCard } from './CardAccountCard';
import { CardPage } from './CardPage';

/** A fake server: /config/features and /card/offer answer from `flags`; /card/click gives the partner's address. */
function serve(flags: Record<string, unknown>, rewards: Record<string, unknown> | null = { rewardPerFriend: 100, friendsPerPayout: 5, payoutAmount: 500 }) {
  const f = vi.fn(async (url: string) => {
    if (String(url).endsWith('/api/config/features')) return { ok: true, json: async () => ({ success: true, data: flags }) };
    if (String(url).endsWith('/api/card/offer')) return rewards ? { ok: true, json: async () => ({ success: true, data: { ...flags, ...rewards } }) } : { ok: false, json: async () => ({}) };
    if (String(url).endsWith('/api/card/click')) return { ok: true, json: async () => ({ success: true, data: { url: 'https://novio.example/apply' } }) };
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', f);
  return f;
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const calls = (f: ReturnType<typeof vi.fn>, end: string) => f.mock.calls.filter((c) => String(c[0]).endsWith(end));

beforeEach(() => {
  resetFeaturesCache();
  resetCardRewardsCache();
  window.sessionStorage.clear();
  window.localStorage.clear();
  nav.path = '/';
  // jsdom has no matchMedia: the count-up then shows the final number at once (same as reduced motion).
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('<CardStrip />', () => {
  it('shows nothing until the server answers, then the scrolling line and a link to the card page', async () => {
    serve({ cardOffer: true });
    render(<CardStrip />);
    expect(screen.queryByTestId('card-strip')).toBeNull();
    await settle();
    const strip = screen.getByTestId('card-strip');
    expect(strip.textContent).toContain('No CIBIL  ·  No income proof  ·  Lifetime free  ·  90% FD as credit limit  ·  FD from ₹2,000');
    expect(screen.getByRole('link', { name: 'Get the card' }).getAttribute('href')).toBe('/card?from=web_strip');
  });

  it('shows nothing when the card offer is off, or the server cannot be reached', async () => {
    serve({ cardOffer: false, cardReferral: true });
    render(<CardStrip />);
    await settle();
    expect(screen.queryByTestId('card-strip')).toBeNull();

    cleanup(); resetFeaturesCache();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    render(<CardStrip />);
    await settle();
    expect(screen.queryByTestId('card-strip')).toBeNull();
  });

  it('closing it is remembered for the browser session', async () => {
    serve({ cardOffer: true });
    const first = render(<CardStrip />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close announcement' }));
    expect(screen.queryByTestId('card-strip')).toBeNull();
    expect(window.sessionStorage.getItem(STRIP_DISMISS_KEY)).toBeTruthy();
    expect(window.localStorage.getItem(STRIP_DISMISS_KEY)).toBeNull();

    first.unmount();
    render(<CardStrip />); // the next page of the same session
    await settle();
    expect(screen.queryByTestId('card-strip')).toBeNull();
  });

  it('is not shown on the card page itself', async () => {
    nav.path = '/card';
    serve({ cardOffer: true });
    render(<CardStrip />);
    await settle();
    expect(screen.queryByTestId('card-strip')).toBeNull();
  });
});

describe('<CardBanner />', () => {
  it('shows the advertisement with the card and a link to the card page when the offer is on', async () => {
    serve({ cardOffer: true });
    render(<CardBanner />);
    expect(screen.queryByTestId('card-banner')).toBeNull();
    await settle();
    expect(screen.getByRole('heading', { name: 'Fixed Deposit banao, Credit Card le jao!' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'novio DCB Bank RuPay Select credit card' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the card' }).getAttribute('href')).toBe('/card?from=web_banner');
  });

  it('shows nothing when the offer is off', async () => {
    serve({ cardOffer: false });
    render(<CardBanner />);
    await settle();
    expect(screen.queryByTestId('card-banner')).toBeNull();
  });

  it('closing it is remembered for 24 hours, then it comes back', async () => {
    serve({ cardOffer: true });
    const first = render(<CardBanner />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close advertisement' }));
    expect(screen.queryByTestId('card-banner')).toBeNull();
    expect(window.localStorage.getItem(BANNER_DISMISS_KEY)).toBeTruthy();
    first.unmount();

    const second = render(<CardBanner />);
    await settle();
    expect(screen.queryByTestId('card-banner')).toBeNull();
    second.unmount();

    window.localStorage.setItem(BANNER_DISMISS_KEY, String(Date.now() - BANNER_DISMISS_MS - 1000));
    render(<CardBanner />);
    await settle();
    expect(screen.getByTestId('card-banner')).toBeTruthy();
  });

  it('one request for the flags serves the strip and the banner together', async () => {
    const f = serve({ cardOffer: true });
    render(<><CardStrip /><CardBanner /></>);
    await settle();
    expect(screen.getByTestId('card-strip')).toBeTruthy();
    expect(screen.getByTestId('card-banner')).toBeTruthy();
    expect(calls(f, '/api/config/features')).toHaveLength(1);
    expect(calls(f, '/api/card/offer')).toHaveLength(0);
  });
});

describe('<CardAccountCard />', () => {
  it('points to the card page only when the offer is on', async () => {
    serve({ cardOffer: true });
    render(<CardAccountCard />);
    await settle();
    const link = screen.getByTestId('card-account-card');
    expect(link.getAttribute('href')).toBe('/card?from=web_account');
    expect(link.textContent).toContain('novio credit card: build your credit score');
    expect(link.textContent).toContain('See the card');

    cleanup(); resetFeaturesCache();
    serve({ cardOffer: false });
    render(<CardAccountCard />);
    await settle();
    expect(screen.queryByTestId('card-account-card')).toBeNull();
  });
});

describe('<CardPage />', () => {
  it('offer off: a short "not available" message with a link home, and no Apply button', async () => {
    serve({ cardOffer: false });
    render(<CardPage />);
    await settle();
    expect(screen.getByRole('heading', { name: 'This offer is not available right now' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('button', { name: 'Apply on novio' })).toBeNull();
  });

  it('offer on: the sections, the disclosure, and every Apply button carries the voice gate', async () => {
    const f = serve({ cardOffer: true, cardReferral: false });
    render(<CardPage />);
    await settle();
    expect(screen.getByTestId('card-page').textContent).toContain('₹23,000');
    for (const name of ['What you get', 'Apply in 5 to 15 minutes', 'Brought to you by SwiftLoan']) expect(screen.getByRole('heading', { name })).toBeTruthy();
    expect(screen.getByText(/Card issued by DCB Bank and offered by novio \(Credilio\)/)).toBeTruthy();
    const apply = screen.getAllByRole('button', { name: 'Apply on novio' });
    expect(apply).toHaveLength(2);
    for (const b of apply) expect(b.getAttribute('data-voice-gate')).toBe('open-card-offer');
    // Sixteen brands are named once; the second copy of the row is decoration.
    expect(screen.getAllByRole('img', { name: /offer with novio coins$/ })).toHaveLength(16);
    // Referral off: no teaser, and the reward numbers are never asked for.
    expect(screen.queryByTestId('card-refer')).toBeNull();
    expect(calls(f, '/api/card/offer')).toHaveLength(0);
  });

  it('referral on: explains it with the SERVER numbers and sends "Get the app" to the install link', async () => {
    serve({ cardOffer: true, cardReferral: true }, { rewardPerFriend: 150, friendsPerPayout: 4, payoutAmount: 600 });
    render(<CardPage />);
    await settle();
    await waitFor(() => expect(screen.getByTestId('card-refer')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Refer friends and earn ₹150 each' })).toBeTruthy();
    expect(screen.getByText('₹600 is paid each time 4 friends get the card.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Get the app' }).getAttribute('href')).toBe('http://api.test/dl?campaign=card_referral');
  });

  it('referral on but the numbers could not be read: no teaser (never a made-up number)', async () => {
    serve({ cardOffer: true, cardReferral: true }, null);
    render(<CardPage />);
    await settle();
    await settle();
    expect(screen.queryByTestId('card-refer')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Apply on novio' })).toHaveLength(2);
  });

  it('Apply opens novio in a new tab and reports the advertisement the visitor came from', async () => {
    const f = serve({ cardOffer: true });
    const tab = { closed: false, opener: {}, location: { href: 'about:blank' }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab));
    window.history.replaceState(null, '', '/card?from=web_strip');
    render(<CardPage />);
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'Apply on novio' })[0]!);
    await waitFor(() => expect(tab.location.href).toBe('https://novio.example/apply'));
    const [, init] = calls(f, '/api/card/click')[0]!;
    expect(JSON.parse((init as { body: string }).body)).toEqual({ placement: 'web_strip' });
    window.history.replaceState(null, '', '/');
  });

  it('Apply that fails shows an inline message and closes the blank tab', async () => {
    serve({ cardOffer: true });
    const tab = { closed: false, opener: {}, location: { href: 'about:blank' }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab));
    render(<CardPage />);
    await settle();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Apply on novio' })[1]!);
    expect((await screen.findByRole('alert')).textContent).toBe("We could not open novio's page. Please try again.");
    expect(tab.close).toHaveBeenCalled();
  });
});
