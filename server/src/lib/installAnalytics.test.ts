import { describe, it, expect } from 'vitest';
import {
  INSTALL_SOURCES, INSTALL_SOURCE_FILTERS, installSourceOf, installSourceLabel, parseSourceFilter, parsePlatformFilter, matchesSourceFilter, sourceWhere, metaCampaignIdsFor,
  installWindow, windowBuckets, weekStart, bucketOf, indiaDay, indiaDayStart, dbTime, buildInstallOverview, installEvidence, DAY_BARS_MAX, ourMetaInstalls, showsMetaCompare,
  type CountedInstalls, type InstallSourceKey,
} from './installAnalytics.js';

/* A tiny reader for the database filters sourceWhere builds, so the query and the rule can be run over the same rows. */
type Row = { campaignId: string | null; clickId: string | null; referrer: string | null };
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Record<string, unknown>[]).some((w) => matches(row, w));
    if (k === 'NOT') return !matches(row, cond as Record<string, unknown>);
    const v = row[k];
    if (cond === null || typeof cond !== 'object') return v === cond;
    const c = cond as { not?: unknown; in?: unknown[] };
    if ('in' in c) return v != null && c.in!.includes(v); // SQL: NULL IN (...) is never true
    if ('not' in c) return c.not === null ? v != null : v != null && v !== c.not;
    throw new Error(`unreadable condition on ${k}`);
  });
}
const ROWS: Row[] = [
  { campaignId: null, clickId: null, referrer: null },                 // organic
  { campaignId: '', clickId: null, referrer: null },                   // organic (empty name)
  { campaignId: 'meta_instagram', clickId: null, referrer: null },
  { campaignId: 'meta_facebook', clickId: null, referrer: null },
  { campaignId: 'meta_whatsapp', clickId: null, referrer: null },
  { campaignId: 'meta_messenger', clickId: null, referrer: null },
  { campaignId: 'google_ads', clickId: null, referrer: null },
  { campaignId: 'meta_ads_estimated', clickId: null, referrer: null },
  { campaignId: 'apps.snapchat.com', clickId: null, referrer: null }, // another ad network, stored as it came
  { campaignId: null, clickId: 'click-1', referrer: 'ABCD1234' },      // our link
  { campaignId: 'diwali', clickId: 'click-2', referrer: 'diwali' },    // our campaign link
  { campaignId: 'meta_instagram', clickId: 'click-3', referrer: null }, // our link wins over a campaign name
  { campaignId: null, clickId: null, referrer: 'OLDREF' },             // an old row with only a reference
];
const keyOf = (r: Row) => installSourceOf({ campaignId: r.campaignId, linked: !!r.clickId || r.referrer != null });

describe('the source of an install', () => {
  it('reads the ad Google Play named', () => {
    expect(installSourceOf({ campaignId: 'meta_instagram', linked: false })).toBe('instagram');
    expect(installSourceOf({ campaignId: 'meta_facebook', linked: false })).toBe('facebook');
    expect(installSourceOf({ campaignId: 'meta_whatsapp', linked: false })).toBe('whatsapp');
    expect(installSourceOf({ campaignId: 'meta_messenger', linked: false })).toBe('whatsapp');
    expect(installSourceOf({ campaignId: 'google_ads', linked: false })).toBe('google');
    expect(installSourceOf({ campaignId: 'apps.snapchat.com', linked: false })).toBe('other_ads');
  });
  it('keeps the estimated rows apart from reported installs', () => {
    expect(installSourceOf({ campaignId: 'meta_ads_estimated', linked: false })).toBe('estimated');
    expect(installSourceLabel('estimated')).toBe('Meta ads (estimated)');
  });
  it('is organic when no ad and no link was named', () => {
    expect(installSourceOf({ campaignId: null, linked: false })).toBe('organic');
    expect(installSourceOf({ campaignId: '', linked: false })).toBe('organic');
    expect(installSourceOf({ campaignId: undefined, linked: false })).toBe('organic');
    expect(installSourceLabel('organic')).toBe('Direct installs');
  });
  it('is one of our links whenever it followed one, whatever the campaign name', () => {
    expect(installSourceOf({ campaignId: null, linked: true })).toBe('links');
    expect(installSourceOf({ campaignId: 'meta_instagram', linked: true })).toBe('links');
  });
  it('reads the filters from the address, ignoring anything else', () => {
    expect(INSTALL_SOURCE_FILTERS).toEqual(['ads', ...INSTALL_SOURCES.map((s) => s.key)]);
    expect(parseSourceFilter('ads')).toBe('ads');
    expect(parseSourceFilter('instagram')).toBe('instagram');
    expect(parseSourceFilter('nonsense')).toBe('');
    expect(parseSourceFilter(undefined)).toBe('');
    expect(parsePlatformFilter('ios')).toBe('ios');
    expect(parsePlatformFilter('windows')).toBe('');
  });
  it('treats "ads" as every ad source, estimates included', () => {
    const ads = INSTALL_SOURCES.filter((s) => matchesSourceFilter(s.key, 'ads')).map((s) => s.key);
    expect(ads).toEqual(['instagram', 'facebook', 'whatsapp', 'google', 'other_ads', 'estimated']);
    expect(matchesSourceFilter('organic', '')).toBe(true);
    expect(matchesSourceFilter('organic', 'links')).toBe(false);
  });
  it('knows which Meta ad installs a Source filter covers, for the campaign breakdown', () => {
    expect(metaCampaignIdsFor('')).toEqual(['meta_instagram', 'meta_facebook', 'meta_whatsapp', 'meta_messenger']);
    expect(metaCampaignIdsFor('ads')).toEqual(metaCampaignIdsFor(''));
    expect(metaCampaignIdsFor('instagram')).toEqual(['meta_instagram']);
    expect(metaCampaignIdsFor('whatsapp')).toEqual(['meta_whatsapp', 'meta_messenger']);
    // nothing to break down: no Meta ad installs are on the page, and an estimate names no campaign
    for (const f of ['google', 'other_ads', 'estimated', 'organic', 'links']) expect(metaCampaignIdsFor(f)).toBeNull();
  });
  it('filters in the database exactly as it classifies in code (every filter, every kind of row)', () => {
    for (const filter of ['', ...INSTALL_SOURCE_FILTERS]) {
      const byQuery = ROWS.filter((r) => matches(r, sourceWhere(filter))).map((r) => ROWS.indexOf(r));
      const byRule = ROWS.filter((r) => matchesSourceFilter(keyOf(r), filter)).map((r) => ROWS.indexOf(r));
      expect(byQuery, `filter "${filter}"`).toEqual(byRule);
    }
    // every row belongs to exactly one single-source filter
    for (const r of ROWS) expect(INSTALL_SOURCES.filter((s) => matches(r, sourceWhere(s.key)))).toHaveLength(1);
  });
});

