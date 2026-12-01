import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FILTERS, PERIOD_OPTIONS, SOURCE_OPTIONS, CHART_SERIES, customRangeProblem, filtersChanged, downloadsQuery, windowText, previousLabel,
  changeFromPrevious, shareText, perDayText, signInRateText, barWidth, sourceColor, toChartPoints, usedSeries, bucketTick, bucketTitle,
  busiest, listSummary, installsTitle, unitNoun, AD_LEVEL_OPTIONS, adLevelRows, adBreakdownNotes, adLineText, type AdBreakdown, SIGN_IN_LABEL, type SeriesPoint, type SourceKey,
} from './downloads';

const point = (bucket: string, over: Partial<SeriesPoint> = {}): SeriesPoint => ({
  bucket, instagram: 0, facebook: 0, whatsapp: 0, google: 0, other_ads: 0, estimated: 0, organic: 0, links: 0, total: 0, signIns: null, ...over,
});

describe('filters', () => {
  it('opens on the last 7 days, every phone, every source', () => {
    expect(DEFAULT_FILTERS).toEqual({ period: '7d', from: '', to: '', platform: '', source: '' });
    expect(PERIOD_OPTIONS.map((p) => p.key)).toEqual(['today', 'yesterday', '7d', '30d', 'all', 'custom']);
    expect(filtersChanged(DEFAULT_FILTERS)).toBe(false);
  });
  it('knows when a filter differs from how the page opens', () => {
    expect(filtersChanged({ ...DEFAULT_FILTERS, period: 'all' })).toBe(true);
    expect(filtersChanged({ ...DEFAULT_FILTERS, platform: 'ios' })).toBe(true);
    expect(filtersChanged({ ...DEFAULT_FILTERS, source: 'ads' })).toBe(true);
  });
  it('needs both custom dates, in order', () => {
    expect(customRangeProblem(DEFAULT_FILTERS)).toBeNull();
    expect(customRangeProblem({ period: 'custom', from: '', to: '' })).toBe('Choose a From and a To date.');
    expect(customRangeProblem({ period: 'custom', from: '2026-11-10', to: '' })).toBe('Choose a From and a To date.');
    expect(customRangeProblem({ period: 'custom', from: '2026-11-10', to: '2026-11-01' })).toBe('From must be on or before To.');
    expect(customRangeProblem({ period: 'custom', from: '2026-11-01', to: '2026-11-10' })).toBeNull();
  });
  it('builds one query for every request, leaving empty things out', () => {
    expect(downloadsQuery(DEFAULT_FILTERS)).toBe('period=7d');
    expect(downloadsQuery({ period: 'custom', from: '2026-11-01', to: '2026-11-10', platform: 'android', source: 'instagram' }, { page: 2, pageSize: 20 }))
      .toBe('period=custom&from=2026-11-01&to=2026-11-10&platform=android&source=instagram&page=2&pageSize=20');
    // dates are only sent for a custom period
    expect(downloadsQuery({ ...DEFAULT_FILTERS, from: '2026-11-01', to: '2026-11-10' })).toBe('period=7d');
  });
  it('leaves the source out for the people list and turns switches into 1', () => {
    expect(downloadsQuery({ ...DEFAULT_FILTERS, source: 'ads' }, { linked: true, search: '', stage: '', followUp: false, page: 1 }, false)).toBe('period=7d&linked=1&page=1');
    expect(downloadsQuery(DEFAULT_FILTERS, { followUp: true, search: 'asha' }, false)).toBe('period=7d&followUp=1&search=asha');
  });
  it('offers every source the server knows', () => {
    expect(SOURCE_OPTIONS.map((s) => s.value)).toEqual(['', 'ads', 'instagram', 'facebook', 'whatsapp', 'google', 'other_ads', 'estimated', 'organic', 'links']);
  });
});

