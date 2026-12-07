/**
 * App Downloads analysis: the database reads. Read-only. The rules are in installAnalytics.ts (pure, tested).
 *
 * Installs are counted in the database per bar / phone type / campaign / "followed our link", so a period of any length
 * costs the same and nothing is cut short. Days are India days.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import {
  bucketOf, buildInstallOverview, dbTime, metaCampaignIdsFor, indiaDay, installEvidence, installSourceLabel, installSourceOf, installWindow, parsePlatformFilter,
  parseSourceFilter, sourceWhere, windowBuckets, showsMetaCompare, ourMetaInstalls,
  type CountedInstalls, type InstallOverview, type InstallSourceKey, type InstallUnit, type InstallWindow,
} from './installAnalytics.js';
import { buildAdBreakdown, type AdBreakdown, type CountedAdInstalls } from './metaInstallReferrer.js';
import { metaInstallsBetween } from './metaAdsRead.js';

/** The window a request covers. "All time" starts at the first install we hold. */
export async function resolveInstallWindow(q: Record<string, unknown>, now: Date = new Date()): Promise<InstallWindow> {
  const first = q.period === 'all'
    ? await prisma.appDownload.findFirst({ orderBy: { installedAt: 'asc' }, select: { installedAt: true } })
    : null;
  return installWindow(q, now, first ? indiaDay(first.installedAt) : null);
}

const INDIA = (column: Prisma.Sql) => Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')`;
const BUCKET = (unit: InstallUnit, column: Prisma.Sql) => Prisma.sql`to_char(date_trunc(${unit}::text, ${INDIA(column)}), 'YYYY-MM-DD"T"HH24')`;
const between = (column: Prisma.Sql, start: Date, end: Date) => Prisma.sql`${column} >= ${dbTime(start)}::timestamp AND ${column} < ${dbTime(end)}::timestamp`;
const LINKED = Prisma.sql`("clickId" IS NOT NULL OR "referrer" IS NOT NULL)`;

export interface InstallOverviewPayload extends InstallOverview {
  window: { period: string; from: string; to: string; days: number; unit: InstallUnit; today: string };
  filters: { platform: string; source: string };
  /** Meta ad installs by campaign, ad set and ad. Null when the Source filter shows no Meta ad installs. */
  ads: AdBreakdown | null;
  /** Installs from Meta ads, Meta's count beside ours, for the same India days. Null when the filters do not cover them all. */
  metaCompare: { meta: number | null; ours: number; estimated: number } | null;
}

