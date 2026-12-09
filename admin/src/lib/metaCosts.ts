// Cost analysis → Meta ads: the shapes the server sends (server lib/metaAdsRead.ts) and the words and numbers the page
// shows. Pure, tested in metaCosts.test.ts. Every amount is rupees; Meta reports spend with two decimals, so unit costs
// (cost per install, per click) are shown with their decimals, never rounded away.

export type MetaPeriod = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';
export const META_PERIODS: { key: MetaPeriod; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom dates' },
];

export interface MetaFilters { period: MetaPeriod; from: string; to: string }
export const DEFAULT_META_FILTERS: MetaFilters = { period: 'all', from: '', to: '' };

export function metaQuery(f: MetaFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ period: f.period, ...extra });
  if (f.period === 'custom') { p.set('from', f.from); p.set('to', f.to); }
  return p.toString();
}

export function customProblem(f: MetaFilters): string | null {
  if (f.period !== 'custom') return null;
  if (!f.from || !f.to) return 'Pick both dates.';
  if (f.from > f.to) return 'The start date is after the end date.';
  return null;
}

export interface Block {
  spend: number; impressions: number; clicks: number; linkClicks: number; installs: number; registrations: number;
  cpi: number | null; cpm: number | null; cpc: number | null; ctr: number | null; cpr: number | null;
}
export interface Change { text: string; dir: 'up' | 'down' | 'same' }
export interface StatusWords { label: string; tone: 'green' | 'amber' | 'red' | 'grey' | 'blue'; raw: string | null }
export interface CampaignRow extends Block {
  id: string; name: string; status: StatusWords; dailyBudget: number | null; lifetimeBudget: number | null; objective: string | null;
  shareOfSpend: number; reach: number | null; ourInstalls: number | null; adsets: number; ads: number;
}
export interface SyncRun { status: string; kind: string; trigger: string; startedAt: string; finishedAt: string | null; error: string | null; rows: number }
export type MetaResultKey = 'storeVisits' | 'installs' | 'appOpens' | 'signUps' | 'offersViewed' | 'applyTaps' | 'otherAppEvents'
  | 'websiteVisits' | 'engagement' | 'videoViews' | 'reactions' | 'saves' | 'comments' | 'shares';

/** "₹13.67 each" for a count bought with `spend`; nothing when the count is 0. */
export function eachText(spend: number, n: number | null | undefined): string {
  return n && n > 0 ? `${rupees(Math.round((spend / n) * 100) / 100)} each` : '';
}

export interface MetaOverview {
  configured: boolean;
  account: { id: string; name: string | null; currency: string | null; timezoneName: string | null; status: number | null; lifetimeSpend: number | null; fetchedAt: string | null; indiaDays: boolean };
  lastRun: SyncRun | null;
  lastSyncedAt: string | null;
  firstDay: string | null;
  everyMinutes: number;
  gstPercent: number;
  window: { period: MetaPeriod; from: string; to: string; days: number; prevFrom: string | null; prevTo: string | null; today: string };
  totals: Block & { spendWithGst: number; reach: number | null; frequency: number | null; reachAvailable: boolean };
  previous: (Block & { spendWithGst: number }) | null;
  change: { spend: Change | null; installs: Change | null; cpi: Change | null } | null;
  quick: { today: Block & { spendWithGst: number }; yesterday: Block & { spendWithGst: number }; allTime: Block & { spendWithGst: number } };
  customers: { newInPeriod: number; costPerNew: number | null; previous: number | null; previousCostPerNew: number | null };
  series: { weekly: boolean; from: string; to: string; points: (Block & { bucket: string })[] };
  campaigns: CampaignRow[];
  /** Every result Meta reported for the period (server lib/metaAds.ts META_RESULTS). */
  results?: Record<MetaResultKey, number>;
  tally: {
    spend: { stored: number; metaLifetime: number | null; matches: boolean | null; gap: number | null; notBilledYet?: number };
    installs: { meta: number; ourReported: number; ourEstimated: number; ourAndroid: number; ourIos: number; decodedAny: boolean; gap: number };
  };
}
export interface AdRow extends Block { id: string; name: string; status: StatusWords; dailyBudget: number | null; lifetimeBudget: number | null; optimizationGoal: string | null }
export interface AdsetRow extends AdRow { ads: AdRow[] }
export interface BreakdownRow extends Block { key1: string; key2: string; label: string; shareOfSpend: number }
export type BreakdownKind = 'age_gender' | 'region' | 'placement' | 'device';
export const BREAKDOWNS: { key: BreakdownKind; label: string; help: string }[] = [
  { key: 'age_gender', label: 'Age & gender', help: 'Who saw the ads, by age group and gender.' },
  { key: 'region', label: 'Region', help: 'The state the person was in when they saw the ad.' },
  { key: 'placement', label: 'Placement', help: 'Facebook or Instagram, and the spot (Feed, Stories, Reels …).' },
  { key: 'device', label: 'Device', help: 'The kind of phone or computer the ad was seen on.' },
];
export interface MetaDashboard {
  configured: boolean; hasData: boolean; lastSyncedAt: string | null; lastRun: SyncRun | null;
  today: Block; yesterday: Block; allTime: Block; last30: Block; newCustomers30: number; costPerNewCustomer30: number | null;
  /** Our own count of installs from Meta ads, all time (App Downloads): Google Play-named, and the 18-26 Nov estimates. */
  ourInstalls?: { ours: number; estimated: number };
  gstPercent?: number; allTimeWithGst?: number;
  results?: Partial<Record<MetaResultKey, number>>;
}

