import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./prisma.js', () => ({ prisma: { user: { findUnique: vi.fn(async () => ({ phone: '9876543210' })) } } }));
vi.mock('./apiLog.js', () => ({ recordApiLog: vi.fn() }));
const { canSearch, revasureOffersConfig, revasureSearchStatus, startRevasureOfferSearch, _resetRevasureSearches } = await import('./revasureOfferSearch.js');

const lead = (status: string, offerUrl: string | null = 'https://p.example/ondc?mobilenumber=9876543210') =>
  ({ provider: 'revasure', ok: true, status, httpStatus: 201, leadId: 'L', message: null, offerUrl }) as any;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  _resetRevasureSearches();
});

describe('canSearch — only a lead with a page to open leads to offers', () => {
  it.each(['success', 'duplicate', 'skipped'])('%s with an offer_url → yes', (s) => expect(canSearch(lead(s))).toBe(true));
  it.each(['ineligible', 'low_income', 'failed', 'disabled'])('%s → no', (s) => expect(canSearch(lead(s))).toBe(false));
  it('no offer_url → no', () => expect(canSearch(lead('success', null))).toBe(false));
  it('no result → no', () => expect(canSearch(null)).toBe(false));
});

describe('revasureOffersConfig', () => {
  it('defaults: on, staging API, 75 s, two browsers at once', () => {
    const c = revasureOffersConfig();
    expect(c).toMatchObject({ enabled: true, apiBase: 'https://uat.arysefin.com', waitMs: 75_000, maxBrowsers: 2 });
  });
  it('REVASURE_OFFERS_ENABLED=false switches it off; out-of-range numbers fall back', () => {
    vi.stubEnv('REVASURE_OFFERS_ENABLED', 'false');
    vi.stubEnv('REVASURE_OFFERS_WAIT_SECONDS', '5000');
    vi.stubEnv('REVASURE_OFFERS_API', 'https://api.example/');
    const c = revasureOffersConfig();
    expect(c).toMatchObject({ enabled: false, waitMs: 75_000, apiBase: 'https://api.example' });
  });
});

describe('startRevasureOfferSearch', () => {
  it('reports "off" when the search cannot start (switched off, or no page)', () => {
    vi.stubEnv('REVASURE_OFFERS_ENABLED', 'false');
    startRevasureOfferSearch('app-1', 'user-1', lead('success'));
    expect(revasureSearchStatus('app-1').state).toBe('off');
    vi.unstubAllEnvs();
    startRevasureOfferSearch('app-2', 'user-1', lead('ineligible'));
    expect(revasureSearchStatus('app-2').state).toBe('off');
  });

  it('is "searching" at once and ends "none" when no lender answers and no browser exists', async () => {
    vi.stubEnv('REVASURE_BROWSER_PATH', 'none');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] }));
    startRevasureOfferSearch('app-3', 'user-1', lead('success'));
    expect(revasureSearchStatus('app-3').state).toBe('searching');
    await vi.waitFor(() => expect(revasureSearchStatus('app-3').state).not.toBe('searching'));
    expect(revasureSearchStatus('app-3')).toMatchObject({ state: 'none', offerCount: 0 });
    const [url, init] = (fetch as any).mock.calls[0];
    expect(url).toBe('https://uat.arysefin.com/getFirstPageData');
    expect(String(init.body)).toBe('mobileNumber=9876543210');
  });
});
