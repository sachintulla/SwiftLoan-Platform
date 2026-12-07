/**
 * App Downloads analysis: pure rules (no database). Which source an install belongs to, which India days a
 * request covers, and how the counted rows become the page's totals, source list and per-day graph.
 *
 * An install row is anonymous: it carries the phone type, the time, and at most an ad name or one of our own links.
 * So everything here is a COUNT of installs. Nothing here says what a person did afterwards.
 */

/* ───────────────────────────── sources ───────────────────────────── */

export type InstallSourceKey = 'instagram' | 'facebook' | 'whatsapp' | 'google' | 'other_ads' | 'estimated' | 'organic' | 'links';
export type InstallSourceGroup = 'ads' | 'organic' | 'links';

/** Every source the page can show, in display order. */
export const INSTALL_SOURCES: { key: InstallSourceKey; label: string; group: InstallSourceGroup }[] = [
  { key: 'instagram', label: 'Instagram ads', group: 'ads' },
  { key: 'facebook', label: 'Facebook ads', group: 'ads' },
  { key: 'whatsapp', label: 'WhatsApp ads', group: 'ads' },
  { key: 'google', label: 'Google Ads', group: 'ads' },
  { key: 'other_ads', label: 'Other ads', group: 'ads' },
  { key: 'estimated', label: 'Meta ads (estimated)', group: 'ads' },
  { key: 'organic', label: 'Direct installs', group: 'organic' },
  { key: 'links', label: 'Our links', group: 'links' },
];
export const INSTALL_SOURCE_KEYS: InstallSourceKey[] = INSTALL_SOURCES.map((s) => s.key);
/** What the Source filter accepts: nothing (every source), every ad together, or one source. */
export const INSTALL_SOURCE_FILTERS: string[] = ['ads', ...INSTALL_SOURCE_KEYS];

const CAMPAIGN_SOURCE: Record<string, InstallSourceKey> = {
  meta_instagram: 'instagram',
  meta_facebook: 'facebook',
  meta_whatsapp: 'whatsapp',
  meta_messenger: 'whatsapp',
  google_ads: 'google',
  meta_ads_estimated: 'estimated',
};
/** The campaign ids each ad source is stored under (the reverse of CAMPAIGN_SOURCE). */
const SOURCE_CAMPAIGNS: Partial<Record<InstallSourceKey, string[]>> = {};
for (const [campaign, key] of Object.entries(CAMPAIGN_SOURCE)) (SOURCE_CAMPAIGNS[key] ??= []).push(campaign);
const NAMED_CAMPAIGNS = Object.keys(CAMPAIGN_SOURCE);

/**
 * The source of one install.
 *   - It followed one of OUR links (a click of ours was matched, or it carries a link reference): "Our links",
 *     whatever campaign name the link had.
 *   - Otherwise an ad named by Google Play (Instagram / Facebook / WhatsApp / Google Ads / another network).
 *   - Otherwise organic: no ad and no link was named.
 */
export function installSourceOf(r: { campaignId: string | null | undefined; linked: boolean }): InstallSourceKey {
  if (r.linked) return 'links';
  const c = (r.campaignId ?? '').trim();
  if (!c) return 'organic';
  return CAMPAIGN_SOURCE[c] ?? 'other_ads';
}

export const installSourceLabel = (key: string): string => INSTALL_SOURCES.find((s) => s.key === key)?.label ?? 'Not recorded';
export const installSourceGroup = (key: InstallSourceKey): InstallSourceGroup => INSTALL_SOURCES.find((s) => s.key === key)!.group;

/** A readable Source filter value, or '' (every source) for anything else. */
export function parseSourceFilter(v: unknown): string {
  return typeof v === 'string' && INSTALL_SOURCE_FILTERS.includes(v) ? v : '';
}

export function matchesSourceFilter(key: InstallSourceKey, filter: string): boolean {
  if (!filter) return true;
  if (filter === 'ads') return installSourceGroup(key) === 'ads';
  return key === filter;
}

/**
 * The stored campaign ids of the Meta ad installs a Source filter covers, for "installs by campaign". Null = the filter
 * shows no Meta ad installs at all (Google Ads, Direct installs, our links), so there is nothing to break down.
 * The estimated rows are left out: they are not reports from a phone and name no campaign.
 */
