/**
 * Cost analysis → Meta ads: the ONLY code that talks to Meta. It copies the ad account into our tables
 * (MetaAdAccount / MetaAdObject / MetaAdDaily / MetaAdBreakdownDaily / MetaAdReach) so the admin pages never wait on Meta.
 *
 * - Read-only: GET requests with an `ads_read` token. Nothing here can change a campaign or spend money.
 * - The token travels in the Authorization header, never in a URL, so it cannot reach a log (ApiLog keeps failed calls).
 * - Every call has a 20 s limit and up to 3 tries; "slow down" answers wait and retry, a bad token stops the run.
 * - A re-pulled window REPLACES its days (delete + insert in one transaction), so re-running never double counts and an
 *   ad whose spend Meta moved to another day does not keep its old row.
 * - One run at a time (in this process, and a run younger than 20 minutes in the table blocks another).
 * Rules (days, parsing, rate limits) are pure in metaAds.ts.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { recordApiLog } from './apiLog.js';
import { scoped } from './log.js';
import { timing } from './timings.js';
import {
  BREAKDOWN_FIELDS, BREAKDOWN_KINDS, REACH_PERIODS, addDays, budgetToRupees, chunkDays, dayIn, hourIn, isRateLimitCode, isTokenCode,
  mergeBreakdownRows, metaAdsConfig, planSync, reachRange, syncErrorText, toBreakdownRow, toDailyRow, toNum, toObjectRow, usageOf,
  type BreakdownRow, type DailyRow, type InsightRow, type MetaAdsConfig, type ObjectRow, type SyncKind,
} from './metaAds.js';

const log = scoped('meta-ads');

const CALL_TIMEOUT_MS = 20_000;
const RETRY_WAITS_MS = [2_000, 10_000, 30_000];
const STALE_RUN_MS = 20 * 60_000;
const INSIGHT_FIELDS = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,inline_link_clicks,actions';

export class MetaApiError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: number | null, readonly subcode: number | null) { super(message); }
}

const sleep = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));
/** Tests set this to skip real waits. */
let waitFn: (ms: number) => Promise<void> = sleep;
export function __setMetaWait(fn: (ms: number) => Promise<void>) { waitFn = fn; }

interface Ctx { cfg: MetaAdsConfig; calls: number; usage: Record<string, unknown> | null }

/** One GET to the Graph API. Retries "slow down" and server errors; throws MetaApiError otherwise. */
async function graphGet<T>(ctx: Ctx, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${ctx.cfg.baseUrl}/${ctx.cfg.graphVersion}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let lastErr: MetaApiError | null = null;
  for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
    const started = Date.now();
    let status: number | null = null;
    let body: unknown = null;
    try {
      ctx.calls += 1;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${ctx.cfg.token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
      status = res.status;
      const usage = usageOf(res.headers);
      if (Object.keys(usage.raw).length) ctx.usage = { ...usage.raw, pct: usage.pct };
      const text = await res.text();
      try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 500); }
      if (res.ok) {
        // Close to Meta's limit: pause before the next call instead of being cut off.
        if (usage.pct >= 95) await waitFn(Math.min(60_000, Math.max(5_000, usage.waitMinutes * 60_000)));
        else if (usage.pct >= 75) await waitFn(2_000);
        return body as T;
      }
      const e = (body as { error?: { message?: string; code?: number; error_subcode?: number } } | null)?.error;
      lastErr = new MetaApiError(e?.message ?? `HTTP ${res.status}`, res.status, e?.code ?? null, e?.error_subcode ?? null);
    } catch (err) {
      if (err instanceof MetaApiError) throw err;
      lastErr = new MetaApiError((err as Error)?.name === 'TimeoutError' ? 'Meta did not answer within 20 seconds' : String((err as Error)?.message ?? err), status, null, null);
    }
    recordApiLog({
      direction: 'outbound', source: 'meta_ads', target: 'meta', method: 'GET', url: url.toString(), status: status ?? 0,
      durationMs: Date.now() - started, responseBody: body, error: lastErr.message, meta: { attempt, code: lastErr.code },
    });
    const retryable = isRateLimitCode(lastErr.code) || lastErr.status == null || lastErr.status === 0 || (lastErr.status ?? 0) >= 500;
    if (isTokenCode(lastErr.code) || !retryable || attempt === RETRY_WAITS_MS.length) throw lastErr;
    await waitFn(RETRY_WAITS_MS[attempt]);
  }
  throw lastErr ?? new MetaApiError('Meta could not be reached', null, null, null);
}

