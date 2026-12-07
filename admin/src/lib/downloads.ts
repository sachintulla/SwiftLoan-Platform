// Pure helpers for the App Downloads page: the filters, the wording of each number, and the shape of the graph.
// No React and no network, so every rule here is covered by downloads.test.ts.
// The counting itself is done by the server (server/src/lib/installAnalytics.ts); nothing here counts installs.

import { DS } from './palette';

/* ───────────────────────────── API shapes ───────────────────────────── */

export type SourceKey = 'instagram' | 'facebook' | 'whatsapp' | 'google' | 'other_ads' | 'estimated' | 'organic' | 'links';
export type DownloadPeriod = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';
export type DownloadUnit = 'hour' | 'day' | 'week';

export type SeriesPoint = Record<SourceKey, number> & { bucket: string; total: number; signIns: number | null };

export interface DownloadsOverview {
  window: { period: DownloadPeriod; from: string; to: string; days: number; unit: DownloadUnit; today: string };
  filters: { platform: string; source: string };
  totals: {
    installs: number; ads: number; organic: number; links: number; estimated: number; android: number; ios: number;
    previous: number | null; signIns: number | null;
  };
  sources: { key: SourceKey; label: string; group: 'ads' | 'organic' | 'links'; count: number }[];
  series: SeriesPoint[];
  /** Meta ad installs by campaign, ad set and ad. Null when the Source filter shows no Meta ad installs. */
  ads: AdBreakdown | null;
  /** Installs from Meta ads, Meta's count beside ours, same India days. Null when the filters cover only part of them. */
  metaCompare?: { meta: number | null; ours: number; estimated: number } | null;
}

export interface AdBreakdown {
  /** Meta ad installs in the period (the estimated rows are left out). */
  total: number;
  /** Of those, the ones whose campaign is known. */
  decoded: number;
  /** The Play text is stored but not opened yet: Meta's key is not set on the server. */
  waiting: number;
  /** Recorded before the Play text was kept, so the campaign can never be known. */
  untracked: number;
  campaigns: { name: string; count: number }[];
  adSets: { name: string; campaign: string; count: number }[];
  ads: { name: string; adSet: string; campaign: string; count: number }[];
}

export interface DownloadListRow {
  id: string; installedAt: string; platform: string; source: SourceKey; sourceLabel: string; campaign: string | null; evidence: string;
  /** The Meta campaign, ad set and ad, once Google Play's text has been opened. */
  ad?: { campaign: string | null; adSet: string | null; ad: string | null } | null;
}

/* ───────────────────────────── filters ───────────────────────────── */

export const PERIOD_OPTIONS: { key: DownloadPeriod; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom dates' },
];
export const DEFAULT_PERIOD: DownloadPeriod = '7d';

export const PLATFORM_OPTIONS: { key: string; label: string }[] = [
  { key: '', label: 'All phones' },
  { key: 'android', label: 'Android' },
  { key: 'ios', label: 'iPhone' },
];

export const SOURCE_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All sources' },
  { value: 'ads', label: 'All ads' },
  { value: 'instagram', label: 'Instagram ads' },
  { value: 'facebook', label: 'Facebook ads' },
  { value: 'whatsapp', label: 'WhatsApp ads' },
  { value: 'google', label: 'Google Ads' },
  { value: 'other_ads', label: 'Other ads' },
  { value: 'estimated', label: 'Meta ads (estimated)' },
  { value: 'organic', label: 'Direct installs' },
  { value: 'links', label: 'Our links' },
];

export interface DownloadFilters { period: DownloadPeriod; from: string; to: string; platform: string; source: string }
export const DEFAULT_FILTERS: DownloadFilters = { period: DEFAULT_PERIOD, from: '', to: '', platform: '', source: '' };