export async function loadInstallOverview(q: Record<string, unknown>, now: Date = new Date()): Promise<InstallOverviewPayload> {
  const platform = parsePlatformFilter(q.platform);
  const source = parseSourceFilter(q.source);
  const w = await resolveInstallWindow(q, now);
  const onPlatform = platform ? Prisma.sql`AND "platform" = ${platform}` : Prisma.empty;
  const installedAt = Prisma.sql`"installedAt"`;
  const firstAt = Prisma.sql`f."firstAt"`;

  const metaIds = metaCampaignIdsFor(source);

  const compare = showsMetaCompare(source, platform);
  const [rows, previous, signIns, adRows, metaCount] = await Promise.all([
    prisma.$queryRaw<CountedInstalls[]>`
      SELECT ${BUCKET(w.unit, installedAt)} AS "bucket", "platform", "campaignId", ${LINKED} AS "linked", count(*)::int AS "n"
      FROM "AppDownload"
      WHERE ${between(installedAt, w.start, w.end)} ${onPlatform}
      GROUP BY 1, 2, 3, 4`,
    w.prev
      ? prisma.$queryRaw<CountedInstalls[]>`
          SELECT "platform", "campaignId", ${LINKED} AS "linked", count(*)::int AS "n"
          FROM "AppDownload"
          WHERE ${between(installedAt, w.prev.start, w.prev.end)} ${onPlatform}
          GROUP BY 1, 2, 3`
      : Promise.resolve(null),
    // People whose FIRST signed-in app session falls in the window. Not asked for when one source is picked: a sign-in
    // cannot be tied to the install that came before it.
    source
      ? Promise.resolve(null)
      : prisma.$queryRaw<{ bucket: string; n: number }[]>`
          SELECT ${BUCKET(w.unit, firstAt)} AS "bucket", count(*)::int AS "n"
          FROM (
            SELECT s."userId", min(s."startedAt") AS "firstAt"
            FROM "Session" s
            WHERE s."userId" IS NOT NULL
              AND ${platform ? Prisma.sql`s."deviceInfo"->>'platform' = ${platform}` : Prisma.sql`s."deviceInfo"->>'platform' IN ('android', 'ios')`}
            GROUP BY 1
          ) f
          WHERE ${between(firstAt, w.start, w.end)}
          GROUP BY 1`,
    // Meta ad installs by the ad Google Play named: campaign > ad set > ad, once the stored text has been opened.
    metaIds
      ? prisma.$queryRaw<CountedAdInstalls[]>`
          SELECT "adCampaignName" AS "campaign", "adSetName" AS "adSet", "adName" AS "ad",
                 ("adDecodedAt" IS NOT NULL) AS "decoded", ("playReferrer" IS NOT NULL) AS "hasText", count(*)::int AS "n"
          FROM "AppDownload"
          WHERE ${between(installedAt, w.start, w.end)} ${onPlatform}
            AND "clickId" IS NULL AND "referrer" IS NULL AND "campaignId" IN (${Prisma.join(metaIds)})
          GROUP BY 1, 2, 3, 4, 5`
      : Promise.resolve(null),
    compare ? metaInstallsBetween(w.from, w.to) : Promise.resolve(null),
  ]);

  return {
    window: { period: w.period, from: w.from, to: w.to, days: w.days, unit: w.unit, today: indiaDay(now) },
    filters: { platform, source },
    ...buildInstallOverview({ rows, buckets: windowBuckets(w), source, previous, signIns, nowBucket: bucketOf(now, w.unit) }),
    ads: adRows ? buildAdBreakdown(adRows) : null,
    metaCompare: compare ? { meta: metaCount, ...ourMetaInstalls(rows) } : null,
  };
}

export interface InstallListRow {
  id: string;
  installedAt: string;
  platform: string;
  source: InstallSourceKey;
  sourceLabel: string;
  /** The campaign name as stored, only where it adds something the source label does not say. */
  campaign: string | null;
  /** The Meta campaign, ad set and ad Google Play named, once the stored text has been opened. */
  ad: { campaign: string | null; adSet: string | null; ad: string | null } | null;
  evidence: string;
}

/** One page of installs, newest first, filtered and paged in the database (no cap). */
export async function loadInstallList(q: Record<string, unknown>, page: { skip: number; take: number }, now: Date = new Date()): Promise<{ rows: InstallListRow[]; total: number }> {
  const platform = parsePlatformFilter(q.platform);
  const source = parseSourceFilter(q.source);
  const w = await resolveInstallWindow(q, now);
  const where = { installedAt: { gte: w.start, lt: w.end }, ...(platform ? { platform } : {}), AND: [sourceWhere(source)] };
  const [found, total] = await Promise.all([
    prisma.appDownload.findMany({
      where,
      orderBy: [{ installedAt: 'desc' }, { id: 'desc' }],
      skip: page.skip,
      take: page.take,
      select: { id: true, installedAt: true, platform: true, campaignId: true, referrer: true, clickId: true, matchMethod: true, adDecodedAt: true, adCampaignName: true, adSetName: true, adName: true },
    }),
    prisma.appDownload.count({ where }),
  ]);
  return {
    total,
    rows: found.map((d) => {
      const linked = !!d.clickId || d.referrer != null;
      const key = installSourceOf({ campaignId: d.campaignId, linked });
      return {
        id: d.id,
        installedAt: d.installedAt.toISOString(),
        platform: d.platform,
        source: key,
        sourceLabel: installSourceLabel(key),
        campaign: (key === 'other_ads' || key === 'links') && d.campaignId ? d.campaignId : null,
        ad: d.adDecodedAt ? { campaign: d.adCampaignName, adSet: d.adSetName, ad: d.adName } : null,
        evidence: installEvidence({ campaignId: d.campaignId, linked, matchMethod: d.matchMethod }),
      };
    }),
  };
}