/** Every page of a list answer, following Meta's `after` cursor (not `paging.next`, which could carry a token). */
async function graphAll<T>(ctx: Ctx, path: string, params: Record<string, string>, maxPages = 200): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const res: { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } } =
      await graphGet(ctx, path, after ? { ...params, after } : params);
    out.push(...(res?.data ?? []));
    const next = res?.paging?.next ? res.paging.cursors?.after ?? null : null;
    if (!next || next === after) break;
    after = next;
  }
  return out;
}

const act = (cfg: MetaAdsConfig) => `act_${cfg.accountId}`;
const ymdDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/* ───────────────────────────── pieces of a run ───────────────────────────── */

async function syncAccount(ctx: Ctx): Promise<{ timezoneName: string | null }> {
  const a = await graphGet<Record<string, unknown>>(ctx, act(ctx.cfg), { fields: 'name,currency,timezone_name,account_status,amount_spent' });
  const data = {
    name: (a.name as string) ?? null,
    currency: (a.currency as string) ?? null,
    timezoneName: (a.timezone_name as string) ?? null,
    accountStatus: a.account_status == null ? null : Math.round(toNum(a.account_status)),
    // Lifetime spend comes in the same smallest unit as budgets.
    amountSpent: a.amount_spent == null ? null : new Prisma.Decimal(budgetToRupees(a.amount_spent) ?? 0),
    fetchedAt: new Date(),
  };
  await prisma.metaAdAccount.upsert({ where: { id: ctx.cfg.accountId }, create: { id: ctx.cfg.accountId, ...data }, update: data });
  return { timezoneName: data.timezoneName };
}

async function syncObjects(ctx: Ctx): Promise<{ rows: number; firstDay: string | null }> {
  const common = 'id,name,status,effective_status,created_time,updated_time';
  const [campaigns, adsets, ads] = await Promise.all([
    graphAll<Record<string, unknown>>(ctx, `${act(ctx.cfg)}/campaigns`, { fields: `${common},objective,daily_budget,lifetime_budget,bid_strategy,start_time,stop_time`, limit: '200' }),
    graphAll<Record<string, unknown>>(ctx, `${act(ctx.cfg)}/adsets`, { fields: `${common},campaign_id,optimization_goal,daily_budget,lifetime_budget,bid_strategy,start_time,end_time`, limit: '200' }),
    graphAll<Record<string, unknown>>(ctx, `${act(ctx.cfg)}/ads`, { fields: `${common},campaign_id,adset_id`, limit: '200' }),
  ]);
  const rows: ObjectRow[] = [
    ...campaigns.map((r) => toObjectRow('campaign', r)),
    ...adsets.map((r) => toObjectRow('adset', r)),
    ...ads.map((r) => toObjectRow('ad', r)),
  ].filter((r): r is ObjectRow => !!r);
  const dec = (n: number | null) => (n == null ? null : new Prisma.Decimal(n));
  // Upserts in one transaction; nothing is deleted (a removed campaign's days still need its name).
  await prisma.$transaction(rows.map((r) => {
    const data = {
      accountId: ctx.cfg.accountId, level: r.level, name: r.name, campaignId: r.campaignId, adsetId: r.adsetId, status: r.status,
      effectiveStatus: r.effectiveStatus, objective: r.objective, optimizationGoal: r.optimizationGoal, bidStrategy: r.bidStrategy,
      dailyBudget: dec(r.dailyBudget), lifetimeBudget: dec(r.lifetimeBudget), startTime: r.startTime, stopTime: r.stopTime,
      createdTime: r.createdTime, updatedTime: r.updatedTime, fetchedAt: new Date(),
    };
    return prisma.metaAdObject.upsert({ where: { id: r.id }, create: { id: r.id, ...data }, update: data });
  }));
  const created = rows.map((r) => r.createdTime ?? r.startTime).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  return { rows: rows.length, firstDay: created ? created.toISOString().slice(0, 10) : null };
}

function insightParams(since: string, until: string, level: 'ad' | 'adset', extra: Record<string, string> = {}): Record<string, string> {
  return {
    level, time_increment: '1', time_range: JSON.stringify({ since, until }), fields: INSIGHT_FIELDS, limit: '500',
    // Same attribution and report time as Ads Manager shows (the ad set's own setting), so the numbers match what people see there.
    use_unified_attribution_setting: 'true', ...extra,
  };
}