describe('wording', () => {
  it('writes the dates the page covers', () => {
    expect(windowText({ from: '2026-11-24', to: '2026-11-30' })).toBe('24 Nov to 30 Nov 2026');
    expect(windowText({ from: '2026-11-30', to: '2026-11-30' })).toBe('30 Nov 2026');
  });
  it('names what the period is compared with', () => {
    expect(previousLabel({ period: 'today', days: 1 })).toBe('yesterday by this time');
    expect(previousLabel({ period: 'yesterday', days: 1 })).toBe('the day before');
    expect(previousLabel({ period: '7d', days: 7 })).toBe('the 7 days before');
    expect(previousLabel({ period: 'custom', days: 1 })).toBe('the day before');
  });
  it('compares with the stretch before', () => {
    expect(changeFromPrevious(1422, 1534, 'the 7 days before')).toEqual({ direction: 'down', text: '7% fewer than the 7 days before (1,534)' });
    expect(changeFromPrevious(300, 200, 'the 7 days before')).toEqual({ direction: 'up', text: '50% more than the 7 days before (200)' });
    expect(changeFromPrevious(200, 100, 'the 7 days before')).toEqual({ direction: 'up', text: '100% more than the 7 days before (100)' });
  });
  it('never writes a percentage above 100: more than double is said as "times"', () => {
    expect(changeFromPrevious(300, 100, 'the 7 days before')).toEqual({ direction: 'up', text: '3 times the 7 days before (100)' });
    expect(changeFromPrevious(250, 100, 'the 7 days before')).toEqual({ direction: 'up', text: '2.5 times the 7 days before (100)' });
    expect(changeFromPrevious(1465, 12, 'the day before').text).toBe('122.1 times the day before (12)');
    expect(changeFromPrevious(0, 500, 'the 7 days before')).toEqual({ direction: 'down', text: '100% fewer than the 7 days before (500)' });
    for (const [now, before] of [[1, 1000], [999, 1000], [1001, 1000], [2000, 1000], [2001, 1000], [50000, 3]]) {
      const text = changeFromPrevious(now, before, 'x').text;
      const shown = text.match(/^(\d+)%/);
      if (shown) expect(Number(shown[1])).toBeLessThanOrEqual(100);
    }
    expect(changeFromPrevious(200, 200, 'the day before').direction).toBe('same');
  });
  it('gives no percentage when there was nothing before, and nothing at all for all time', () => {
    expect(changeFromPrevious(40, 0, 'the 7 days before')).toEqual({ direction: 'new', text: 'None the 7 days before' });
    expect(changeFromPrevious(0, 0, 'the day before').direction).toBe('same');
    expect(changeFromPrevious(3768, null, '')).toEqual({ direction: 'none', text: '' });
  });
  it('writes shares without hiding a small part', () => {
    expect(shareText(1118, 1422)).toBe('79%');
    expect(shareText(3, 1422)).toBe('under 1%');
    expect(shareText(0, 1422)).toBe('0%');
    expect(shareText(5, 0)).toBe('0%');
    expect(shareText(150, 100)).toBe('100%'); // a part bigger than its whole is still written as 100%
  });
  it('gives a daily average only for more than one day', () => {
    expect(perDayText(1422, 7)).toBe('203 a day on average');
    expect(perDayText(33, 7)).toBe('4.7 a day on average');
    expect(perDayText(14, 7)).toBe('2 a day on average');
    expect(perDayText(154, 1)).toBeNull();
  });
  it('has one plain name for first sign-ins', () => expect(SIGN_IN_LABEL).toBe('Signed in Users'));
  it('sets sign-ins beside installs', () => {
    expect(signInRateText(900, 1088)).toBe('83 for every 100 installs');
    expect(signInRateText(1088, 1088)).toBe('100 for every 100 installs');
    expect(signInRateText(1300, 1088)).toBe('More sign-ins than installs in this period'); // never "120 for every 100"
    expect(signInRateText(null, 1088)).toBeNull();
    expect(signInRateText(5, 0)).toBe('No installs in this period to compare with');
    expect(signInRateText(0, 0)).toBeNull();
  });
  it('keeps a small bar visible', () => {
    expect(barWidth(374, 374)).toBe(100);
    expect(barWidth(1, 374)).toBe(3);
    expect(barWidth(0, 374)).toBe(0);
    expect(barWidth(5, 0)).toBe(0);
  });
  it('words the line over the list', () => {
    expect(listSummary(1422, '')).toBe('1,422 installs');
    expect(listSummary(1, '')).toBe('1 install');
    expect(listSummary(359, 'facebook')).toBe('359 installs from Facebook ads');
    expect(listSummary(336, 'organic')).toBe('336 direct installs');
    expect(listSummary(1, 'organic')).toBe('1 direct install');
  });
  it('calls installs with no ad and no link "Direct installs", everywhere', () => {
    expect(SOURCE_OPTIONS.find((s) => s.value === 'organic')!.label).toBe('Direct installs');
    expect(CHART_SERIES.find((s) => s.key === 'organic')!.label).toBe('Direct installs');
    expect(installsTitle('')).toBe('Installs');
    expect(installsTitle('instagram')).toBe('Installs from Instagram ads');
    expect(installsTitle('organic')).toBe('Direct installs');
  });
});