describe('the period', () => {
  // 30 Nov 2026, 2:10 PM India time
  const now = new Date('2026-11-30T08:40:00.000Z');
  it('works in India days', () => {
    expect(indiaDay(now)).toBe('2026-11-30');
    expect(indiaDay(new Date('2026-11-29T18:29:59.000Z'))).toBe('2026-11-29');
    expect(indiaDay(new Date('2026-11-29T18:30:00.000Z'))).toBe('2026-11-30');
    expect(indiaDayStart('2026-11-30').toISOString()).toBe('2026-11-29T18:30:00.000Z');
    expect(dbTime(indiaDayStart('2026-11-30'))).toBe('2026-11-29 18:30:00.000');
  });
  it('opens on the last 7 India days, today included, ending now', () => {
    const w = installWindow({}, now, null);
    expect(w).toMatchObject({ period: '7d', from: '2026-11-24', to: '2026-11-30', days: 7, unit: 'day' });
    expect(w.start.toISOString()).toBe('2026-11-23T18:30:00.000Z');
    expect(w.end).toEqual(now);
  });
  it('compares with the same stretch just before, cut at the same time of day', () => {
    const w = installWindow({ period: '7d' }, now, null);
    expect(w.prev!.start.toISOString()).toBe('2026-11-16T18:30:00.000Z');
    expect(w.prev!.end.toISOString()).toBe('2026-11-23T08:40:00.000Z');
    const today = installWindow({ period: 'today' }, now, null);
    expect(today).toMatchObject({ from: '2026-11-30', to: '2026-11-30', days: 1, unit: 'hour' });
    expect(today.prev!.end.toISOString()).toBe('2026-11-29T08:40:00.000Z'); // yesterday by this time
  });
  it('gives yesterday as one whole India day, drawn per hour', () => {
    const w = installWindow({ period: 'yesterday' }, now, null);
    expect(w).toMatchObject({ from: '2026-11-29', to: '2026-11-29', days: 1, unit: 'hour' });
    expect(w.start.toISOString()).toBe('2026-11-28T18:30:00.000Z');
    expect(w.end.toISOString()).toBe('2026-11-29T18:30:00.000Z');
  });
  it('starts all time at the first install and compares with nothing', () => {
    const w = installWindow({ period: 'all' }, now, '2026-09-16');
    expect(w).toMatchObject({ from: '2026-09-16', to: '2026-11-30', days: 76, unit: 'day', prev: null });
    expect(installWindow({ period: 'all' }, now, null)).toMatchObject({ from: '2026-11-30', days: 1 });
  });
  it('draws a long period per week', () => {
    expect(installWindow({ period: 'custom', from: '2026-08-01', to: '2026-11-30' }, now, null).unit).toBe('week');
    expect(installWindow({ period: 'custom', from: '2026-09-01', to: '2026-11-30' }, now, null).days).toBeLessThanOrEqual(DAY_BARS_MAX);
  });
  it('reads custom dates: swapped, never past today, and the last 7 days when unreadable', () => {
    expect(installWindow({ period: 'custom', from: '2026-11-20', to: '2026-11-10' }, now, null)).toMatchObject({ from: '2026-11-10', to: '2026-11-20', days: 11 });
    expect(installWindow({ period: 'custom', from: '2026-11-25', to: '2026-12-25' }, now, null)).toMatchObject({ from: '2026-11-25', to: '2026-11-30' });
    expect(installWindow({ period: 'custom', from: '2026-12-10', to: '2026-12-25' }, now, null)).toMatchObject({ from: '2026-11-30', to: '2026-11-30' });
    expect(installWindow({ period: 'custom', from: 'soon', to: '2026-11-30' }, now, null).period).toBe('7d');
    expect(installWindow({ period: 'last-year' }, now, null).period).toBe('7d');
    // a custom range that ended before today covers whole days
    expect(installWindow({ period: 'custom', from: '2026-11-18', to: '2026-11-26' }, now, null).end.toISOString()).toBe('2026-11-26T18:30:00.000Z');
  });
  it('lists every bar, so an empty day is still drawn', () => {
    expect(windowBuckets({ from: '2026-11-28', to: '2026-11-30', unit: 'day' })).toEqual(['2026-11-28T00', '2026-11-29T00', '2026-11-30T00']);
    const hours = windowBuckets({ from: '2026-11-30', to: '2026-11-30', unit: 'hour' });
    expect(hours).toHaveLength(24);
    expect([hours[0], hours[9], hours[23]]).toEqual(['2026-11-30T00', '2026-11-30T09', '2026-11-30T23']);
    // weeks start on Monday, the way the database cuts them: 1 Nov 2026 is a Sunday
    expect(weekStart('2026-11-01')).toBe('2026-10-26');
    expect(weekStart('2026-11-02')).toBe('2026-11-02');
    expect(windowBuckets({ from: '2026-11-01', to: '2026-11-17', unit: 'week' })).toEqual(['2026-10-26T00', '2026-11-02T00', '2026-11-09T00', '2026-11-16T00']);
  });
});