/* ───────────────────────────── numbers ───────────────────────────── */

/** Rupees with the two decimals Meta reports (₹19,145.40). For totals and unit costs alike, so nothing is hidden by rounding. */
export function rupees(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
/** Whole rupees for a tight space (₹19,145). */
export function rupeesWhole(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return '₹' + Math.round(v).toLocaleString('en-IN');
}
export const count = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : Math.round(v).toLocaleString('en-IN'));
/** Click-through rate: clicks per 100 views, one decimal. A share, so never above 100. */
export const rate = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${Math.max(0, Math.min(100, v)).toFixed(2)}%`);
export const times = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${(Math.round(v * 100) / 100).toLocaleString('en-IN')} times`);

/** The budget of a campaign / ad set in words. */
export function budgetText(daily: number | null, lifetime: number | null): string {
  if (daily != null) return `${rupeesWhole(daily)} a day`;
  if (lifetime != null) return `${rupeesWhole(lifetime)} in all`;
  return 'Set on the ad sets';
}

/* ───────────────────────────── words ───────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayText(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export const shortDay = (ymd: string) => { const [, m, d] = ymd.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };

export function windowText(w: { period: MetaPeriod; from: string; to: string; today: string }): string {
  if (w.period === 'today') return `today (${dayText(w.to)})`;
  if (w.period === 'yesterday') return `yesterday (${dayText(w.to)})`;
  if (w.from === w.to) return dayText(w.from);
  return `${dayText(w.from)} – ${dayText(w.to)}${w.to === w.today ? ' (today so far)' : ''}`;
}

/** "Last synced 12 min ago", or why there is nothing. */
export function syncText(o: { configured: boolean; lastSyncedAt: string | null; lastRun: SyncRun | null }, now: number = Date.now()): { text: string; tone: 'ok' | 'warn' | 'off' } {
  if (!o.configured) return { text: 'Meta is not connected yet', tone: 'off' };
  if (o.lastRun?.status === 'running') return { text: 'Syncing with Meta now…', tone: 'ok' };
  const ago = (iso: string) => {
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
  };
  if (o.lastRun?.status === 'failed') {
    return { text: `Last sync failed ${ago(o.lastRun.startedAt)}${o.lastSyncedAt ? ` · numbers from ${ago(o.lastSyncedAt)}` : ''}`, tone: 'warn' };
  }
  if (!o.lastSyncedAt) return { text: 'Waiting for the first sync', tone: 'warn' };
  return { text: `Synced with Meta ${ago(o.lastSyncedAt)}`, tone: 'ok' };
}

/** One sentence that says what happened in the period, for the top of the page. */
export function headline(o: Pick<MetaOverview, 'totals' | 'window' | 'campaigns'>): string {
  const t = o.totals;
  if (t.spend === 0) return 'Meta charged nothing for ads in this period.';
  const running = o.campaigns.filter((c) => c.spend > 0);
  const top = running[0];
  const parts = [`We spent ${rupees(t.spend)} on Meta ads`];
  parts.push(t.installs > 0 ? `and Meta counted ${count(t.installs)} app installs, about ${rupees(t.cpi)} each` : 'and Meta counted no app installs');
  let s = parts.join(' ') + '.';
  if (running.length > 1 && top) s += ` "${top.name}" took ${top.shareOfSpend}% of the money.`;
  else if (top) s += ` All of it went to "${top.name}".`;
  return s;
}