describe('the graph', () => {
  const series = [
    point('2026-11-25T00', { organic: 65, estimated: 230, total: 295, signIns: 243 }),
    point('2026-11-26T00', { organic: 20, instagram: 54, facebook: 52, whatsapp: 1, google: 11, estimated: 67, total: 205, signIns: 186 }),
    point('2026-11-27T00', {}),
  ];
  it('draws every source in exactly one part of the bar', () => {
    const all: SourceKey[] = ['instagram', 'facebook', 'whatsapp', 'google', 'other_ads', 'estimated', 'organic', 'links'];
    for (const k of all) expect(CHART_SERIES.filter((s) => s.sources.includes(k))).toHaveLength(1);
    expect(sourceColor('whatsapp')).toBe(sourceColor('google'));
    expect(sourceColor('instagram')).not.toBe(sourceColor('facebook'));
  });
  it('puts WhatsApp, Google and other networks into one part, and keeps the total', () => {
    const pts = toChartPoints(series);
    expect(pts[1]).toMatchObject({ organic: 20, instagram: 54, facebook: 52, otherAds: 12, estimated: 67, links: 0, total: 205, signIns: 186 });
    for (const p of pts) expect(CHART_SERIES.reduce((n, s) => n + p[s.key], 0)).toBe(p.total);
  });
  it('lists only the parts that have installs', () => {
    expect(usedSeries(toChartPoints(series)).map((s) => s.key)).toEqual(['organic', 'instagram', 'facebook', 'otherAds', 'estimated']);
    expect(usedSeries(toChartPoints([point('2026-11-27T00')]))).toEqual([]);
  });
  it('labels a bar by day, hour or week', () => {
    expect(bucketTick('2026-11-25T00', 'day')).toBe('25 Nov');
    expect(bucketTick('2026-11-30T00', 'hour')).toBe('12 AM');
    expect(bucketTick('2026-11-30T09', 'hour')).toBe('9 AM');
    expect(bucketTick('2026-11-30T12', 'hour')).toBe('12 PM');
    expect(bucketTick('2026-11-30T23', 'hour')).toBe('11 PM');
    expect(bucketTick('2026-11-23T00', 'week')).toBe('23 Nov');
    expect(unitNoun('hour')).toBe('hour');
    expect(unitNoun('week')).toBe('week');
  });
  it('titles the hover card, saying when a day is still running', () => {
    expect(bucketTitle('2026-11-30T09', 'hour', '2026-11-30')).toBe('30 Nov, 9 AM to 10 AM');
    expect(bucketTitle('2026-11-30T23', 'hour', '2026-11-30')).toBe('30 Nov, 11 PM to 12 AM');
    expect(bucketTitle('2026-11-30T00', 'day', '2026-11-30')).toContain('today so far');
    expect(bucketTitle('2026-11-29T00', 'day', '2026-11-30')).not.toContain('today');
    expect(bucketTitle('2026-11-23T00', 'week', '2026-11-30')).toMatch(/^Week starting /);
  });
  it('finds the busiest bar', () => {
    expect(busiest(series, 'day')).toEqual({ label: '25 Nov', count: 295 });
    expect(busiest([point('2026-11-30T11', { total: 31 })], 'hour')).toEqual({ label: '11 AM', count: 31 });
    expect(busiest([point('2026-11-27T00')], 'day')).toBeNull();
  });
});

