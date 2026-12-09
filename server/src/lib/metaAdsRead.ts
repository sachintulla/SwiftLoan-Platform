/**
 * Cost analysis → Meta ads: the reads behind the admin page and the Dashboard strip. Read-only, and never calls Meta:
 * everything comes from the tables the sync job fills (lib/metaAdsSync.ts). Rules are pure in metaAds.ts.
 *
 * Speed: every number is one grouped query over MetaAdDaily (a row per ad per day: a few thousand rows a year), each
 * request's queries run with a 5-second statement limit, and an answer is cached for 60 seconds or until the next sync.
 *
 * Periods are India days and use the SAME window rule as App Downloads (installAnalytics.ts installWindow), so the
 * "installs we recorded" next to Meta's count covers exactly the installs App Downloads shows for that period.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { timing } from './timings.js';
import { dbTime, installWindow, type InstallWindow } from './installAnalytics.js';
import { metaSyncGeneration } from './metaAdsSync.js';
import {
  BREAKDOWN_KINDS, REACH_PERIODS, ZERO, addDays, addTotals, breakdownLabel, changeText, dayDiff, dayIn, isIndiaTimeZone, metaAdsConfig,
  ratiosOf, spendTally, statusInWords, withGst, type BreakdownKind, type Ratios, type ReachPeriod, type Totals,
  metaResults,
} from './metaAds.js';

type Tx = Prisma.TransactionClient;
const n = (v: unknown) => (v == null ? 0 : Number(v));
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/* ───────────────────────────── cache + time limit ───────────────────────────── */

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; gen: number; value: unknown }>();

