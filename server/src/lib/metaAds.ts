/**
 * Cost analysis → Meta ads: pure rules (no database, no network). Tested in metaAds.test.ts.
 *
 * What Meta sends and how it becomes our rows, which days a sync pulls, how Meta's rate-limit headers are read, and how
 * the stored days become the page's totals and ratios. The network side is lib/metaAdsSync.ts; the reads are
 * lib/metaAdsRead.ts.
 *
 * Read-only by design: the token only needs `ads_read`, and nothing here can change a campaign or spend money.
 */

/* ───────────────────────────── configuration ───────────────────────────── */

/** The SwiftLoan ad account ("swift loan (INR)"). Not a secret; META_AD_ACCOUNT_ID replaces it. */
export const DEFAULT_AD_ACCOUNT_ID = '1045135878411956';

export interface MetaAdsConfig {
  enabled: boolean;
  token: string;
  accountId: string;
  graphVersion: string;
  baseUrl: string;
}

/** Off unless META_ADS_TOKEN is set. The token is never logged, returned or put in a URL (it goes in a header). */
export function metaAdsConfig(env: Record<string, string | undefined> = process.env): MetaAdsConfig {
  const clean = (v: string | undefined) => (v ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  const token = clean(env.META_ADS_TOKEN);
  const accountId = clean(env.META_AD_ACCOUNT_ID).replace(/^act_/, '') || DEFAULT_AD_ACCOUNT_ID;
  return {
    enabled: !!token && env.META_ADS_ENABLED !== 'false',
    token,
    accountId,
    graphVersion: clean(env.META_GRAPH_VERSION) || 'v23.0',
    // Only tests point this elsewhere (a fake Meta server on localhost).
    baseUrl: (clean(env.META_GRAPH_BASE_URL) || 'https://graph.facebook.com').replace(/\/+$/, ''),
  };
}

/* ───────────────────────────── numbers Meta sends ───────────────────────────── */

/** Meta sends money and counts as strings ("19145.40", "83038"). Anything unreadable is 0. */
export function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** Spend in rupees with the two decimals Meta reports. */
export const toRupees = (v: unknown): number => Math.round(toNum(v) * 100) / 100;

/**
 * Budgets and an account's lifetime spend are sent in the currency's smallest unit (Meta's "offset" for INR is 100), while
 * Insights spend is sent in rupees. This is the one place that unit is read; everything we store is rupees.
 */
export const META_BUDGET_OFFSET = 100;
export function budgetToRupees(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = toNum(v);
  return n > 0 ? Math.round(n) / META_BUDGET_OFFSET : null;
}

export interface MetaAction { action_type?: string; value?: string | number }

/** The first of these action types Meta reports. They overlap (an "omni" install includes the app install), so never add them. */
function firstAction(actions: MetaAction[] | undefined, types: string[]): number {
  if (!Array.isArray(actions)) return 0;
  for (const t of types) {
    const hit = actions.find((a) => a?.action_type === t);
    if (hit) return Math.round(toNum(hit.value));
  }
  return 0;
}

/** "Mobile App Installations", the result Ads Manager shows for an app-install campaign. */
export const installsOf = (actions: MetaAction[] | undefined) => firstAction(actions, ['mobile_app_install', 'omni_app_install', 'app_install']);
/** "Complete registration" app events (the app's OTP-verified moment once the app reports events to Meta). */
export const registrationsOf = (actions: MetaAction[] | undefined) =>
  firstAction(actions, ['app_custom_event.fb_mobile_complete_registration', 'omni_complete_registration', 'complete_registration']);

/** Every result Meta reports that the Meta ads page shows, each under one plain key (owner, 2026-12-09: "show
 *  everything we receive from Meta"). Each key lists the action types that mean the same thing, first match wins
 *  (they overlap, never add them). The app events are the ones the app sends to Meta (src/analytics/meta.ts). */
export const META_RESULTS = {
  storeVisits: ['app_store_visit'],
  installs: ['mobile_app_install', 'omni_app_install', 'app_install'],
  appOpens: ['app_custom_event.fb_mobile_activate_app', 'omni_activate_app'],
  signUps: ['app_custom_event.fb_mobile_complete_registration', 'omni_complete_registration', 'complete_registration'],
  offersViewed: ['app_custom_event.fb_mobile_content_view', 'omni_view_content', 'view_content'],
  applyTaps: ['app_custom_event.fb_mobile_initiated_checkout', 'omni_initiated_checkout', 'initiate_checkout'],
  otherAppEvents: ['app_custom_event.other', 'omni_custom'],
  websiteVisits: ['omni_landing_page_view', 'landing_page_view'],
  engagement: ['post_engagement', 'page_engagement'],
  videoViews: ['video_view'],
  reactions: ['post_reaction'],
  saves: ['onsite_conversion.post_save'],
  comments: ['comment'],
  shares: ['post'],
} as const;
export type MetaResultKey = keyof typeof META_RESULTS;

/** Plain counts for every META_RESULTS key from a list of actions (e.g. one period's actions added up per type). */
export function metaResults(actions: MetaAction[] | undefined): Record<MetaResultKey, number> {
  const out = {} as Record<MetaResultKey, number>;
  for (const k of Object.keys(META_RESULTS) as MetaResultKey[]) out[k] = firstAction(actions, [...META_RESULTS[k]]);
  return out;
}

/** One `level=ad, time_increment=1` Insights row. */
export interface InsightRow {
  date_start?: string; date_stop?: string;
  campaign_id?: string; campaign_name?: string; adset_id?: string; adset_name?: string; ad_id?: string; ad_name?: string;
  spend?: string; impressions?: string; clicks?: string; inline_link_clicks?: string; reach?: string; frequency?: string;
  actions?: MetaAction[];
  [k: string]: unknown;
}

export interface DailyRow {
  date: string; campaignId: string; campaignName: string | null; adsetId: string; adsetName: string | null; adId: string; adName: string | null;
  spend: number; impressions: number; clicks: number; linkClicks: number; installs: number; registrations: number; actions: MetaAction[] | null;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A daily Insights row as our row, or null when it names no day or no ad (never stored half-filled). */
export function toDailyRow(r: InsightRow): DailyRow | null {
  const date = r.date_start ?? '';
  if (!YMD.test(date) || !r.ad_id || !r.adset_id || !r.campaign_id) return null;
  return {
    date,
    campaignId: String(r.campaign_id), campaignName: r.campaign_name ?? null,
    adsetId: String(r.adset_id), adsetName: r.adset_name ?? null,
    adId: String(r.ad_id), adName: r.ad_name ?? null,
    spend: toRupees(r.spend),
    impressions: Math.round(toNum(r.impressions)),
    clicks: Math.round(toNum(r.clicks)),
    linkClicks: Math.round(toNum(r.inline_link_clicks)),
    installs: installsOf(r.actions),
    registrations: registrationsOf(r.actions),
    actions: Array.isArray(r.actions) ? r.actions : null,
  };
}

/* ───────────────────────────── breakdowns ───────────────────────────── */

export type BreakdownKind = 'age_gender' | 'region' | 'placement' | 'device';
export const BREAKDOWN_KINDS: BreakdownKind[] = ['age_gender', 'region', 'placement', 'device'];

/** Meta's breakdown names for each kind. Each kind is a separate request: Meta allows only some combinations. */
export const BREAKDOWN_FIELDS: Record<BreakdownKind, [string] | [string, string]> = {
  age_gender: ['age', 'gender'],
  region: ['region'],
  placement: ['publisher_platform', 'platform_position'],
  device: ['impression_device'],
};

export interface BreakdownRow {
  date: string; kind: BreakdownKind; key1: string; key2: string; campaignId: string; adsetId: string;
  spend: number; impressions: number; clicks: number; installs: number;
}

export function toBreakdownRow(kind: BreakdownKind, r: InsightRow): BreakdownRow | null {
  const date = r.date_start ?? '';
  if (!YMD.test(date) || !r.adset_id || !r.campaign_id) return null;
  const [f1, f2] = BREAKDOWN_FIELDS[kind];
  const key1 = String(r[f1] ?? '').trim() || 'unknown';
  const key2 = f2 ? String(r[f2] ?? '').trim() || 'unknown' : '';
  return {
    date, kind, key1, key2, campaignId: String(r.campaign_id), adsetId: String(r.adset_id),
    spend: toRupees(r.spend), impressions: Math.round(toNum(r.impressions)), clicks: Math.round(toNum(r.clicks)), installs: installsOf(r.actions),
  };
}

/** Rows with the same key (Meta can send the same breakdown value twice across pages) are summed, so the unique key holds. */
export function mergeBreakdownRows(rows: BreakdownRow[]): BreakdownRow[] {
  const by = new Map<string, BreakdownRow>();
  for (const r of rows) {
    const k = `${r.adsetId}|${r.date}|${r.kind}|${r.key1}|${r.key2}`;
    const prev = by.get(k);
    if (!prev) { by.set(k, { ...r }); continue; }
    prev.spend = Math.round((prev.spend + r.spend) * 100) / 100;
    prev.impressions += r.impressions; prev.clicks += r.clicks; prev.installs += r.installs;
  }
  return [...by.values()];
}

/** Plain words for a breakdown value. */
export function breakdownLabel(kind: BreakdownKind, key1: string, key2: string): string {
  const cap = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  if (kind === 'age_gender') {
    const g = key2 === 'female' ? 'Women' : key2 === 'male' ? 'Men' : 'Gender not known';
    return `${g}, ${key1 === 'unknown' ? 'age not known' : key1}`;
  }
  if (kind === 'placement') {
    const platform: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', audience_network: 'Audience Network', messenger: 'Messenger', threads: 'Threads' };
    const place: Record<string, string> = {
      feed: 'Feed', story: 'Stories', facebook_stories: 'Stories', instagram_stories: 'Stories', reels: 'Reels', facebook_reels: 'Reels',
      instagram_reels: 'Reels', instagram_explore: 'Explore', instagram_explore_grid_home: 'Explore home', video_feeds: 'Video feeds',
      marketplace: 'Marketplace', search: 'Search', right_hand_column: 'Right column', an_classic: 'Apps & sites', rewarded_video: 'Rewarded video',
      messenger_inbox: 'Inbox', instream_video: 'In-stream video', facebook_profile_feed: 'Profile feed', instagram_profile_feed: 'Profile feed',
    };
    return `${platform[key1] ?? cap(key1)} · ${place[key2] ?? cap(key2)}`;
  }
  if (kind === 'device') {
    const d: Record<string, string> = { android_smartphone: 'Android phone', android_tablet: 'Android tablet', iphone: 'iPhone', ipad: 'iPad', desktop: 'Computer', ipod: 'iPod', other: 'Other' };
    return d[key1] ?? cap(key1);
  }
  return key1 === 'unknown' ? 'Region not known' : key1;
}

/* ───────────────────────────── campaigns, ad sets, ads ───────────────────────────── */

export interface ObjectRow {
  id: string; level: 'campaign' | 'adset' | 'ad'; name: string; campaignId: string | null; adsetId: string | null;
  status: string | null; effectiveStatus: string | null; objective: string | null; optimizationGoal: string | null; bidStrategy: string | null;
  dailyBudget: number | null; lifetimeBudget: number | null;
  startTime: Date | null; stopTime: Date | null; createdTime: Date | null; updatedTime: Date | null;
}

const when = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function toObjectRow(level: ObjectRow['level'], r: Record<string, unknown>): ObjectRow | null {
  if (!r?.id) return null;
  return {
    id: String(r.id), level, name: str(r.name) ?? String(r.id),
    campaignId: level === 'campaign' ? String(r.id) : str(r.campaign_id),
    adsetId: level === 'ad' ? str(r.adset_id) : level === 'adset' ? String(r.id) : null,
    status: str(r.status), effectiveStatus: str(r.effective_status), objective: str(r.objective),
    optimizationGoal: str(r.optimization_goal), bidStrategy: str(r.bid_strategy),
    dailyBudget: budgetToRupees(r.daily_budget), lifetimeBudget: budgetToRupees(r.lifetime_budget),
    startTime: when(r.start_time), stopTime: when(r.stop_time ?? r.end_time), createdTime: when(r.created_time), updatedTime: when(r.updated_time),
  };
}

/** Meta's status in plain words, and the colour family the admin uses for it. */
export function statusInWords(effective: string | null | undefined, configured?: string | null): { label: string; tone: 'green' | 'amber' | 'red' | 'grey' | 'blue' } {
  const s = (effective || configured || '').toUpperCase();
  switch (s) {
    case 'ACTIVE': return { label: 'Running', tone: 'green' };
    case 'PAUSED': return { label: 'Off', tone: 'grey' };
    case 'CAMPAIGN_PAUSED': return { label: 'Off (campaign off)', tone: 'grey' };
    case 'ADSET_PAUSED': return { label: 'Off (ad set off)', tone: 'grey' };
    case 'IN_PROCESS': case 'PENDING_REVIEW': return { label: 'In review', tone: 'blue' };
    case 'PREAPPROVED': return { label: 'Approved, not started', tone: 'blue' };
    case 'WITH_ISSUES': return { label: 'Has a problem', tone: 'amber' };
    case 'PENDING_BILLING_INFO': return { label: 'Waiting for payment details', tone: 'amber' };
    case 'DISAPPROVED': return { label: 'Rejected by Meta', tone: 'red' };
    case 'ARCHIVED': return { label: 'Archived', tone: 'grey' };
    case 'DELETED': return { label: 'Deleted', tone: 'grey' };
    case '': return { label: 'Not known', tone: 'grey' };
    default: return { label: s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' '), tone: 'grey' };
  }
}

/* ───────────────────────────── days a sync pulls ───────────────────────────── */

const DAY_MS = 86_400_000;
export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** The calendar day (YYYY-MM-DD) an instant falls on in a time zone (the ad account's). Unknown zone = India. */
export function dayIn(timeZone: string | null | undefined, at: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  }
}
export function hourIn(timeZone: string | null | undefined, at: Date): number {
  const fmt = (tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(at)) % 24;
  try { return fmt(timeZone || 'Asia/Kolkata'); } catch { return fmt('Asia/Kolkata'); }
}

/** Is the account's day the same as India's day? Asia/Kolkata and its old name Asia/Calcutta are. */
export const isIndiaTimeZone = (tz: string | null | undefined) => !tz || tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta';

/** Split [since, until] into windows of at most `size` days (Meta answers long daily ranges slowly). */
export function chunkDays(since: string, until: string, size: number): { since: string; until: string }[] {
  const out: { since: string; until: string }[] = [];
  if (!YMD.test(since) || !YMD.test(until) || since > until) return out;
  for (let s = since; s <= until; s = addDays(s, size)) {
    const e = addDays(s, size - 1);
    out.push({ since: s, until: e < until ? e : until });
  }
  return out;
}

export type SyncKind = 'regular' | 'restate' | 'backfill';

/**
 * Which days a run pulls.
 *   - backfill: nothing stored yet → from the account's first day to today.
 *   - restate: once a day, after 03:00 account time → the last `restateDays` days again (Meta revises recent days as late
 *     installs are credited to ads).
 *   - regular: today and the 2 days before (further back when the last finished run is older).
 */
export function planSync(args: { today: string; hour: number; firstStoredDay: string | null; accountStartDay: string | null; restatedToday: boolean; restateDays: number; lastOkUntil?: string | null }): { kind: SyncKind; since: string; until: string } {
  const { today } = args;
  if (!args.firstStoredDay) {
    const start = args.accountStartDay && args.accountStartDay <= today ? args.accountStartDay : addDays(today, -36);
    // Meta keeps 37 months of Insights; never ask for more.
    const floor = addDays(today, -(37 * 30));
    return { kind: 'backfill', since: start < floor ? floor : start, until: today };
  }
  if (!args.restatedToday && args.hour >= 3) return { kind: 'restate', since: addDays(today, -(Math.max(1, args.restateDays) - 1)), until: today };
  // A server that was down for a while catches up from the last day a run finished (at most 36 days back).
  let since = addDays(today, -2);
  if (args.lastOkUntil && args.lastOkUntil < since) since = args.lastOkUntil < addDays(today, -36) ? addDays(today, -36) : args.lastOkUntil;
  return { kind: 'regular', since, until: today };
}

export type ReachPeriod = 'today' | 'yesterday' | '7d' | '30d' | 'all';
export const REACH_PERIODS: ReachPeriod[] = ['today', 'yesterday', '7d', '30d', 'all'];

/** The days of each fixed reach period (the same meaning as the period chips on the admin pages). */
export function reachRange(period: ReachPeriod, today: string, firstDay: string): { since: string; until: string } {
  switch (period) {
    case 'today': return { since: today, until: today };
    case 'yesterday': return { since: addDays(today, -1), until: addDays(today, -1) };
    case '7d': return { since: addDays(today, -6), until: today };
    case '30d': return { since: addDays(today, -29), until: today };
    case 'all': return { since: firstDay <= today ? firstDay : today, until: today };
  }
}

/* ───────────────────────────── rate limits and errors ───────────────────────────── */

/**
 * The highest use (0-100) in Meta's usage headers (`x-business-use-case-usage`, `x-ad-account-usage`, `x-app-usage`).
 * A run slows down above 75 and stops asking above 95 until Meta says access is back.
 */
export function usageOf(headers: { get(name: string): string | null }): { pct: number; waitMinutes: number; raw: Record<string, unknown> } {
  let pct = 0;
  let waitMinutes = 0;
  const raw: Record<string, unknown> = {};
  const read = (name: string) => {
    const v = headers.get(name);
    if (!v) return null;
    try { const j = JSON.parse(v); raw[name] = j; return j; } catch { return null; }
  };
  const visit = (o: Record<string, unknown>) => {
    for (const k of ['call_count', 'total_cputime', 'total_time', 'acc_id_util_pct']) {
      const n = toNum(o[k]);
      if (n > pct) pct = n;
    }
    const w = toNum(o.estimated_time_to_regain_access);
    if (w > waitMinutes) waitMinutes = w;
  };
  const buc = read('x-business-use-case-usage');
  if (buc && typeof buc === 'object') for (const list of Object.values(buc as Record<string, unknown>)) {
    if (Array.isArray(list)) for (const o of list) if (o && typeof o === 'object') visit(o as Record<string, unknown>);
  }
  for (const name of ['x-ad-account-usage', 'x-app-usage']) {
    const o = read(name);
    if (o && typeof o === 'object') visit(o as Record<string, unknown>);
  }
  return { pct: Math.min(100, pct), waitMinutes, raw };
}

/** Meta's codes for "too many calls, wait" (retry later) and "the token is no good" (stop, tell an admin). */
export const isRateLimitCode = (code: number | null | undefined) => code != null && [4, 17, 32, 613, 80000, 80003, 80004].includes(code);
export const isTokenCode = (code: number | null | undefined) => code != null && [102, 190, 200, 10, 272].includes(code);

/** A short, plain reason for a failed run, without the token. */
export function syncErrorText(e: { code?: number | null; message?: string | null; status?: number | null }): string {
  if (isTokenCode(e.code)) return 'Meta refused the access token (expired, revoked or missing ads_read). Generate a new one for the system user.';
  if (isRateLimitCode(e.code)) return 'Meta asked us to slow down (rate limit). The next run continues where this one stopped.';
  const msg = (e.message ?? '').replace(/access_token=[^&\s]+/gi, 'access_token=…').slice(0, 300);
  return msg || (e.status ? `Meta answered HTTP ${e.status}` : 'Meta could not be reached');
}

/* ───────────────────────────── totals and ratios ───────────────────────────── */

export interface Totals { spend: number; impressions: number; clicks: number; linkClicks: number; installs: number; registrations: number }
export const ZERO: Totals = { spend: 0, impressions: 0, clicks: 0, linkClicks: 0, installs: 0, registrations: 0 };

export function addTotals(a: Totals, b: Partial<Totals>): Totals {
  return {
    spend: Math.round((a.spend + toNum(b.spend)) * 100) / 100,
    impressions: a.impressions + toNum(b.impressions),
    clicks: a.clicks + toNum(b.clicks),
    linkClicks: a.linkClicks + toNum(b.linkClicks),
    installs: a.installs + toNum(b.installs),
    registrations: a.registrations + toNum(b.registrations),
  };
}

const ratio = (a: number, b: number, k = 1): number | null => (b > 0 ? Math.round((a / b) * k * 100) / 100 : null);

export interface Ratios {
  /** Rupees per install (null when there were none). */
  cpi: number | null;
  /** Rupees per 1,000 impressions. */
  cpm: number | null;
  /** Rupees per click. */
  cpc: number | null;
  /** Clicks per 100 impressions (a share, never above 100). */
  ctr: number | null;
  /** Rupees per "complete registration" event Meta counted. */
  cpr: number | null;
}

export function ratiosOf(t: Totals): Ratios {
  const ctr = ratio(t.clicks, t.impressions, 100);
  return {
    cpi: ratio(t.spend, t.installs),
    cpm: ratio(t.spend, t.impressions, 1000),
    cpc: ratio(t.spend, t.clicks),
    ctr: ctr == null ? null : Math.min(100, ctr),
    cpr: ratio(t.spend, t.registrations),
  };
}

/** Spend with GST added (Meta's numbers exclude it; the invoice adds it). */
export const withGst = (spend: number, gstPct: number) => Math.round(spend * (1 + Math.max(0, gstPct) / 100) * 100) / 100;

/** Change against the period before, in words that never pretend a share can pass 100%. */
export function changeText(now: number, before: number | null): { text: string; dir: 'up' | 'down' | 'same' } | null {
  if (before == null) return null;
  if (before === 0 && now === 0) return { text: 'Same as the period before', dir: 'same' };
  if (before === 0) return { text: 'Nothing in the period before', dir: 'up' };
  const r = now / before;
  if (Math.abs(r - 1) < 0.005) return { text: 'Same as the period before', dir: 'same' };
  if (r >= 2) return { text: `${(Math.round(r * 10) / 10).toLocaleString('en-IN')} times the period before`, dir: 'up' };
  const p = Math.round(Math.abs(r - 1) * 100);
  return { text: `${p}% ${r > 1 ? 'more' : 'less'} than the period before`, dir: r > 1 ? 'up' : 'down' };
}

/**
 * Meta's account total (`amount_spent`) is what Meta has BILLED so far, so it trails today's live spend: on 4 Dec 2026 it equalled the
 * stored days up to yesterday to the paisa while today's ₹415.13 was not in it yet. So it matches when it equals the stored total, or
 * sits between "up to yesterday" and "including today" (`notBilledYet` = the part of today's spend Meta has not added to its total).
 */
export function spendTally(storedSum: number, accountLifetime: number | null, storedToday = 0): { matches: boolean | null; gap: number | null; notBilledYet: number } {
  if (accountLifetime == null) return { matches: null, gap: null, notBilledYet: 0 };
  const r = (v: number) => Math.round(v * 100) / 100;
  const gap = r(accountLifetime - storedSum);
  if (Math.abs(gap) <= 1) return { matches: true, gap, notBilledYet: 0 };
  const lower = storedSum - Math.max(0, storedToday) - 1;
  if (accountLifetime >= lower && accountLifetime < storedSum) return { matches: true, gap, notBilledYet: r(storedSum - accountLifetime) };
  return { matches: false, gap, notBilledYet: 0 };
}