/** How Meta's install count and ours relate, in plain words. */
/**
 * Installs from Meta ads are counted two ways, and the team kept comparing the two (owner, 2026-12-04). One wording for every page
 * (Dashboard, Cost analysis, App Downloads), so the two are never mixed up:
 *   - Meta's count (Ads Manager): installs within 1 day of someone seeing or tapping one of our ads (our ad sets' attribution
 *     window). The number Ads Manager shows and cost per install is worked out from.
 *   - We recorded from Meta ads (Google Play): every install Google Play said came from a Meta ad, even days later, plus the
 *     estimates added for 18-26 Nov, when installs were not being recorded.
 * Neither is wrong: ours is usually higher. Meta reports no iPhone installs, so both are Android.
 */
export const META_COUNT_LABEL = "Meta's count (Ads Manager)";
export const OUR_COUNT_LABEL = 'We recorded from Meta ads (Google Play)';
export const META_COUNT_HELP = 'Installs within 1 day of someone seeing or tapping our ad. Use this for cost per install.';
export const OUR_COUNT_HELP = 'Everyone Google Play says came from a Meta ad, even if they installed days later.';

export interface TwoCounts { meta: number | null; ours: number; estimated: number }

/** The sentence under the two numbers: which is higher, by how much, and why. */
export function twoCountsText(c: TwoCounts): string[] {
  const ours = c.ours + c.estimated;
  if (c.meta == null) return [ours ? 'Meta is not connected, so only our count is shown.' : 'No installs from Meta ads in this period.'];
  if (c.meta === 0 && ours === 0) return ['No installs from Meta ads in this period.'];
  const lines: string[] = [];
  if (ours > c.meta) lines.push(`We recorded ${count(ours - c.meta)} more than Meta. Meta stops counting 1 day after the ad; Google Play still names the ad when someone installs days later.`);
  else if (c.meta > ours) lines.push(`Meta counted ${count(c.meta - ours)} more than we recorded. Meta also counts someone who only saw the ad and installed within a day; Google Play names the ad only when they came through its link.`);
  else lines.push('Both counts are the same.');
  if (c.estimated) lines.push(`${count(c.estimated)} of ours are estimates for 18–26 Nov, when installs were not being recorded.`);
  return lines;
}

/** Short foot for a tight card: "We recorded 2,938 (Google Play)". */
export function ourCountFoot(c: Pick<TwoCounts, 'ours' | 'estimated'>): string {
  return `We recorded ${count(c.ours + c.estimated)} (Google Play)`;
}

/** Which periods have reach (unique people). Reach cannot be added up across days, so custom dates have none. */
export const reachNote = 'Reach counts each person once, so it cannot be added up day by day. It is shown for Today, Yesterday, Last 7 days, Last 30 days and All time.';

/* ───────────────────────────── the graph ───────────────────────────── */

export type ChartMetric = 'spend' | 'installs' | 'cpi' | 'impressions' | 'clicks';
export const CHART_METRICS: { key: ChartMetric; label: string; help: string }[] = [
  { key: 'spend', label: 'Spent', help: 'What Meta charged each day (without GST).' },
  { key: 'installs', label: 'Installs', help: 'App installs Meta credited to the ads each day.' },
  { key: 'cpi', label: 'Per install', help: 'Amount spent ÷ installs, each day. Lower is better.' },
  { key: 'impressions', label: 'Views', help: 'How many times the ads were shown.' },
  { key: 'clicks', label: 'Clicks', help: 'Taps on the ads.' },
];
export function metricValue(p: Block, m: ChartMetric): number | null {
  if (m === 'cpi') return p.cpi;
  return p[m];
}
export function metricText(v: number | null, m: ChartMetric): string {
  return m === 'spend' || m === 'cpi' ? rupees(v) : count(v);
}

/** Fill the days Meta sent nothing for (no delivery) with zeros, so the graph never skips a day. */
export function fillDays<T extends { bucket: string }>(points: T[], from: string, to: string, weekly: boolean, empty: (bucket: string) => T): T[] {
  if (weekly) return points;
  const by = new Map(points.map((p) => [p.bucket, p]));
  const out: T[] = [];
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(by.get(d) ?? empty(d));
  return out;
}

export const EMPTY_BLOCK: Block = { spend: 0, impressions: 0, clicks: 0, linkClicks: 0, installs: 0, registrations: 0, cpi: null, cpm: null, cpc: null, ctr: null, cpr: null };

/** Width (%) of a bar against the biggest in the list. */
export const barPct = (v: number, max: number) => (max > 0 ? Math.max(1.5, Math.min(100, (v / max) * 100)) : 0);