export function metaCampaignIdsFor(filter: string): string[] | null {
  const meta: InstallSourceKey[] = ['instagram', 'facebook', 'whatsapp'];
  const keys = !filter || filter === 'ads' ? meta : meta.includes(filter as InstallSourceKey) ? [filter as InstallSourceKey] : [];
  const ids = keys.flatMap((k) => SOURCE_CAMPAIGNS[k] ?? []);
  return ids.length ? ids : null;
}

/** A readable Platform filter value ('android' | 'ios'), or '' for both. */
export function parsePlatformFilter(v: unknown): '' | 'android' | 'ios' {
  return v === 'android' || v === 'ios' ? v : '';
}

type Where = Record<string, unknown>;
/** "Our links": the install carries one of our link references (a click id or a referrer token). The ONE rule for it. */
export const LINKED: Where = { OR: [{ clickId: { not: null } }, { referrer: { not: null } }] };
/** Everything else: the exact complement of LINKED. */
export const NOT_LINKED: Where = { clickId: null, referrer: null };

/**
 * The database filter for a Source filter value: the SAME rule as installSourceOf, written as a query, so the list can be
 * paged in the database. A test runs both over the same rows and fails if they ever disagree. '' = no filter.
 */
export function sourceWhere(filter: string): Where {
  switch (filter) {
    case '': return {};
    case 'links': return LINKED;
    case 'organic': return { ...NOT_LINKED, OR: [{ campaignId: null }, { campaignId: '' }] };
    case 'ads': return { ...NOT_LINKED, campaignId: { not: null }, NOT: { campaignId: '' } };
    case 'other_ads': return { ...NOT_LINKED, campaignId: { not: null }, NOT: { campaignId: { in: ['', ...NAMED_CAMPAIGNS] } } };
    default: {
      const campaigns = SOURCE_CAMPAIGNS[filter as InstallSourceKey];
      return campaigns ? { ...NOT_LINKED, campaignId: { in: campaigns } } : {};
    }
  }
}

/* ───────────────────────────── the period ───────────────────────────── */

export type InstallPeriod = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';
export type InstallUnit = 'hour' | 'day' | 'week';
export const INSTALL_PERIODS: InstallPeriod[] = ['today', 'yesterday', '7d', '30d', 'all', 'custom'];

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000; // India is UTC+5:30 all year

export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** The India day (YYYY-MM-DD) an instant falls on. */
export const indiaDay = (at: Date): string => new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
/** The instant an India day starts. */
export const indiaDayStart = (ymd: string): Date => new Date(Date.parse(`${ymd}T00:00:00Z`) - IST_MS);
/** An instant as the UTC text the database column holds ("2026-11-24 18:30:00.000"): compared as a plain timestamp, so the session's time zone cannot shift it. */
export const dbTime = (at: Date): string => at.toISOString().replace('T', ' ').replace('Z', '');

export interface InstallWindow {
  period: InstallPeriod;
  /** India days, both included. */
  from: string;
  to: string;
  days: number;
  /** Instants: [start, end). `end` is now when the window includes today, so a count never reaches into the future. */
  start: Date;
  end: Date;
  /** What one bar of the graph covers. */
  unit: InstallUnit;
  /** The stretch of the same length just before, cut at the same time of day, for "compared with before". Null for all time. */
  prev: { start: Date; end: Date } | null;
}

/** Longest stretch drawn one bar per day; a longer one is drawn per week. */
export const DAY_BARS_MAX = 92;

/**
 * The India days a request covers.
 *   today / yesterday: that one day (drawn per hour).
 *   7d / 30d: that many India days ENDING TODAY (today included).
 *   all: from the first install we hold (`firstDay`) to today.
 *   custom: `from` and `to` (YYYY-MM-DD), swapped if reversed, never past today. Unreadable dates mean the last 7 days.
 */
