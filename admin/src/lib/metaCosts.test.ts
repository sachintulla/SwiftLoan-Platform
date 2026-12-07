import { describe, expect, it } from 'vitest';
import {
  EMPTY_BLOCK, budgetText, count, customProblem, fillDays, headline, metaQuery, ourCountFoot, twoCountsText, rate, rupees, rupeesWhole, syncText, windowText,
  type CampaignRow, type MetaOverview,
} from './metaCosts';

describe('money is rupees with the decimals Meta reports', () => {
  it('keeps the paisa-level decimals of unit costs', () => {
    expect(rupees(19145.4)).toBe('₹19,145.40');
    expect(rupees(12.72)).toBe('₹12.72');
    expect(rupees(3276321)).toBe('₹32,76,321.00');
    expect(rupees(null)).toBe('—');
    expect(rupeesWhole(1500)).toBe('₹1,500');
  });
  it('counts and rates', () => {
    expect(count(83038)).toBe('83,038');
    expect(rate(1.537)).toBe('1.54%');
    expect(rate(140)).toBe('100.00%');
    expect(rate(null)).toBe('—');
  });
  it('budgets in words', () => {
    expect(budgetText(1500, null)).toBe('₹1,500 a day');
    expect(budgetText(null, 30000)).toBe('₹30,000 in all');
    expect(budgetText(null, null)).toBe('Set on the ad sets');
  });
});

describe('period', () => {
  it('query and custom checks', () => {
    expect(metaQuery({ period: '7d', from: '', to: '' })).toBe('period=7d');
    expect(metaQuery({ period: 'custom', from: '2026-11-01', to: '2026-11-30' })).toBe('period=custom&from=2026-11-01&to=2026-11-30');
    expect(customProblem({ period: 'custom', from: '', to: '2026-11-30' })).toMatch(/both/);
    expect(customProblem({ period: 'custom', from: '2026-12-01', to: '2026-11-30' })).toMatch(/after/);
    expect(customProblem({ period: '7d', from: '', to: '' })).toBeNull();
  });
  it('window words', () => {
    expect(windowText({ period: 'today', from: '2026-12-04', to: '2026-12-04', today: '2026-12-04' })).toBe('today (4 Dec 2026)');
    expect(windowText({ period: '7d', from: '2026-11-28', to: '2026-12-04', today: '2026-12-04' })).toBe('28 Nov 2026 – 4 Dec 2026 (today so far)');
  });
  it('fills days with no spend so the graph never skips one', () => {
    const out = fillDays([{ bucket: '2026-11-02', n: 1 }], '2026-11-01', '2026-11-03', false, (bucket) => ({ bucket, n: 0 }));
    expect(out.map((p) => p.bucket)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(out[1].n).toBe(1);
  });
});

describe('sentences', () => {
  const camp = (name: string, spend: number, share: number): CampaignRow => ({
    ...EMPTY_BLOCK, id: name, name, spend, shareOfSpend: share, status: { label: 'Running', tone: 'green', raw: 'ACTIVE' },
    dailyBudget: null, lifetimeBudget: null, objective: null, reach: null, ourInstalls: null, adsets: 1, ads: 1,
  });
  it('headline says what happened', () => {
    const o = { window: { period: '30d' }, totals: { ...EMPTY_BLOCK, spend: 32763.21, installs: 2405, cpi: 13.62 }, campaigns: [camp('C2', 19145.4, 58.4), camp('C1', 13617.81, 41.6)] } as unknown as MetaOverview;
    expect(headline(o)).toBe('We spent ₹32,763.21 on Meta ads and Meta counted 2,405 app installs, about ₹13.62 each. "C2" took 58.4% of the money.');
    expect(headline({ ...o, totals: { ...o.totals, spend: 0 } } as MetaOverview)).toMatch(/nothing/);
  });
  it('two install counts: which is higher and why, never "iPhones"', () => {
    expect(twoCountsText({ meta: 0, ours: 0, estimated: 0 })).toEqual(['No installs from Meta ads in this period.']);
    expect(twoCountsText({ meta: null, ours: 5, estimated: 0 })[0]).toMatch(/not connected/);
    expect(twoCountsText({ meta: 429, ours: 529, estimated: 0 })[0]).toMatch(/^We recorded 100 more than Meta/);
    expect(twoCountsText({ meta: 500, ours: 400, estimated: 0 })[0]).toMatch(/^Meta counted 100 more/);
    expect(twoCountsText({ meta: 10, ours: 10, estimated: 0 })).toEqual(['Both counts are the same.']);
    const withEst = twoCountsText({ meta: 2405, ours: 1319, estimated: 1619 });
    expect(withEst[0]).toMatch(/We recorded 533 more/);
    expect(withEst[1]).toMatch(/1,619 of ours are estimates/);
    expect(withEst.join(' ')).not.toMatch(/iPhone/);
    expect(ourCountFoot({ ours: 1319, estimated: 1619 })).toBe('We recorded 2,938 (Google Play)');
  });
  it('sync status', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(syncText({ configured: false, lastSyncedAt: null, lastRun: null }, now)).toEqual({ text: 'Meta is not connected yet', tone: 'off' });
    expect(syncText({ configured: true, lastSyncedAt: '2026-12-04T09:48:00Z', lastRun: { status: 'ok' } as never }, now).text).toBe('Synced with Meta 12 min ago');
    expect(syncText({ configured: true, lastSyncedAt: '2026-12-04T08:00:00Z', lastRun: { status: 'failed', startedAt: '2026-12-04T09:30:00Z' } as never }, now).tone).toBe('warn');
  });
});