async function syncDaily(ctx: Ctx, since: string, until: string): Promise<number> {
  let written = 0;
  for (const w of chunkDays(since, until, 31)) {
    const raw = await graphAll<InsightRow>(ctx, `${act(ctx.cfg)}/insights`, insightParams(w.since, w.until, 'ad'));
    const rows = raw.map(toDailyRow).filter((r): r is DailyRow => !!r);
    await prisma.$transaction([
      prisma.metaAdDaily.deleteMany({ where: { accountId: ctx.cfg.accountId, date: { gte: ymdDate(w.since), lte: ymdDate(w.until) } } }),
      prisma.metaAdDaily.createMany({
        data: rows.map((r) => ({
          accountId: ctx.cfg.accountId, date: ymdDate(r.date), campaignId: r.campaignId, campaignName: r.campaignName, adsetId: r.adsetId,
          adsetName: r.adsetName, adId: r.adId, adName: r.adName, spend: new Prisma.Decimal(r.spend), impressions: r.impressions,
          clicks: r.clicks, linkClicks: r.linkClicks, installs: r.installs, registrations: r.registrations,
          actions: (r.actions ?? undefined) as Prisma.InputJsonValue | undefined,
        })),
        skipDuplicates: true,
      }),
    ]);
    written += rows.length;
  }
  return written;
}

async function syncBreakdowns(ctx: Ctx, since: string, until: string): Promise<number> {
  let written = 0;
  for (const w of chunkDays(since, until, 31)) {
    for (const kind of BREAKDOWN_KINDS) {
      const raw = await graphAll<InsightRow>(ctx, `${act(ctx.cfg)}/insights`, insightParams(w.since, w.until, 'adset', {
        fields: 'campaign_id,adset_id,spend,impressions,clicks,actions', breakdowns: BREAKDOWN_FIELDS[kind].join(','),
      }));
      const rows = mergeBreakdownRows(raw.map((r) => toBreakdownRow(kind, r)).filter((r): r is BreakdownRow => !!r));
      await prisma.$transaction([
        prisma.metaAdBreakdownDaily.deleteMany({ where: { accountId: ctx.cfg.accountId, kind, date: { gte: ymdDate(w.since), lte: ymdDate(w.until) } } }),
        prisma.metaAdBreakdownDaily.createMany({
          data: rows.map((r) => ({
            accountId: ctx.cfg.accountId, date: ymdDate(r.date), kind: r.kind, key1: r.key1, key2: r.key2, campaignId: r.campaignId,
            adsetId: r.adsetId, spend: new Prisma.Decimal(r.spend), impressions: r.impressions, clicks: r.clicks, installs: r.installs,
          })),
          skipDuplicates: true,
        }),
      ]);
      written += rows.length;
    }
  }
  return written;
}

/** Reach for the fixed periods, for the account and each campaign (reach is unique people, so it is never added up). */
async function syncReach(ctx: Ctx, today: string, firstDay: string): Promise<number> {
  let written = 0;
  for (const period of REACH_PERIODS) {
    const r = reachRange(period, today, firstDay);
    const base = { time_range: JSON.stringify({ since: r.since, until: r.until }), fields: 'campaign_id,reach,impressions,frequency', limit: '500', use_unified_attribution_setting: 'true' };
    const [account, campaigns] = await Promise.all([
      graphAll<InsightRow>(ctx, `${act(ctx.cfg)}/insights`, { ...base, level: 'account', fields: 'reach,impressions,frequency' }),
      graphAll<InsightRow>(ctx, `${act(ctx.cfg)}/insights`, { ...base, level: 'campaign' }),
    ]);
    const rows = [
      { scope: 'account', objectId: ctx.cfg.accountId, row: account[0] ?? null },
      ...campaigns.filter((c) => c.campaign_id).map((c) => ({ scope: 'campaign', objectId: String(c.campaign_id), row: c })),
    ];
    await prisma.$transaction([
      // A campaign with no delivery in the period has no row in Meta's answer: drop its old number for the period.
      prisma.metaAdReach.deleteMany({ where: { accountId: ctx.cfg.accountId, period } }),
      prisma.metaAdReach.createMany({
        data: rows.map(({ scope, objectId, row }) => ({
          accountId: ctx.cfg.accountId, scope, objectId, period, since: ymdDate(r.since), until: ymdDate(r.until),
          reach: Math.round(toNum(row?.reach)), impressions: Math.round(toNum(row?.impressions)),
          frequency: row?.frequency == null ? null : toNum(row.frequency),
        })),
        skipDuplicates: true,
      }),
    ]);
    written += rows.length;
  }
  return written;
}

/* ───────────────────────────── a run ───────────────────────────── */

let running = false;
/** Bumped after every finished run so the admin read cache drops what it holds. */
let generation = 0;
export const metaSyncGeneration = () => generation;

export type MetaSyncResult =
  | { status: 'skipped'; reason: 'not_configured' | 'already_running' | 'not_due' }
  | { status: 'ok' | 'failed'; runId: string; kind: SyncKind; rows: number; error?: string };