export function installWindow(q: { period?: unknown; from?: unknown; to?: unknown }, now: Date, firstDay: string | null): InstallWindow {
  const today = indiaDay(now);
  let period: InstallPeriod = typeof q.period === 'string' && (INSTALL_PERIODS as string[]).includes(q.period) ? (q.period as InstallPeriod) : '7d';
  let from = today;
  let to = today;
  if (period === 'custom') {
    const f = typeof q.from === 'string' && YMD.test(q.from) ? q.from : null;
    const t = typeof q.to === 'string' && YMD.test(q.to) ? q.to : null;
    if (f && t) {
      from = f <= t ? f : t;
      to = f <= t ? t : f;
      if (to > today) to = today;
      if (from > to) from = to;
    } else {
      period = '7d';
    }
  }
  if (period === 'yesterday') { from = addDays(today, -1); to = from; }
  if (period === '7d') from = addDays(today, -6);
  if (period === '30d') from = addDays(today, -29);
  if (period === 'all') from = firstDay && YMD.test(firstDay) && firstDay <= today ? firstDay : today;

  const days = dayDiff(from, to) + 1;
  const start = indiaDayStart(from);
  const dayEnd = indiaDayStart(addDays(to, 1));
  const end = to === today && now.getTime() < dayEnd.getTime() ? now : dayEnd;
  const unit: InstallUnit = days === 1 ? 'hour' : days <= DAY_BARS_MAX ? 'day' : 'week';
  const prev = period === 'all' ? null : { start: new Date(start.getTime() - days * DAY_MS), end: new Date(end.getTime() - days * DAY_MS) };
  return { period, from, to, days, start, end, unit, prev };
}

/** The label of the bar an instant falls in, for a unit (see windowBuckets). */
export function bucketOf(at: Date, unit: InstallUnit): string {
  const local = new Date(at.getTime() + IST_MS).toISOString();
  const day = local.slice(0, 10);
  if (unit === 'hour') return `${day}T${local.slice(11, 13)}`;
  return `${unit === 'week' ? weekStart(day) : day}T00`;
}

/** The Monday (YYYY-MM-DD) of the week an India day is in, the way Postgres date_trunc('week') cuts weeks. */
export function weekStart(ymd: string): string {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -((dow + 6) % 7));
}

/**
 * Every bar of the graph for a window, in order, as the database labels them ("2026-11-24T00" for a day or a week,
 * "2026-11-24T09" for an hour), so a bar with no installs is still drawn at zero.
 */
export function windowBuckets(w: Pick<InstallWindow, 'from' | 'to' | 'unit'>): string[] {
  const out: string[] = [];
  if (w.unit === 'hour') {
    for (let h = 0; h < 24; h++) out.push(`${w.from}T${String(h).padStart(2, '0')}`);
    return out;
  }
  if (w.unit === 'day') {
    for (let d = w.from; d <= w.to; d = addDays(d, 1)) out.push(`${d}T00`);
    return out;
  }
  for (let d = weekStart(w.from); d <= w.to; d = addDays(d, 7)) out.push(`${d}T00`);
  return out;
}

/* ───────────────────────────── adding it up ───────────────────────────── */

/** One counted group from the database. `bucket` is omitted where only totals are needed. */
export interface CountedInstalls { bucket?: string; platform: string; campaignId: string | null; linked: boolean; n: number }

/**
 * Installs from Meta ads, two counts (owner, 2026-12-04: the team compared App Downloads with Ads Manager and saw a "mismatch").
 *   - Meta's count = what Ads Manager shows: installs within Meta's attribution window (1 day after a click or view on our ad sets).
 *   - Our count = installs Google Play said came from a Meta ad, whenever they installed, plus the estimated rows for 18-26 Nov.
 * Shown side by side only where they cover the same installs: every source (or all ads), and not iPhone only.
 */
export const META_PLAY_CAMPAIGNS = ['meta_instagram', 'meta_facebook', 'meta_whatsapp', 'meta_messenger'];
export function showsMetaCompare(source: string, platform: string): boolean {
  return (source === '' || source === 'ads') && platform !== 'ios';
}
export function ourMetaInstalls(rows: CountedInstalls[]): { ours: number; estimated: number } {
  let ours = 0, estimated = 0;
  for (const r of rows) {
    if (r.linked) continue;
    if (r.campaignId === 'meta_ads_estimated') estimated += Number(r.n);
    else if (r.campaignId && META_PLAY_CAMPAIGNS.includes(r.campaignId)) ours += Number(r.n);
  }
  return { ours, estimated };
}

export type SourceCounts = Record<InstallSourceKey, number>;
const zeroCounts = (): SourceCounts => ({ instagram: 0, facebook: 0, whatsapp: 0, google: 0, other_ads: 0, estimated: 0, organic: 0, links: 0 });

export interface InstallSeriesPoint extends SourceCounts { bucket: string; total: number; signIns: number | null }