/** A custom range needs both dates, in order. A plain message when it cannot be used yet, otherwise null. */
export function customRangeProblem(f: Pick<DownloadFilters, 'period' | 'from' | 'to'>): string | null {
  if (f.period !== 'custom') return null;
  if (!f.from || !f.to) return 'Choose a From and a To date.';
  if (f.from > f.to) return 'From must be on or before To.';
  return null;
}

/** True when anything differs from how the page opens. */
export function filtersChanged(f: DownloadFilters): boolean {
  return f.period !== DEFAULT_PERIOD || !!f.platform || !!f.source;
}

/** The query string every App Downloads request shares. `withSource` is off for the people list (a person is not a source). */
export function downloadsQuery(f: DownloadFilters, extra: Record<string, string | number | boolean | undefined> = {}, withSource = true): string {
  const p = new URLSearchParams({ period: f.period });
  if (f.period === 'custom') { p.set('from', f.from); p.set('to', f.to); }
  if (f.platform) p.set('platform', f.platform);
  if (withSource && f.source) p.set('source', f.source);
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === '' || v === false) continue;
    p.set(k, v === true ? '1' : String(v));
  }
  return p.toString();
}

/* ───────────────────────────── wording ───────────────────────────── */

const nf = (n: number) => n.toLocaleString('en-IN');
const asDate = (ymd: string) => new Date(`${ymd}T12:00:00`);
const dayMonth = (ymd: string) => asDate(ymd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** "24 Nov to 30 Nov 2026", or one date for a single day. */
export function windowText(w: Pick<DownloadsOverview['window'], 'from' | 'to'>): string {
  const year = asDate(w.to).getFullYear();
  if (w.from === w.to) return `${dayMonth(w.to)} ${year}`;
  return `${dayMonth(w.from)} to ${dayMonth(w.to)} ${year}`;
}

/** What "before" means for each period, for the comparison under the Installs number. */
export function previousLabel(w: Pick<DownloadsOverview['window'], 'period' | 'days'>): string {
  if (w.period === 'today') return 'yesterday by this time';
  if (w.period === 'yesterday') return 'the day before';
  return w.days === 1 ? 'the day before' : `the ${w.days} days before`;
}

export interface Change { direction: 'up' | 'down' | 'same' | 'new' | 'none'; text: string }

/**
 * The line under the Installs number: how this period compares with the stretch just before it.
 * "none" = nothing to compare with (all time). "new" = there were no installs before, so there is no percentage.
 */
export function changeFromPrevious(installs: number, previous: number | null, label: string): Change {
  if (previous === null) return { direction: 'none', text: '' };
  if (previous === 0) return installs === 0 ? { direction: 'same', text: `None, the same as ${label}` } : { direction: 'new', text: `None ${label}` };
  if (installs === previous) return { direction: 'same', text: `The same as ${label}` };
  const up = installs > previous;
  const pct = Math.round((Math.abs(installs - previous) / previous) * 100);
  // No percentage above 100 anywhere in the admin: more than double is written as "2.5 times", which also reads better.
  if (up && pct > 100) {
    const times = Math.round((installs / previous) * 10) / 10;
    return { direction: 'up', text: `${times} times ${label} (${nf(previous)})` };
  }
  return { direction: up ? 'up' : 'down', text: `${Math.min(100, pct)}% ${up ? 'more' : 'fewer'} than ${label} (${nf(previous)})` };
}

/** Whole-number share, 0 to 100. A part that exists but rounds to nothing is shown as "under 1%". */
export function shareText(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0%';
  const pct = Math.min(100, (part / whole) * 100);
  return pct < 1 ? 'under 1%' : `${Math.round(pct)}%`;
}

/** Installs a day, on average. Days are India days; one day has no average. */
export function perDayText(installs: number, days: number): string | null {
  if (days <= 1) return null;
  const avg = installs / days;
  return `${avg >= 10 ? nf(Math.round(avg)) : avg.toFixed(1).replace(/\.0$/, '')} a day on average`;
}

/** The one name for "people who signed in on the app for the first time", on the card, the graph and its hover card. */
export const SIGN_IN_LABEL = 'Signed in Users';

/**
 * "83 for every 100 installs". A sign-in is not tied to an install, so this compares the period's sign-ins with the
 * period's installs. It never says more than 100: when sign-ins pass installs it says so in words.
 */
export function signInRateText(signIns: number | null, installs: number): string | null {
  if (signIns === null) return null;
  if (installs <= 0) return signIns > 0 ? 'No installs in this period to compare with' : null;
  // People who installed earlier can sign in now, so sign-ins can pass installs. "120 for every 100" reads like a
  // percentage above 100, so that case is said in words.
  if (signIns > installs) return 'More sign-ins than installs in this period';
  return `${nf(Math.round((signIns / installs) * 100))} for every 100 installs`;
}

/** Width of a bar, 0 to 100, relative to the biggest row. Anything above zero stays visible. */
export function barWidth(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 0;
  return Math.max(3, Math.round((count / max) * 100));
}

/* ───────────────────────────── the graph ───────────────────────────── */

export type ChartKey = 'organic' | 'links' | 'instagram' | 'facebook' | 'otherAds' | 'estimated';

/**
 * The stacked parts of each bar, bottom to top. WhatsApp, Google Ads and other networks are small, so they share one
 * part ("Other ads"); the source list beside the graph still shows each of them. Colours are the design system's chart set.
 */
export const CHART_SERIES: { key: ChartKey; label: string; color: string; sources: SourceKey[] }[] = [
  { key: 'organic', label: 'Direct installs', color: DS.green400, sources: ['organic'] },
  { key: 'links', label: 'Our links', color: DS.muted, sources: ['links'] },
  { key: 'instagram', label: 'Instagram ads', color: DS.teal600, sources: ['instagram'] },
  { key: 'facebook', label: 'Facebook ads', color: DS.teal900, sources: ['facebook'] },
  { key: 'otherAds', label: 'Other ads', color: DS.tealBright, sources: ['whatsapp', 'google', 'other_ads'] },
  { key: 'estimated', label: 'Meta ads (estimated)', color: DS.teal200, sources: ['estimated'] },
];

/** The colour a source is drawn in, on the graph and in the source list. */
export function sourceColor(key: SourceKey): string {
  return CHART_SERIES.find((s) => s.sources.includes(key))?.color ?? DS.muted;
}

export type ChartPoint = Record<ChartKey, number> & { bucket: string; total: number; signIns: number | null };

export function toChartPoints(series: SeriesPoint[]): ChartPoint[] {
  return series.map((p) => {
    const out = { bucket: p.bucket, total: p.total, signIns: p.signIns } as ChartPoint;
    for (const s of CHART_SERIES) out[s.key] = s.sources.reduce((n, k) => n + (p[k] || 0), 0);
    return out;
  });
}

/** The parts that have at least one install in the period: an empty part gets no legend entry. */
export function usedSeries(points: ChartPoint[]): typeof CHART_SERIES {
  return CHART_SERIES.filter((s) => points.some((p) => p[s.key] > 0));
}

const hourText = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;

/** The label under a bar. A bucket is "YYYY-MM-DDTHH" (India time). */
export function bucketTick(bucket: string, unit: DownloadUnit): string {
  const [ymd, hh] = bucket.split('T');
  if (unit === 'hour') return hourText(Number(hh));
  return dayMonth(ymd);
}

/** The heading of the hover card for a bar. */
export function bucketTitle(bucket: string, unit: DownloadUnit, today: string): string {
  const [ymd, hh] = bucket.split('T');
  if (unit === 'hour') {
    const h = Number(hh);
    return `${dayMonth(ymd)}, ${hourText(h)} to ${hourText((h + 1) % 24)}`;
  }
  const long = asDate(ymd).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (unit === 'week') return `Week starting ${long}`;
  return ymd === today ? `${long} · today so far` : long;
}

export const unitNoun = (unit: DownloadUnit): string => (unit === 'hour' ? 'hour' : unit === 'week' ? 'week' : 'day');

/** The busiest bar of the period, for the line under the graph's title. Null when there were no installs. */
export function busiest(series: SeriesPoint[], unit: DownloadUnit): { label: string; count: number } | null {
  let best: SeriesPoint | null = null;
  for (const p of series) if (p.total > 0 && (!best || p.total > best.total)) best = p;
  if (!best) return null;
  const [ymd] = best.bucket.split('T');
  const label = unit === 'hour' ? bucketTick(best.bucket, unit) : unit === 'week' ? `the week of ${dayMonth(ymd)}` : dayMonth(ymd);
  return { label, count: best.total };
}

/**
 * The heading of the Installs number: "Installs" for every source, "Installs from Instagram ads" for one.
 * Direct installs already say it in their own name.
 */
export function installsTitle(source: string): string {
  if (!source) return 'Installs';
  if (source === 'organic') return 'Direct installs';
  const label = SOURCE_OPTIONS.find((s) => s.value === source)?.label;
  return label ? `Installs from ${label}` : 'Installs';
}

/** The line over the list: "1,422 installs", "359 installs from Facebook ads", "336 direct installs". */
export function listSummary(total: number, source: string): string {
  const what = total === 1 ? 'install' : 'installs';
  if (source === 'organic') return `${nf(total)} direct ${what}`;
  const label = source ? SOURCE_OPTIONS.find((s) => s.value === source)?.label : null;
  return label ? `${nf(total)} ${what} from ${label}` : `${nf(total)} ${what}`;
}

/* ───────────────────────────── installs by campaign ───────────────────────────── */

export type AdLevel = 'campaign' | 'adSet' | 'ad';
export const AD_LEVEL_OPTIONS: { key: AdLevel; label: string }[] = [
  { key: 'campaign', label: 'Campaign' },
  { key: 'adSet', label: 'Ad set' },
  { key: 'ad', label: 'Ad' },
];

/** The rows of the "by campaign" card for one level. `within` says which campaign (and ad set) a row belongs to. */
export function adLevelRows(ads: AdBreakdown, level: AdLevel): { key: string; name: string; within: string | null; count: number }[] {
  if (level === 'campaign') return ads.campaigns.map((c) => ({ key: c.name, name: c.name, within: null, count: c.count }));
  if (level === 'adSet') return ads.adSets.map((a) => ({ key: `${a.campaign}|${a.name}`, name: a.name, within: a.campaign, count: a.count }));
  return ads.ads.map((a) => ({ key: `${a.campaign}|${a.adSet}|${a.name}`, name: a.name, within: `${a.campaign} › ${a.adSet}`, count: a.count }));
}

/** What the card says about Meta ad installs whose campaign it cannot show. Empty when every install has one. */
export function adBreakdownNotes(ads: AdBreakdown): string[] {
  const out: string[] = [];
  const installs = (n: number) => `${nf(n)} ${n === 1 ? 'install' : 'installs'}`;
  if (ads.waiting > 0) {
    out.push(`${installs(ads.waiting)} ${ads.waiting === 1 ? 'is' : 'are'} stored and waiting for Meta's key. Once the key is set on the server, ${ads.waiting === 1 ? 'its campaign appears' : 'their campaigns appear'} here within the hour.`);
  }
  if (ads.untracked > 0) {
    out.push(`${installs(ads.untracked)} ${ads.untracked === 1 ? 'was' : 'were'} recorded before campaign details were kept, so ${ads.untracked === 1 ? 'its campaign' : 'their campaign'} cannot be shown.`);
  }
  return out;
}

/** "Campaign: X · Ad set: Y · Ad: Z" for one install in the list, or null when the ad is not known. */
export function adLineText(ad: DownloadListRow['ad']): string | null {
  if (!ad) return null;
  const parts = [ad.campaign && `Campaign: ${ad.campaign}`, ad.adSet && `Ad set: ${ad.adSet}`, ad.ad && `Ad: ${ad.ad}`].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