/** One sync. `trigger: 'manual'` is the admin's "Sync now"; the job passes 'job'. Never throws. */
export async function runMetaSync(opts: { trigger?: 'job' | 'manual'; now?: Date; env?: Record<string, string | undefined> } = {}): Promise<MetaSyncResult> {
  const cfg = metaAdsConfig(opts.env);
  if (!cfg.enabled) return { status: 'skipped', reason: 'not_configured' };
  if (running) return { status: 'skipped', reason: 'already_running' };
  const now = opts.now ?? new Date();
  const busy = await prisma.metaSyncRun.findFirst({ where: { status: 'running', startedAt: { gte: new Date(now.getTime() - STALE_RUN_MS) } }, select: { id: true } });
  if (busy) return { status: 'skipped', reason: 'already_running' };

  running = true;
  const ctx: Ctx = { cfg, calls: 0, usage: null };
  const run = await prisma.metaSyncRun.create({ data: { kind: 'regular', trigger: opts.trigger ?? 'job', startedAt: now } });
  let kind: SyncKind = 'regular';
  let rows = 0;
  try {
    const { timezoneName } = await syncAccount(ctx);
    const objects = await syncObjects(ctx);
    rows += objects.rows;

    const today = dayIn(timezoneName, now);
    const [first, restated, lastOk] = await Promise.all([
      prisma.metaAdDaily.findFirst({ where: { accountId: cfg.accountId }, orderBy: { date: 'asc' }, select: { date: true } }),
      prisma.metaSyncRun.findFirst({ where: { kind: { in: ['restate', 'backfill'] }, status: 'ok', startedAt: { gte: new Date(now.getTime() - 26 * 3_600_000) } }, orderBy: { startedAt: 'desc' }, select: { until: true, startedAt: true } }),
      prisma.metaSyncRun.findFirst({ where: { status: 'ok', until: { not: null } }, orderBy: { startedAt: 'desc' }, select: { until: true } }),
    ]);
    const firstStoredDay = first ? first.date.toISOString().slice(0, 10) : null;
    const restatedToday = !!restated && dayIn(timezoneName, restated.startedAt) === today;
    const plan = planSync({
      today, hour: hourIn(timezoneName, now), firstStoredDay, accountStartDay: objects.firstDay, restatedToday,
      restateDays: timing.num('meta.restateDays'), lastOkUntil: lastOk?.until ? lastOk.until.toISOString().slice(0, 10) : null,
    });
    kind = plan.kind;
    await prisma.metaSyncRun.update({ where: { id: run.id }, data: { kind, since: ymdDate(plan.since), until: ymdDate(plan.until) } });

    rows += await syncDaily(ctx, plan.since, plan.until);
    rows += await syncBreakdowns(ctx, plan.since, plan.until);
    rows += await syncReach(ctx, today, firstStoredDay && firstStoredDay < plan.since ? firstStoredDay : plan.since);

    await prisma.metaSyncRun.update({ where: { id: run.id }, data: { status: 'ok', rows, calls: ctx.calls, usage: (ctx.usage ?? undefined) as Prisma.InputJsonValue | undefined, finishedAt: new Date() } });
    log.info('synced', { kind, rows, calls: ctx.calls });
    return { status: 'ok', runId: run.id, kind, rows };
  } catch (err) {
    const e = err as MetaApiError;
    const error = syncErrorText({ code: e?.code ?? null, message: e?.message ?? String(err), status: e?.status ?? null });
    await prisma.metaSyncRun.update({ where: { id: run.id }, data: { status: 'failed', kind, rows, calls: ctx.calls, error, usage: (ctx.usage ?? undefined) as Prisma.InputJsonValue | undefined, finishedAt: new Date() } }).catch(() => undefined);
    log.warn('sync failed', { kind, error });
    return { status: 'failed', runId: run.id, kind, rows, error };
  } finally {
    running = false;
    generation += 1;
  }
}

/** The 5-minute job tick: runs a sync when `meta.syncEveryMinutes` has passed since the last one started. */
export async function metaSyncTick(now: Date = new Date()): Promise<void> {
  if (!metaAdsConfig().enabled) return;
  const last = await prisma.metaSyncRun.findFirst({ orderBy: { startedAt: 'desc' }, select: { startedAt: true, status: true } });
  const every = timing.num('meta.syncEveryMinutes') * 60_000;
  // A failed run waits the same interval (a bad token should not be retried every 5 minutes).
  if (last && now.getTime() - last.startedAt.getTime() < every) return;
  await runMetaSync({ trigger: 'job', now });
}

/** Test hook: a crashed test can leave the in-process flag set. */
export function __resetMetaSync() { running = false; }
export { addDays };