export interface InstallOverview {
  totals: {
    installs: number;
    ads: number;
    organic: number;
    links: number;
    /** Of `ads`, the rows added by hand as an estimate (18 to 26 Nov 2026), so the page can say so. */
    estimated: number;
    android: number;
    ios: number;
    /** Installs in the stretch just before, same filters. Null for all time. */
    previous: number | null;
    /** People who signed in on the app for the first time in the window. Null when a Source filter is on (a sign-in cannot be tied to a source). */
    signIns: number | null;
  };
  /** Every source with at least one install in the period (Platform filter applied, Source filter NOT applied), biggest first. */
  sources: { key: InstallSourceKey; label: string; group: InstallSourceGroup; count: number }[];
  series: InstallSeriesPoint[];
}

const count = (n: unknown): number => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.round(Number(n)) : 0);

/**
 * The page's numbers from the counted rows.
 *   rows     installs in the window, counted per bar / platform / campaign / linked (Platform filter already applied).
 *   previous installs in the stretch before, counted per campaign / linked. Null = no comparison.
 *   signIns  first app sign-ins per bar. Null = not asked for.
 */
export function buildInstallOverview(args: {
  rows: CountedInstalls[];
  buckets: string[];
  source: string;
  previous: CountedInstalls[] | null;
  signIns: { bucket: string; n: number }[] | null;
  /** The bar "now" falls in. Later bars have not happened yet, so their sign-in line is left blank instead of drawn at zero. */
  nowBucket?: string;
}): InstallOverview {
  const { rows, buckets, source } = args;
  const bySource = zeroCounts();
  const totals = { installs: 0, ads: 0, organic: 0, links: 0, estimated: 0, android: 0, ios: 0 };
  const points = new Map<string, InstallSeriesPoint>(buckets.map((b) => [b, { bucket: b, ...zeroCounts(), total: 0, signIns: null }]));

  for (const r of rows) {
    const n = count(r.n);
    if (!n) continue;
    const key = installSourceOf(r);
    bySource[key] += n; // the source list is never narrowed by the Source filter
    if (!matchesSourceFilter(key, source)) continue;
    totals.installs += n;
    totals[installSourceGroup(key)] += n;
    if (key === 'estimated') totals.estimated += n;
    if (r.platform === 'android') totals.android += n;
    else if (r.platform === 'ios') totals.ios += n;
    const p = r.bucket ? points.get(r.bucket) : undefined;
    if (p) { p[key] += n; p.total += n; }
  }

  // A sign-in cannot be tied to a source, so it is only shown when every source is on the page.
  const withSignIns = !source && args.signIns !== null;
  let signInTotal = 0;
  if (withSignIns) {
    for (const p of points.values()) p.signIns = args.nowBucket && p.bucket > args.nowBucket ? null : 0;
    for (const s of args.signIns ?? []) {
      const n = count(s.n);
      signInTotal += n;
      const p = points.get(s.bucket);
      if (p) p.signIns = (p.signIns ?? 0) + n;
    }
  }

  const previous = args.previous === null
    ? null
    : args.previous.reduce((sum, r) => sum + (matchesSourceFilter(installSourceOf(r), source) ? count(r.n) : 0), 0);

  return {
    totals: { ...totals, previous, signIns: withSignIns ? signInTotal : null },
    sources: INSTALL_SOURCES
      .map((s, order) => ({ key: s.key, label: s.label, group: s.group, count: bySource[s.key], order }))
      .filter((s) => s.count > 0)
      .sort((a, b) => b.count - a.count || a.order - b.order)
      .map(({ order: _order, ...s }) => s),
    series: buckets.map((b) => points.get(b)!),
  };
}

/** How we know where an install came from, in plain words, for one row of the list. */
export function installEvidence(r: { campaignId: string | null; linked: boolean; matchMethod: string | null }): string {
  const key = installSourceOf(r);
  if (key === 'estimated') return 'An estimate, not a report from a phone';
  if (key === 'links') {
    if (r.matchMethod === 'play_referrer') return 'Google Play named our link';
    if (r.matchMethod === 'clipboard') return 'The iPhone carried our link';
    if (r.matchMethod === 'ip_window') return 'Probable: same network just after our link was opened';
    return 'It carried our link reference';
  }
  if (key === 'organic') return 'No ad and no link was named';
  return 'Google Play named the ad';
}