describe('Meta ad installs by campaign', () => {
  const ads: AdBreakdown = {
    total: 757, decoded: 462, waiting: 0, untracked: 295,
    campaigns: [{ name: 'SL_PAN_IN_CPI_051126_C2', count: 317 }, { name: 'SL_IN_HSM_CPI_041126_C1', count: 145 }],
    adSets: [{ name: 'Salaried 25-40 metros', campaign: 'SL_PAN_IN_CPI_051126_C2', count: 190 }, { name: 'Broad 21-50', campaign: 'SL_IN_HSM_CPI_041126_C1', count: 65 }],
    ads: [{ name: 'Video - loan in 5 minutes', adSet: 'Salaried 25-40 metros', campaign: 'SL_PAN_IN_CPI_051126_C2', count: 97 }],
  };
  it('offers the three levels Ads Manager has', () => expect(AD_LEVEL_OPTIONS.map((l) => l.label)).toEqual(['Campaign', 'Ad set', 'Ad']));
  it('lists campaigns on their own, and says which campaign an ad set or an ad belongs to', () => {
    expect(adLevelRows(ads, 'campaign')[0]).toEqual({ key: 'SL_PAN_IN_CPI_051126_C2', name: 'SL_PAN_IN_CPI_051126_C2', within: null, count: 317 });
    expect(adLevelRows(ads, 'adSet')[0]).toMatchObject({ name: 'Salaried 25-40 metros', within: 'SL_PAN_IN_CPI_051126_C2', count: 190 });
    expect(adLevelRows(ads, 'ad')[0]).toMatchObject({ name: 'Video - loan in 5 minutes', within: 'SL_PAN_IN_CPI_051126_C2 › Salaried 25-40 metros', count: 97 });
  });
  it('gives the same ad set name under two campaigns two different rows', () => {
    const twice: AdBreakdown = { ...ads, adSets: [{ name: 'Broad', campaign: 'A', count: 2 }, { name: 'Broad', campaign: 'B', count: 1 }] };
    expect(new Set(adLevelRows(twice, 'adSet').map((r) => r.key)).size).toBe(2);
  });
  it('explains the installs whose campaign cannot be shown', () => {
    expect(adBreakdownNotes(ads)).toEqual(['295 installs were recorded before campaign details were kept, so their campaign cannot be shown.']);
    expect(adBreakdownNotes({ ...ads, waiting: 30, untracked: 0 })).toEqual([
      "30 installs are stored and waiting for Meta's key. Once the key is set on the server, their campaigns appear here within the hour.",
    ]);
    expect(adBreakdownNotes({ ...ads, waiting: 1, untracked: 1 })).toEqual([
      "1 install is stored and waiting for Meta's key. Once the key is set on the server, its campaign appears here within the hour.",
      '1 install was recorded before campaign details were kept, so its campaign cannot be shown.',
    ]);
    expect(adBreakdownNotes({ ...ads, waiting: 0, untracked: 0 })).toEqual([]);
  });
  it('writes the ad under an install in the list, only when it is known', () => {
    expect(adLineText({ campaign: 'C2', adSet: 'Salaried', ad: 'Video' })).toBe('Campaign: C2 · Ad set: Salaried · Ad: Video');
    expect(adLineText({ campaign: 'C2', adSet: null, ad: null })).toBe('Campaign: C2');
    expect(adLineText({ campaign: null, adSet: null, ad: null })).toBeNull();
    expect(adLineText(null)).toBeNull();
    expect(adLineText(undefined)).toBeNull();
  });
});