async function cached<T>(key: string, load: (tx: Tx) => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  const gen = metaSyncGeneration();
  if (hit && hit.gen === gen && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await prisma.$transaction(async (tx) => {
    // A slow query fails cleanly instead of holding the page.
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '5s'`);
    return load(tx);
  }, { timeout: 15_000, maxWait: 5_000 });
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), gen, value });
  return value;
}
export function __clearMetaReadCache() { cache.clear(); }

/* ───────────────────────────── shared pieces ───────────────────────────── */

const accountId = () => metaAdsConfig().accountId;

interface DaySum { spend: unknown; impressions: unknown; clicks: unknown; linkClicks: unknown; installs: unknown; registrations: unknown }
const toTotals = (r: DaySum | undefined): Totals => (r ? addTotals(ZERO, {
  spend: n(r.spend), impressions: n(r.impressions), clicks: n(r.clicks), linkClicks: n(r.linkClicks), installs: n(r.installs), registrations: n(r.registrations),
}) : { ...ZERO });

const SUMS = Prisma.sql`coalesce(sum("spend"), 0) AS "spend", coalesce(sum("impressions"), 0) AS "impressions", coalesce(sum("clicks"), 0) AS "clicks",
  coalesce(sum("linkClicks"), 0) AS "linkClicks", coalesce(sum("installs"), 0) AS "installs", coalesce(sum("registrations"), 0) AS "registrations"`;

async function sumDays(tx: Tx, from: string, to: string, campaignId?: string | null): Promise<Totals> {
  const rows = await tx.$queryRaw<DaySum[]>`
    SELECT ${SUMS} FROM "MetaAdDaily"
    WHERE "accountId" = ${accountId()} AND "date" BETWEEN ${from}::date AND ${to}::date
      ${campaignId ? Prisma.sql`AND "campaignId" = ${campaignId}` : Prisma.empty}`;
  return toTotals(rows[0]);
}

export interface Block extends Totals, Ratios {}
const block = (t: Totals): Block => ({ ...t, ...ratiosOf(t) });

async function syncState(tx: Tx) {
  const cfg = metaAdsConfig();
  const [account, lastRun, lastOk, firstDay] = await Promise.all([
    tx.metaAdAccount.findUnique({ where: { id: cfg.accountId } }),
    tx.metaSyncRun.findFirst({ orderBy: { startedAt: 'desc' } }),
    tx.metaSyncRun.findFirst({ where: { status: 'ok' }, orderBy: { startedAt: 'desc' }, select: { finishedAt: true, kind: true } }),
    tx.metaAdDaily.findFirst({ where: { accountId: cfg.accountId }, orderBy: { date: 'asc' }, select: { date: true } }),
  ]);
  return {
    configured: cfg.enabled,
    account: account ? {
      id: account.id, name: account.name, currency: account.currency, timezoneName: account.timezoneName, status: account.accountStatus,
      lifetimeSpend: account.amountSpent == null ? null : n(account.amountSpent), fetchedAt: account.fetchedAt.toISOString(),
      indiaDays: isIndiaTimeZone(account.timezoneName),
    } : { id: cfg.accountId, name: null, currency: null, timezoneName: null, status: null, lifetimeSpend: null, fetchedAt: null, indiaDays: true },
    lastRun: lastRun ? {
      status: lastRun.status, kind: lastRun.kind, trigger: lastRun.trigger, startedAt: lastRun.startedAt.toISOString(),
      finishedAt: lastRun.finishedAt?.toISOString() ?? null, error: lastRun.error, rows: lastRun.rows,
    } : null,
    lastSyncedAt: lastOk?.finishedAt?.toISOString() ?? null,
    firstDay: ymd(firstDay?.date),
    everyMinutes: timing.num('meta.syncEveryMinutes'),
  };
}

/**
 * New customers (the Dashboard's "Total customers" rule: numbers that never entered their OTP are left out) in India days.
 * Same rule as `VERIFIED_CUSTOMER_SQL`, written as two set lookups: the per-customer EXISTS form took 6 s on prod
 * (1.2 M journey events) and hit this page's 5 s statement limit; this one takes ~0.1 s.
 */
async function newCustomers(tx: Tx, from: string, to: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS "n" FROM "Customer" c
    WHERE ((c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
      AND NOT (c."id" IN (SELECT "customerId" FROM "JourneyEvent" WHERE "name" = 'otp_requested')
           AND c."id" NOT IN (SELECT "customerId" FROM "JourneyEvent" WHERE "name" = 'otp_verified' AND "customerId" IS NOT NULL))`;
  return n(rows[0]?.n);
}

/** The window of a request, India days. "All time" starts at the first day Meta reported. */
function windowOf(q: Record<string, unknown>, now: Date, firstDay: string | null): InstallWindow & { prevFrom: string | null; prevTo: string | null } {
  const w = installWindow(q, now, firstDay);
  const prevFrom = w.prev ? addDays(w.from, -w.days) : null;
  // Compare only with a period the ads ran for in full: the 30 days before the first month held one day of spend (₹12.52), which
  // read as "2,649 times the period before".
  const comparable = prevFrom != null && firstDay != null && prevFrom >= firstDay;
  return { ...w, prevFrom: comparable ? prevFrom : null, prevTo: comparable ? addDays(w.to, -w.days) : null };
}

/* ───────────────────────────── the page ───────────────────────────── */

export interface CampaignRow extends Block {
  id: string; name: string; status: { label: string; tone: string; raw: string | null };
  dailyBudget: number | null; lifetimeBudget: number | null; objective: string | null; shareOfSpend: number;
  reach: number | null; ourInstalls: number | null; adsets: number; ads: number;
}

export async function loadMetaOverview(q: Record<string, unknown>, now: Date = new Date()) {
  const key = `overview:${JSON.stringify([q.period, q.from, q.to])}:${dayIn('Asia/Kolkata', now)}`;
  return cached(key, async (tx) => {
    const state = await syncState(tx);
    const gst = timing.num('meta.gstPercent');
    const w = windowOf(q, now, state.firstDay);
    const today = dayIn('Asia/Kolkata', now);
    const acc = accountId();

    // The graph: a one-day period still shows the 14 days up to it (Meta reports ads per day, not per hour).
    const chartFrom = w.days === 1 ? addDays(w.to, -13) : w.from;
    const weekly = dayDiff(chartFrom, w.to) + 1 > 92;
    const bucket = weekly ? Prisma.sql`to_char(date_trunc('week', "date"), 'YYYY-MM-DD')` : Prisma.sql`to_char("date", 'YYYY-MM-DD')`;

    const [cur, prev, todayT, yesterdayT, allT, actionRows, series, campaignRows, objects, reachRows, ourInstalls, customers, prevCustomers] = await Promise.all([
      sumDays(tx, w.from, w.to),
      w.prevFrom && w.prevTo ? sumDays(tx, w.prevFrom, w.prevTo) : Promise.resolve(null),
      sumDays(tx, today, today),
      sumDays(tx, addDays(today, -1), addDays(today, -1)),
      sumDays(tx, '2000-01-01', today),
      // Every result Meta reported in the period, added up per action type (lib/metaAds.ts META_RESULTS picks the ones shown).
      tx.$queryRaw<{ action_type: string; value: unknown }[]>`
        SELECT a->>'action_type' AS "action_type", sum((a->>'value')::numeric) AS "value"
        FROM "MetaAdDaily" d, jsonb_array_elements(CASE WHEN jsonb_typeof(d."actions"::jsonb) = 'array' THEN d."actions"::jsonb ELSE '[]'::jsonb END) a
        WHERE d."accountId" = ${acc} AND d."date" BETWEEN ${w.from}::date AND ${w.to}::date
        GROUP BY 1`,
      tx.$queryRaw<(DaySum & { bucket: string })[]>`
        SELECT ${bucket} AS "bucket", ${SUMS} FROM "MetaAdDaily"
        WHERE "accountId" = ${acc} AND "date" BETWEEN ${chartFrom}::date AND ${w.to}::date
        GROUP BY 1 ORDER BY 1`,
      tx.$queryRaw<(DaySum & { campaignId: string; name: string | null; adsets: bigint; ads: bigint })[]>`
        SELECT "campaignId", max("campaignName") AS "name", count(DISTINCT "adsetId") AS "adsets", count(DISTINCT "adId") AS "ads", ${SUMS}
        FROM "MetaAdDaily" WHERE "accountId" = ${acc} AND "date" BETWEEN ${w.from}::date AND ${w.to}::date
        GROUP BY 1`,
      tx.metaAdObject.findMany({ where: { accountId: acc, level: 'campaign' } }),
      (REACH_PERIODS as string[]).includes(w.period)
        ? tx.metaAdReach.findMany({ where: { accountId: acc, period: w.period } })
        : Promise.resolve([]),
      // Installs App Downloads recorded in the same India days that Google Play named a Meta ad for (not our links).
      tx.$queryRaw<{ campaignId: string | null; adCampaignId: string | null; platform: string | null; n: bigint }[]>`
        SELECT "campaignId", "adCampaignId", "platform", count(*) AS "n" FROM "AppDownload"
        WHERE "installedAt" >= ${dbTime(w.start)}::timestamp AND "installedAt" < ${dbTime(w.end)}::timestamp
          AND "clickId" IS NULL AND "referrer" IS NULL
          AND "campaignId" IN ('meta_instagram', 'meta_facebook', 'meta_whatsapp', 'meta_messenger', 'meta_ads_estimated')
        GROUP BY 1, 2, 3`,
      newCustomers(tx, w.from, w.to),
      w.prevFrom && w.prevTo ? newCustomers(tx, w.prevFrom, w.prevTo) : Promise.resolve(null),
    ]);

    const storedAll = allT.spend;
    const reachOf = (scope: string, id: string) => reachRows.find((r) => r.scope === scope && r.objectId === id) ?? null;
    const accountReach = reachOf('account', acc);

    // Our install count, split the way App Downloads shows it.
    let ourReported = 0, ourEstimated = 0, ourAndroid = 0, ourIos = 0;
    const ourByCampaign = new Map<string, number>();
    for (const r of ourInstalls) {
      const c = n(r.n);
      if (r.campaignId === 'meta_ads_estimated') { ourEstimated += c; continue; }
      ourReported += c;
      if (r.platform === 'ios') ourIos += c; else ourAndroid += c;
      if (r.adCampaignId) ourByCampaign.set(r.adCampaignId, (ourByCampaign.get(r.adCampaignId) ?? 0) + c);
    }
    const decodedAny = ourByCampaign.size > 0;

    const objById = new Map(objects.map((o) => [o.id, o]));
    const campaigns: CampaignRow[] = campaignRows.map((r) => {
      const t = toTotals(r);
      const o = objById.get(r.campaignId);
      const st = statusInWords(o?.effectiveStatus, o?.status);
      return {
        id: r.campaignId, name: o?.name ?? r.name ?? r.campaignId, ...block(t),
        status: { ...st, raw: o?.effectiveStatus ?? o?.status ?? null },
        dailyBudget: o?.dailyBudget == null ? null : n(o.dailyBudget), lifetimeBudget: o?.lifetimeBudget == null ? null : n(o.lifetimeBudget),
        objective: o?.objective ?? null, shareOfSpend: cur.spend > 0 ? Math.min(100, Math.round((t.spend / cur.spend) * 1000) / 10) : 0,
        reach: reachOf('campaign', r.campaignId)?.reach ?? null,
        ourInstalls: decodedAny ? ourByCampaign.get(r.campaignId) ?? 0 : null,
        adsets: n(r.adsets), ads: n(r.ads),
      };
    });
    // Campaigns that spent nothing in the period still show (with their status and budget), below the ones that did.
    for (const o of objects) {
      if (campaigns.some((c) => c.id === o.id)) continue;
      const st = statusInWords(o.effectiveStatus, o.status);
      campaigns.push({
        id: o.id, name: o.name, ...block({ ...ZERO }), status: { ...st, raw: o.effectiveStatus ?? o.status ?? null },
        dailyBudget: o.dailyBudget == null ? null : n(o.dailyBudget), lifetimeBudget: o.lifetimeBudget == null ? null : n(o.lifetimeBudget),
        objective: o.objective, shareOfSpend: 0, reach: null, ourInstalls: decodedAny ? ourByCampaign.get(o.id) ?? 0 : null, adsets: 0, ads: 0,
      });
    }
    campaigns.sort((a, b) => b.spend - a.spend || (a.status.tone === 'green' ? -1 : 1) || a.name.localeCompare(b.name));

    const tally = spendTally(storedAll, state.account.lifetimeSpend, todayT.spend);
    const perCustomer = (spend: number, c: number | null) => (c && c > 0 ? Math.round((spend / c) * 100) / 100 : null);

    return {
      ...state,
      gstPercent: gst,
      window: { period: w.period, from: w.from, to: w.to, days: w.days, prevFrom: w.prevFrom, prevTo: w.prevTo, today },
      totals: { ...block(cur), spendWithGst: withGst(cur.spend, gst), reach: accountReach?.reach ?? null, frequency: accountReach?.frequency ?? null, reachAvailable: !!accountReach },
      results: metaResults(actionRows.map((r) => ({ action_type: r.action_type, value: n(r.value) }))),
      previous: prev ? { ...block(prev), spendWithGst: withGst(prev.spend, gst) } : null,
      change: prev ? {
        spend: changeText(cur.spend, prev.spend), installs: changeText(cur.installs, prev.installs),
        cpi: cur.installs && prev.installs ? changeText(ratiosOf(cur).cpi ?? 0, ratiosOf(prev).cpi) : null,
      } : null,
      quick: {
        today: { ...block(todayT), spendWithGst: withGst(todayT.spend, gst) },
        yesterday: { ...block(yesterdayT), spendWithGst: withGst(yesterdayT.spend, gst) },
        allTime: { ...block(allT), spendWithGst: withGst(allT.spend, gst) },
      },
      customers: {
        newInPeriod: customers, costPerNew: perCustomer(cur.spend, customers),
        previous: prevCustomers, previousCostPerNew: prevCustomers == null ? null : perCustomer(prev?.spend ?? 0, prevCustomers),
      },
      series: { weekly, from: chartFrom, to: w.to, points: series.map((r) => ({ bucket: r.bucket, ...block(toTotals(r)) })) },
      campaigns,
      tally: {
        spend: { stored: storedAll, metaLifetime: state.account.lifetimeSpend, ...tally },
        installs: {
          meta: cur.installs, ourReported, ourEstimated, ourAndroid, ourIos, decodedAny,
          gap: cur.installs - ourReported - ourEstimated,
        },
      },
    };
  });
}

/** Ad sets of one campaign, each with its ads, for the expandable table rows. */
export async function loadMetaCampaign(campaignId: string, q: Record<string, unknown>, now: Date = new Date()) {
  return cached(`campaign:${campaignId}:${JSON.stringify([q.period, q.from, q.to])}:${dayIn('Asia/Kolkata', now)}`, async (tx) => {
    const first = await tx.metaAdDaily.findFirst({ where: { accountId: accountId() }, orderBy: { date: 'asc' }, select: { date: true } });
    const w = windowOf(q, now, ymd(first?.date));
    const [rows, objects] = await Promise.all([
      tx.$queryRaw<(DaySum & { adsetId: string; adsetName: string | null; adId: string; adName: string | null })[]>`
        SELECT "adsetId", max("adsetName") AS "adsetName", "adId", max("adName") AS "adName", ${SUMS}
        FROM "MetaAdDaily" WHERE "accountId" = ${accountId()} AND "campaignId" = ${campaignId} AND "date" BETWEEN ${w.from}::date AND ${w.to}::date
        GROUP BY "adsetId", "adId"`,
      tx.metaAdObject.findMany({ where: { campaignId, level: { in: ['adset', 'ad'] } } }),
    ]);
    const obj = new Map(objects.map((o) => [o.id, o]));
    const sets = new Map<string, { id: string; name: string; totals: Totals; ads: { id: string; name: string; totals: Totals }[] }>();
    for (const r of rows) {
      const t = toTotals(r);
      const s = sets.get(r.adsetId) ?? { id: r.adsetId, name: obj.get(r.adsetId)?.name ?? r.adsetName ?? r.adsetId, totals: { ...ZERO }, ads: [] };
      s.totals = addTotals(s.totals, t);
      s.ads.push({ id: r.adId, name: obj.get(r.adId)?.name ?? r.adName ?? r.adId, totals: t });
      sets.set(r.adsetId, s);
    }
    // Ad sets and ads with no delivery in the period still show with their status.
    for (const o of objects) {
      if (o.level === 'adset' && !sets.has(o.id)) sets.set(o.id, { id: o.id, name: o.name, totals: { ...ZERO }, ads: [] });
    }
    for (const o of objects) {
      if (o.level !== 'ad' || !o.adsetId) continue;
      const s = sets.get(o.adsetId);
      if (s && !s.ads.some((a) => a.id === o.id)) s.ads.push({ id: o.id, name: o.name, totals: { ...ZERO } });
    }
    const describe = (id: string) => {
      const o = obj.get(id);
      return {
        status: { ...statusInWords(o?.effectiveStatus, o?.status), raw: o?.effectiveStatus ?? o?.status ?? null },
        dailyBudget: o?.dailyBudget == null ? null : n(o.dailyBudget), lifetimeBudget: o?.lifetimeBudget == null ? null : n(o.lifetimeBudget),
        optimizationGoal: o?.optimizationGoal ?? null,
      };
    };
    const adsets = [...sets.values()].map((s) => ({
      id: s.id, name: s.name, ...describe(s.id), ...block(s.totals),
      ads: s.ads.map((a) => ({ id: a.id, name: a.name, ...describe(a.id), ...block(a.totals) })).sort((a, b) => b.spend - a.spend),
    })).sort((a, b) => b.spend - a.spend);
    return { campaignId, window: { from: w.from, to: w.to }, adsets };
  });
}

/** Who saw the ads: one breakdown over the period (optionally one campaign), biggest spend first. */
export async function loadMetaBreakdown(kindRaw: unknown, q: Record<string, unknown>, now: Date = new Date()) {
  const kind: BreakdownKind = (BREAKDOWN_KINDS as string[]).includes(String(kindRaw)) ? (kindRaw as BreakdownKind) : 'age_gender';
  const campaignId = typeof q.campaignId === 'string' && q.campaignId ? q.campaignId : null;
  return cached(`bd:${kind}:${campaignId}:${JSON.stringify([q.period, q.from, q.to])}:${dayIn('Asia/Kolkata', now)}`, async (tx) => {
    const first = await tx.metaAdDaily.findFirst({ where: { accountId: accountId() }, orderBy: { date: 'asc' }, select: { date: true } });
    const w = windowOf(q, now, ymd(first?.date));
    const rows = await tx.$queryRaw<{ key1: string; key2: string; spend: unknown; impressions: unknown; clicks: unknown; installs: unknown }[]>`
      SELECT "key1", "key2", coalesce(sum("spend"), 0) AS "spend", coalesce(sum("impressions"), 0) AS "impressions",
             coalesce(sum("clicks"), 0) AS "clicks", coalesce(sum("installs"), 0) AS "installs"
      FROM "MetaAdBreakdownDaily"
      WHERE "accountId" = ${accountId()} AND "kind" = ${kind} AND "date" BETWEEN ${w.from}::date AND ${w.to}::date
        ${campaignId ? Prisma.sql`AND "campaignId" = ${campaignId}` : Prisma.empty}
      GROUP BY 1, 2`;
    const total = rows.reduce((s, r) => s + n(r.spend), 0);
    const out = rows.map((r) => {
      const t = addTotals(ZERO, { spend: n(r.spend), impressions: n(r.impressions), clicks: n(r.clicks), installs: n(r.installs) });
      return { key1: r.key1, key2: r.key2, label: breakdownLabel(kind, r.key1, r.key2), ...block(t), shareOfSpend: total > 0 ? Math.min(100, Math.round((t.spend / total) * 1000) / 10) : 0 };
    }).sort((a, b) => b.spend - a.spend);
    return { kind, window: { from: w.from, to: w.to }, totalSpend: Math.round(total * 100) / 100, rows: out };
  });
}

/** The Dashboard strip: today, yesterday, all time, and cost per new customer over the last 30 days. */
export async function loadMetaDashboard(now: Date = new Date()) {
  return cached(`dash:${dayIn('Asia/Kolkata', now)}`, async (tx) => {
    const state = await syncState(tx);
    const today = dayIn('Asia/Kolkata', now);
    const from30 = addDays(today, -29);
    const [t, y, all, last30, customers30, ours, actionRows] = await Promise.all([
      sumDays(tx, today, today), sumDays(tx, addDays(today, -1), addDays(today, -1)), sumDays(tx, '2000-01-01', today),
      sumDays(tx, from30, today), newCustomers(tx, from30, today),
      // Our own count of installs from Meta ads (App Downloads), all time: Google Play-named + the 18-26 Nov estimates.
      tx.$queryRaw<{ ours: bigint; estimated: bigint }[]>`
        SELECT count(*) FILTER (WHERE "campaignId" <> 'meta_ads_estimated') AS "ours",
               count(*) FILTER (WHERE "campaignId" = 'meta_ads_estimated') AS "estimated"
        FROM "AppDownload"
        WHERE "clickId" IS NULL AND "referrer" IS NULL
          AND "campaignId" IN ('meta_instagram', 'meta_facebook', 'meta_whatsapp', 'meta_messenger', 'meta_ads_estimated')`,
      // Every result Meta reported, all time (sign-ups, Apply taps … for the Dashboard cards).
      tx.$queryRaw<{ action_type: string; value: unknown }[]>`
        SELECT a->>'action_type' AS "action_type", sum((a->>'value')::numeric) AS "value"
        FROM "MetaAdDaily" d, jsonb_array_elements(CASE WHEN jsonb_typeof(d."actions"::jsonb) = 'array' THEN d."actions"::jsonb ELSE '[]'::jsonb END) a
        WHERE d."accountId" = ${accountId()}
        GROUP BY 1`,
    ]);
    const gst = timing.num('meta.gstPercent');
    return {
      gstPercent: gst, allTimeWithGst: withGst(all.spend, gst),
      results: metaResults(actionRows.map((r) => ({ action_type: r.action_type, value: n(r.value) }))),
      configured: state.configured, lastSyncedAt: state.lastSyncedAt, lastRun: state.lastRun, hasData: !!state.firstDay,
      today: block(t), yesterday: block(y), allTime: block(all), last30: block(last30),
      ourInstalls: { ours: n(ours[0]?.ours), estimated: n(ours[0]?.estimated) },
      newCustomers30: customers30, costPerNewCustomer30: customers30 > 0 ? Math.round((last30.spend / customers30) * 100) / 100 : null,
    };
  });
}

/**
 * Meta's own install count for some India days (the same number Ads Manager shows), for App Downloads. Null when Meta is not
 * connected and nothing was ever synced, so the page can say "not connected" instead of showing 0.
 */
export async function metaInstallsBetween(from: string, to: string): Promise<number | null> {
  const [sum, any] = await Promise.all([
    prisma.$queryRaw<{ n: bigint | null }[]>`
      SELECT sum("installs") AS "n" FROM "MetaAdDaily" WHERE "accountId" = ${accountId()} AND "date" BETWEEN ${from}::date AND ${to}::date`,
    prisma.metaAdDaily.findFirst({ select: { id: true } }),
  ]);
  if (!any && !metaAdsConfig().enabled) return null;
  return Number(sum[0]?.n ?? 0);
}

/** Latest runs, for the page's "sync" panel. */
export async function loadMetaSyncRuns(limit = 10) {
  const runs = await prisma.metaSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: Math.min(50, Math.max(1, limit)) });
  return runs.map((r) => ({
    id: r.id, kind: r.kind, status: r.status, trigger: r.trigger, since: ymd(r.since), until: ymd(r.until), rows: r.rows, calls: r.calls,
    error: r.error, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null,
  }));
}

export type { ReachPeriod };