describe('the numbers', () => {
  const g = (bucket: string, campaignId: string | null, n: number, over: Partial<CountedInstalls> = {}): CountedInstalls => ({ bucket, platform: 'android', campaignId, linked: false, n, ...over });
  const rows: CountedInstalls[] = [
    g('2026-11-25T00', null, 65),
    g('2026-11-25T00', 'meta_ads_estimated', 230),
    g('2026-11-26T00', null, 20),
    g('2026-11-26T00', 'meta_instagram', 54),
    g('2026-11-26T00', 'meta_facebook', 52),
    g('2026-11-26T00', 'meta_whatsapp', 1),
    g('2026-11-26T00', 'google_ads', 11),
    g('2026-11-26T00', null, 3, { linked: true }),
    g('2026-11-26T00', null, 2, { platform: 'ios' }),
  ];
  const buckets = ['2026-11-25T00', '2026-11-26T00', '2026-11-27T00'];
  const signIns = [{ bucket: '2026-11-25T00', n: 243 }, { bucket: '2026-11-26T00', n: 186 }];

  it('adds up the period, with ads, organic and our links apart', () => {
    const o = buildInstallOverview({ rows, buckets, source: '', previous: [g('', null, 400)], signIns });
    expect(o.totals).toEqual({ installs: 438, ads: 348, organic: 87, links: 3, estimated: 230, android: 436, ios: 2, previous: 400, signIns: 429 });
    expect(o.totals.ads + o.totals.organic + o.totals.links).toBe(o.totals.installs);
  });
  it('draws every bar, an empty day at zero, and the bars add up to the total', () => {
    const o = buildInstallOverview({ rows, buckets, source: '', previous: null, signIns });
    expect(o.series.map((p) => p.bucket)).toEqual(buckets);
    expect(o.series[0]).toMatchObject({ organic: 65, estimated: 230, total: 295, signIns: 243 });
    expect(o.series[1]).toMatchObject({ organic: 22, instagram: 54, facebook: 52, whatsapp: 1, google: 11, links: 3, total: 143, signIns: 186 });
    expect(o.series[2]).toMatchObject({ total: 0, signIns: 0 });
    expect(o.series.reduce((n, p) => n + p.total, 0)).toBe(o.totals.installs);
    expect(o.totals.previous).toBeNull();
  });
  it('lists the sources biggest first, leaving out the empty ones', () => {
    const o = buildInstallOverview({ rows, buckets, source: '', previous: null, signIns: null });
    expect(o.sources.map((s) => [s.key, s.count])).toEqual([['estimated', 230], ['organic', 87], ['instagram', 54], ['facebook', 52], ['google', 11], ['links', 3], ['whatsapp', 1]]);
    expect(o.sources.reduce((n, s) => n + s.count, 0)).toBe(o.totals.installs);
  });
  it('narrows the numbers and the bars to one source, but still lists every source to choose from', () => {
    const o = buildInstallOverview({ rows, buckets, source: 'instagram', previous: [g('', 'meta_instagram', 10), g('', null, 400)], signIns: null });
    expect(o.totals).toMatchObject({ installs: 54, ads: 54, organic: 0, links: 0, previous: 10 });
    expect(o.series[1]).toMatchObject({ instagram: 54, facebook: 0, organic: 0, total: 54 });
    expect(o.sources).toHaveLength(7);
    const ads = buildInstallOverview({ rows, buckets, source: 'ads', previous: null, signIns: null });
    expect(ads.totals).toMatchObject({ installs: 348, ads: 348, estimated: 230 });
  });
  it('never shows sign-ins for one source: a sign-in cannot be tied to the install before it', () => {
    const o = buildInstallOverview({ rows, buckets, source: 'organic', previous: null, signIns });
    expect(o.totals.signIns).toBeNull();
    expect(o.series.every((p) => p.signIns === null)).toBe(true);
    expect(buildInstallOverview({ rows, buckets, source: '', previous: null, signIns: null }).totals.signIns).toBeNull();
  });
  it('leaves the sign-in line blank for bars that have not happened yet', () => {
    const now = new Date('2026-11-30T08:40:00.000Z'); // 2:10 PM India time
    expect(bucketOf(now, 'hour')).toBe('2026-11-30T14');
    expect(bucketOf(now, 'day')).toBe('2026-11-30T00');
    expect(bucketOf(now, 'week')).toBe('2026-11-30T00'); // a Monday
    const hours = ['2026-11-30T13', '2026-11-30T14', '2026-11-30T15'];
    const o = buildInstallOverview({ rows: [], buckets: hours, source: '', previous: null, signIns: [{ bucket: '2026-11-30T13', n: 4 }], nowBucket: bucketOf(now, 'hour') });
    expect(o.series.map((p) => p.signIns)).toEqual([4, 0, null]);
    expect(o.totals.signIns).toBe(4);
  });
  it('ignores a count that is not a positive number', () => {
    const o = buildInstallOverview({ rows: [g('2026-11-25T00', null, 0), g('2026-11-25T00', null, Number.NaN), g('2026-11-25T00', null, -4)], buckets, source: '', previous: null, signIns: null });
    expect(o.totals.installs).toBe(0);
    expect(o.sources).toEqual([]);
  });
  it('says how we know where an install came from', () => {
    const e = (campaignId: string | null, linked: boolean, matchMethod: string | null = null) => installEvidence({ campaignId, linked, matchMethod });
    expect(e('meta_instagram', false)).toBe('Google Play named the ad');
    expect(e(null, false)).toBe('No ad and no link was named');
    expect(e('meta_ads_estimated', false)).toBe('An estimate, not a report from a phone');
    expect(e(null, true, 'play_referrer')).toBe('Google Play named our link');
    expect(e(null, true, 'clipboard')).toBe('The iPhone carried our link');
    expect(e(null, true, 'ip_window')).toMatch(/^Probable/);
    expect(e(null, true)).toBe('It carried our link reference');
  });
  it('has eight sources, each named once', () => {
    const keys: InstallSourceKey[] = INSTALL_SOURCES.map((s) => s.key);
    expect(new Set(keys).size).toBe(8);
  });
});

describe('Meta ad installs: our count beside Meta\'s', () => {
  const row = (campaignId: string | null, n: number, linked = false): CountedInstalls => ({ platform: 'android', campaignId, linked, n });
  it('counts only Google Play-named Meta installs, estimates apart, never our links or other ads', () => {
    const rows = [row('meta_instagram', 10), row('meta_facebook', 5), row('meta_whatsapp', 1), row('meta_messenger', 1),
      row('meta_ads_estimated', 7), row('meta_instagram', 3, true), row('google_ads', 4), row(null, 9)];
    expect(ourMetaInstalls(rows)).toEqual({ ours: 17, estimated: 7 });
    expect(ourMetaInstalls([])).toEqual({ ours: 0, estimated: 0 });
  });
  it('is shown only when the filters cover every Meta install', () => {
    expect(showsMetaCompare('', '')).toBe(true);
    expect(showsMetaCompare('ads', 'android')).toBe(true);
    expect(showsMetaCompare('', 'ios')).toBe(false);
    expect(showsMetaCompare('instagram', '')).toBe(false);
    expect(showsMetaCompare('organic', '')).toBe(false);
  });
});
