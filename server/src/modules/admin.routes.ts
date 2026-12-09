import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { ah, HttpError } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_WRITE, CAN_ADMINISTER } from '../middleware/adminAuth.js';
import { normalisePhone } from '../lib/dialer.js';
import { loadCustomerStatuses, customerIdsByStatus, NO_OFFERS_APP_SQL } from '../lib/customerStatusDb.js';
import { peopleMetrics, wholeShare } from '../lib/peopleMetrics.js';
import { countLeadPeople } from '../lib/leadCounts.js';
import { sumRequestedAmount } from '../lib/amountRequested.js';
import { istDayStart } from '../lib/stallCallLimits.js';
import { CHANNEL_LABELS } from '../lib/conversations.js';
import { getNudgeConfig, setNudgeConfig } from '../lib/appConfig.js';
import { refreshApplicationStatus } from '../lib/statusRefresh.js';
import { getReferralStatus, yubiEnabled } from '../lib/yubiReferral.js';
import { filterYubiPeople, countYubiPeople, yubiChipOf } from '../lib/yubiPeople.js';
import { AT_YUBI, loadYubiPeople, yubiFilterFrom, yubiPeopleCounts } from '../lib/yubiPeopleDb.js';
import {
  buildLoanWhere, buildRevasureWhere, customerOtpWhere, VERIFIED_CUSTOMER_SQL, VERIFIED_USER, findUserIdsBySearch, personsByUserId, redactRevasurePayload, searchTerm, AURIX_CHIP_KEYS,
} from '../lib/listFilters.js';
import { scoped } from '../lib/log.js';
import { attachLenderNotes } from '../lib/lenderNote.js';
import { gatherSnapshot, sendSnapshotNow, slotTimes } from '../lib/slackSnapshot.js';
import { isSnapshotSlot, SLOT_WINDOW } from '../lib/slackSnapshotFormat.js';
import { amountRows, clampDays, dailyWindow, funnelRows, outcomeRows, peopleRangeTotals, aurixPeopleSlices, revasureSlices, yubiSlices, lenderStatusRows, overallFromPeople, newUserPlace, CHECK_FAILED_STATUSES, type NewUserPlace } from '../lib/dashboardGraphs.js';
import { Prisma } from '@prisma/client';
import type { ApplicationStatus } from '@prisma/client';

const log = scoped('admin');

// All routes require an authenticated admin.
export const adminRouter = Router();
adminRouter.use(requireAdmin);
adminRouter.use(requireActiveAdmin);
adminRouter.use(auditAdmin);



// ─────────────────────────── helpers ───────────────────────────

// Parse ?from=&to= (ISO instants) into a Prisma date filter, or undefined.
function dateRange(q: Record<string, unknown>): { gte?: Date; lte?: Date } | undefined {
  const r: { gte?: Date; lte?: Date } = {};
  const f = typeof q.from === 'string' ? new Date(q.from) : null;
  const t = typeof q.to === 'string' ? new Date(q.to) : null;
  if (f && !Number.isNaN(f.getTime())) r.gte = f;
  if (t && !Number.isNaN(t.getTime())) r.lte = t;
  return Object.keys(r).length ? r : undefined;
}

// The 8-stage business funnel (WS4). Each stage is derived from existing data so
// the dashboard shows real numbers without needing the app to be instrumented first.
// An optional date range scopes every stage to records created in that window
// (Session by startedAt, everything else by createdAt).
async function buildFunnel(range?: { gte?: Date; lte?: Date }) {
  const cr = range ? { createdAt: range } : {};
  const sr = range ? { startedAt: range } : {};
  // Two populations, split at "Application submitted": the stages up to and
  // including submission count unique CUSTOMERS/applications, but once a
  // customer applies to several lenders the downstream stages count PER-LENDER
  // applications (an applied Offer). One customer can be approved by two lenders
  // and rejected by a third, so approved/disbursed here are lender-application
  // counts, deliberately not customer counts.
  const [sessions, leads, qualifiedLeads, apps, kyc, submittedToLenders, lenderApproved, lenderDisbursed] = await Promise.all([
    prisma.session.count({ where: sr }),
    prisma.lead.count({ where: cr }),
    prisma.lead.count({ where: { ...cr, status: { in: ['qualified', 'converted'] } } }),
    prisma.loanApplication.count({ where: cr }),
    prisma.loanApplication.count({ where: { ...cr, status: { in: ['handoff', 'under_review', 'approved', 'disbursed', 'closed'] } } }),
    prisma.offer.count({ where: { ...cr, applied: true } }),
    prisma.offer.count({ where: { ...cr, applied: true, lenderStatus: { in: ['approved', 'disbursed', 'closed'] } } }),
    prisma.offer.count({ where: { ...cr, applied: true, lenderStatus: { in: ['disbursed', 'closed'] } } }),
  ]);

  const stages = [
    { key: 'visit', label: 'Visit / Session', value: sessions, unit: 'customers' },
    { key: 'lead', label: 'Lead captured', value: leads, unit: 'customers' },
    { key: 'qualified', label: 'Qualified lead', value: qualifiedLeads, unit: 'customers' },
    { key: 'application', label: 'Application started', value: apps, unit: 'customers' },
    { key: 'kyc', label: 'KYC / docs submitted', value: kyc, unit: 'customers' },
    // From here on, one unit = one lender application (an applied offer).
    { key: 'submitted', label: 'Submitted to lenders', value: submittedToLenders, unit: 'applications' },
    { key: 'approved', label: 'Approved by lender', value: lenderApproved, unit: 'applications' },
    { key: 'disbursed', label: 'Disbursed', value: lenderDisbursed, unit: 'applications' },
  ];

  // conversion % vs previous stage, drop-off % vs previous stage.
  // Clamp to [0,100]: seeded leads and applications are independent populations, so a
  // downstream stage can momentarily exceed an upstream one — cap so the funnel reads
  // sanely (real linked data will be monotonic).
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  return stages.map((s, i) => {
    const prev = i === 0 ? s.value : stages[i - 1].value;
    const conversion = prev > 0 ? clamp((s.value / prev) * 100) : 0;
    const dropOff = prev > 0 ? clamp(((prev - s.value) / prev) * 100) : 0;
    const fromTop = stages[0].value > 0 ? clamp((s.value / stages[0].value) * 100) : 0;
    return { ...s, conversion, dropOff: i === 0 ? 0 : dropOff, fromTopPct: fromTop };
  });
}

const APP_STATUSES = [
  'draft', 'pan_pending', 'prequalifying', 'offers_ready', 'handoff',
  'under_review', 'approved', 'rejected', 'disbursed', 'closed',
] as const;

// ─────────────────────────── dashboard ───────────────────────────

// GET /api/admin/dashboard/overview
adminRouter.get('/dashboard/overview', ah(async (req, res) => {
  // Optional ?from=&to= scopes every metric to its window. Date field per model:
  // User/LoanApplication/Lead/Offer by createdAt, Loan by disbursedAt,
  // AppDownload by installedAt.
  const range = dateRange(req.query as Record<string, unknown>);
  const cr = range ? { createdAt: range } : {};
  const pFrom = range?.gte ?? new Date(0);
  const pTo = range?.lte ?? new Date('9999-12-31T00:00:00Z');
  const [users, apps, appsAgg, loans, leads, downloads, disbursedAgg, funnel, statusGroups, lenderGroups, people, latestAmount] = await Promise.all([
    prisma.user.count({ where: { ...cr, ...VERIFIED_USER } }),
    prisma.loanApplication.count({ where: cr }),
    // Total loan amount requested across applications in the range (whole rupees).
    prisma.loanApplication.aggregate({ _sum: { amount: true }, where: cr }),
    prisma.loan.count({ where: range ? { disbursedAt: range } : {} }),
    // People, once each (several form sends by one number are one lead).
    countLeadPeople(range),
    prisma.appDownload.count({ where: range ? { installedAt: range } : {} }),
    prisma.loan.aggregate({ _sum: { principal: true, outstanding: true }, where: range ? { disbursedAt: range } : {} }),
    buildFunnel(range),
    prisma.loanApplication.groupBy({ by: ['status'], where: cr, _count: { _all: true } }),
    // Per-lender application pipeline: one applied offer = one lender application,
    // bucketed by that lender's own status (matches the app's My Loans).
    prisma.offer.groupBy({ by: ['lenderStatus'], where: { ...cr, applied: true }, _count: { _all: true } }),
    // PEOPLE, once each, by their real status: the same read and the same rules (lib/peopleMetrics.ts) as the Customers
    // page, so the two pages show the same numbers. With a date range it is the customers who joined in that range.
    customerIdsByStatus({ AND: [customerOtpWhere(undefined)], ...(range ? { createdAt: range } : {}) }, null),
    // Amount requested: each person once, at their latest request (lib/amountRequested.ts).
    sumRequestedAmount({ gte: pFrom, lte: pTo }),
  ]);
  const peopleStats = peopleMetrics(people.counts);

  const byStatus = Object.fromEntries(APP_STATUSES.map((s) => [s, 0]));
  statusGroups.forEach((g) => { byStatus[g.status] = g._count._all; });

  const byLenderStatus = Object.fromEntries(APP_STATUSES.map((s) => [s, 0]));
  lenderGroups.forEach((g) => { if (g.lenderStatus) byLenderStatus[g.lenderStatus] = g._count._all; });

  const totalDisbursed = disbursedAgg._sum.principal ?? 0;
  const approved = byStatus['approved'] + byStatus['disbursed'] + byStatus['closed'];
  const applied = apps;
  const appToDisbursal = wholeShare(byStatus['disbursed'] + byStatus['closed'], applied);

  return ok(res, {
    stats: {
      totalUsers: users,
      totalApplications: apps,
      requestedAmount: appsAgg._sum.amount ?? 0,
      activeLoans: loans,
      totalLeads: leads,
      totalDownloads: downloads,
      totalDisbursed,
      outstanding: disbursedAgg._sum.outstanding ?? 0,
      approvedCount: approved,
      applicationToDisbursalPct: appToDisbursal,
      /** Amount on each person's latest application, added up (people once). `requestedAmount` adds every application. */
      requestedAmountPeople: latestAmount,
      // People, once each, by the shared rules (lib/peopleMetrics.ts): checked eligibility, got offers, no offers,
      // tapped Apply, applied with a lender (confirmed), rejected by a lender. Percentages are of people who checked.
      people: { ...peopleStats, rejectedBy: people.rejectedBy, disbursedBy: people.disbursedBy },
    },
    funnel,
    applicationsByStatus: byStatus,
    // Per-lender application pipeline (applied offers by their own status).
    lenderApplicationsByStatus: byLenderStatus,
  }, 'Overview');
}));

// GET /api/admin/slack-snapshot/preview?slot=morning|midday|evening — the numbers that post would carry now.
// morning = totals + yesterday's full day; midday / evening (default midday) = totals + today so far.
adminRouter.get('/slack-snapshot/preview', ah(async (req, res) => {
  const slot = isSnapshotSlot(req.query.slot) ? req.query.slot : 'midday';
  const metrics = await gatherSnapshot(new Date(), SLOT_WINDOW[slot]);
  const configured = Boolean((process.env.SLACK_SNAPSHOT_WEBHOOK ?? '').trim());
  return ok(res, { slot, metrics, times: slotTimes(), webhookConfigured: configured }, 'Snapshot preview');
}));

// POST /api/admin/slack-snapshot/test?slot=morning|midday|evening — post that snapshot to Slack now (super admin).
// Log-only if no webhook is configured. Does not touch the schedule's once-a-day markers.
adminRouter.post('/slack-snapshot/test', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const asked = req.query.slot ?? (req.body as { slot?: unknown } | undefined)?.slot;
  const result = await sendSnapshotNow(new Date(), isSnapshotSlot(asked) ? asked : 'midday');
  return ok(res, result, result.logOnly ? 'Computed (log-only — no webhook configured)' : result.sent ? 'Posted to Slack' : 'Webhook post failed');
}));

// GET /api/admin/dashboard/realtime  — light, polled every few seconds by the UI
adminRouter.get('/dashboard/realtime', ah(async (_req, res) => {
  const hourAgo = new Date(Date.now() - 3600_000);
  const dayAgo = new Date(Date.now() - 864e5);
  // "Active today" = customers with genuine activity since the start of the current
  // India day (00:00 IST). lastActivityAt is bumped only by customer-caused activity.
  const istMidnight = istDayStart(new Date());
  const [activeSessions, activeToday, eventsLastHour, appsToday, disbursedToday, unreadNotifs] = await Promise.all([
    prisma.session.count({ where: { endedAt: null, startedAt: { gte: dayAgo } } }),
    prisma.customer.count({ where: { lastActivityAt: { gte: istMidnight }, AND: [customerOtpWhere()] } }),
    prisma.activityEvent.count({ where: { ts: { gte: hourAgo } } }),
    prisma.loanApplication.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.loan.count({ where: { disbursedAt: { gte: dayAgo } } }),
    prisma.notification.count({ where: { read: false } }),
  ]);
  return ok(res, { activeSessions, activeToday, eventsLastHour, appsToday, disbursedToday, unreadNotifs, ts: new Date().toISOString() }, 'Realtime');
}));

// GET /api/admin/dashboard/charts?days=14
adminRouter.get('/dashboard/charts', ah(async (req, res) => {
  const days = Math.min(90, Math.max(7, parseInt(String(req.query.days ?? '14'), 10) || 14));
  const since = new Date(Date.now() - days * 864e5);

  const [apps, loans, leadsBySource, appsByType] = await Promise.all([
    prisma.loanApplication.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.loan.findMany({ where: { disbursedAt: { gte: since } }, select: { disbursedAt: true, principal: true } }),
    prisma.lead.groupBy({ by: ['source'], _count: { _all: true } }),
    prisma.loanApplication.groupBy({ by: ['loanType'], _count: { _all: true } }),
  ]);

  // Bucket per day (UTC date key).
  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const series: Record<string, { date: string; applications: number; disbursals: number; disbursed: number }> = {};
  for (let i = 0; i < days; i++) {
    const k = dayKey(new Date(since.getTime() + i * 864e5));
    series[k] = { date: k, applications: 0, disbursals: 0, disbursed: 0 };
  }
  apps.forEach((a) => { const k = dayKey(a.createdAt); if (series[k]) series[k].applications++; });
  loans.forEach((l) => { const k = dayKey(l.disbursedAt); if (series[k]) { series[k].disbursals++; series[k].disbursed += l.principal; } });

  return ok(res, {
    timeseries: Object.values(series),
    leadsBySource: leadsBySource.map((g) => ({ source: g.source, count: g._count._all })),
    applicationsByType: appsByType.map((g) => ({ type: g.loanType, count: g._count._all })),
  }, 'Charts');
}));

// GET /api/admin/dashboard/graphs?from=&to=&days=14
// The Dashboard graphs. People are counted once. `from`/`to` scope the funnel (people who signed up in the range), the
// outcomes and the amounts (applications created in the range); `days` is the window of the three daily graphs, in
// India days. Rules and wording: lib/dashboardGraphs.ts.
adminRouter.get('/dashboard/graphs', ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const range = dateRange(q);
  const from = range?.gte ?? new Date(0);
  const to = range?.lte ?? new Date('9999-12-31T00:00:00Z');
  const days = clampDays(q.days);
  const n = (v: unknown) => Number(v ?? 0);

  const [funnel, outcomes, amounts, daily] = await Promise.all([
    prisma.$queryRaw<Record<string, bigint>[]>`
      SELECT count(*) AS "signedUp",
             count(*) FILTER (WHERE u."phoneVerified") AS "verified",
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "LoanApplication" a WHERE a."userId" = u."id" AND a."status"::text NOT IN ('draft', 'pan_pending'))) AS "checked",
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "LoanApplication" a JOIN "Offer" o ON o."applicationId" = a."id" WHERE a."userId" = u."id")) AS "gotOffers",
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "LoanApplication" a JOIN "LenderApplication" l ON l."applicationId" = a."id" WHERE a."userId" = u."id")) AS "applied"
      FROM "User" u
      WHERE u."createdAt" >= ${from} AND u."createdAt" <= ${to} AND u."phoneVerified"`,
    // Each person's LATEST application in the range decides their outcome.
    prisma.$queryRaw<{ status: string; count: bigint }[]>`
      SELECT x."status", count(*) AS "count" FROM (
        SELECT DISTINCT ON (a."userId") a."userId", a."status"::text AS "status"
        FROM "LoanApplication" a
        WHERE a."createdAt" >= ${from} AND a."createdAt" <= ${to}
        ORDER BY a."userId", a."createdAt" DESC
      ) x GROUP BY x."status"`,
    prisma.$queryRaw<{ band: string; count: bigint; total: bigint | null }[]>`
      SELECT CASE WHEN a."amount" < 50000 THEN 'under50k' WHEN a."amount" < 200000 THEN '50kTo2L'
                  WHEN a."amount" < 500000 THEN '2LTo5L' ELSE '5LPlus' END AS "band",
             count(*) AS "count", sum(a."amount") AS "total"
      FROM "LoanApplication" a
      WHERE a."createdAt" >= ${from} AND a."createdAt" <= ${to}
      GROUP BY 1`,
    // One row per India day, today last. Timestamps are stored in UTC.
    prisma.$queryRaw<{ day: string; signups: bigint; checks: bigint; applies: bigint }[]>`
      WITH d AS (
        SELECT generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date - (${days}::int - 1),
                               (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day')::date AS day
      )
      SELECT to_char(d.day, 'YYYY-MM-DD') AS "day",
        (SELECT count(*) FROM "User" u WHERE u."phoneVerified" AND (u."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = d.day) AS "signups",
        (SELECT count(*) FROM "LoanApplication" a WHERE (a."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = d.day) AS "checks",
        (SELECT count(*) FROM "LenderApplication" l WHERE (l."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = d.day) AS "applies"
      FROM d ORDER BY d.day`,
  ]);

  const f = funnel[0] ?? {};
  const amount = amountRows(amounts.map((a) => ({ band: a.band, count: n(a.count) })));
  return ok(res, {
    funnel: funnelRows({ signedUp: n(f.signedUp), verified: n(f.verified), checked: n(f.checked), gotOffers: n(f.gotOffers), applied: n(f.applied) }),
    outcomes: outcomeRows(outcomes.map((o) => ({ status: o.status, count: n(o.count) }))),
    amounts: { ...amount, totalRupees: amounts.reduce((sum, a) => sum + n(a.total), 0) },
    days,
    daily: daily.map((d) => ({ day: d.day, signups: n(d.signups), checks: n(d.checks), applies: n(d.applies) })),
  }, 'Dashboard graphs');
}));

// GET /api/admin/dashboard/people-daily?days=7|30|90   or   ?from=YYYY-MM-DD&to=YYYY-MM-DD
// The Dashboard's "People per day" graph. Days are India days. Each line counts PEOPLE, once per day:
//   registered = customers who first appeared that day (same rule as the Total customers card: no unverified numbers)
//   applied    = people who sent an application for offers that day
//   gotOffers  = of those, people whose application came back with at least one offer
//   rejected   = of those, people whose application ended with no lender offering a loan (and none of that day's got offers)
// Window rules: lib/dashboardGraphs.ts dailyWindow.
adminRouter.get('/dashboard/people-daily', ah(async (req, res) => {
  const [{ today }] = await prisma.$queryRaw<{ today: string }[]>`SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "today"`;
  const w = dailyWindow(req.query as Record<string, unknown>, today);
  // One day (Today / Yesterday) is drawn per HOUR, India time (a per-day graph of one day is a single dot); today stops
  // at the current hour. Each line still counts a person once per bucket. `day` is then "YYYY-MM-DDTHH:00".
  const hourly = w.from === w.to;
  const ist = (col: Prisma.Sql) => Prisma.sql`(${col} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')`;
  const bucket = (col: Prisma.Sql) => hourly ? Prisma.sql`date_trunc('hour', ${ist(col)})` : Prisma.sql`${ist(col)}::date`;
  const series = hourly
    ? Prisma.sql`SELECT generate_series(${w.from}::date::timestamp,
        least(${w.from}::date::timestamp + interval '23 hours', date_trunc('hour', now() AT TIME ZONE 'Asia/Kolkata')),
        interval '1 hour') AS day`
    : Prisma.sql`SELECT generate_series(${w.from}::date, ${w.to}::date, interval '1 day')::date AS day`;
  const label = hourly ? Prisma.sql`to_char(d.day, 'YYYY-MM-DD"T"HH24:00')` : Prisma.sql`to_char(d.day, 'YYYY-MM-DD')`;
  const rows = await prisma.$queryRaw<{ day: string; registered: bigint; applied: bigint; gotOffers: bigint; rejected: bigint; appliedOffers: bigint; checkFailed: bigint }[]>`
    WITH d AS (
      ${series}
    ), u AS (
      -- Customers (the "Total customers" card's rule), by when they first appeared. Numbers that asked for an
      -- OTP and never entered it are left out (lib/listFilters.ts VERIFIED_CUSTOMER_SQL).
      SELECT ${bucket(Prisma.sql`c."createdAt"`)} AS day, count(*) AS n
      FROM "Customer" c
      WHERE ${ist(Prisma.sql`c."createdAt"`)}::date BETWEEN ${w.from}::date AND ${w.to}::date
        AND ${VERIFIED_CUSTOMER_SQL}
      GROUP BY 1
    ), p AS (
      -- one row per person per bucket: did any of its applications get an offer, or end with no offers
      SELECT ${bucket(Prisma.sql`a."createdAt"`)} AS day, a."userId",
             bool_or(EXISTS (SELECT 1 FROM "Offer" o WHERE o."applicationId" = a."id")) AS offered,
             bool_or(${NO_OFFERS_APP_SQL}) AS rejected,
             -- the check failed for a technical reason, or has not answered yet
             bool_or(a."status"::text IN ('failed', 'prequalifying', 'under_review', 'handoff') AND NOT ${NO_OFFERS_APP_SQL}) AS failed
      FROM "LoanApplication" a
      WHERE ${ist(Prisma.sql`a."createdAt"`)}::date BETWEEN ${w.from}::date AND ${w.to}::date
        AND a."status"::text NOT IN ('draft', 'pan_pending')
      GROUP BY 1, 2
    ), a AS (
      SELECT day, count(*) AS applied, count(*) FILTER (WHERE offered) AS offered, count(*) FILTER (WHERE rejected AND NOT offered) AS rejected,
             count(*) FILTER (WHERE failed AND NOT offered AND NOT rejected) AS failed
      FROM p GROUP BY 1
    ), ap AS (
      -- people who applied to an offer: tapped Apply on an Aurix lender's offer, or went through to Yubi
      SELECT ${bucket(Prisma.sql`z.at`)} AS day, count(DISTINCT z."userId") AS n FROM (
        SELECT la."appliedAt" AS at, x."userId"
        FROM "LenderApplication" la JOIN "LoanApplication" x ON x.id = la."applicationId"
        UNION ALL
        SELECT r."appliedAt", r."userId"
        FROM "PartnerReferral" r WHERE r.provider = 'ympl' AND r."appliedAt" IS NOT NULL) z
      WHERE ${ist(Prisma.sql`z.at`)}::date BETWEEN ${w.from}::date AND ${w.to}::date
      GROUP BY 1
    )
    SELECT ${label} AS "day", coalesce(u.n, 0) AS "registered", coalesce(a.applied, 0) AS "applied",
           coalesce(a.offered, 0) AS "gotOffers", coalesce(a.rejected, 0) AS "rejected", coalesce(ap.n, 0) AS "appliedOffers",
           coalesce(a.failed, 0) AS "checkFailed"
    FROM d LEFT JOIN u ON u.day = d.day LEFT JOIN a ON a.day = d.day LEFT JOIN ap ON ap.day = d.day
    ORDER BY d.day`;
  const days = rows.map((r) => ({ day: r.day, registered: Number(r.registered), applied: Number(r.applied), gotOffers: Number(r.gotOffers), rejected: Number(r.rejected), appliedOffers: Number(r.appliedOffers), checkFailed: Number(r.checkFailed), notChecked: 0 }));
  // The boxes above the graph are for the WHOLE range: the people who checked eligibility in it, once each, by their
  // CURRENT status (the Dashboard cards' rule, lib/peopleMetrics.ts), so "All dates" shows exactly the cards' numbers.
  // The lines show what happened on each day; a box says where those people stand now.
  const checkedUsers = await prisma.$queryRaw<{ userId: string; phone: string | null }[]>`
    SELECT DISTINCT a."userId", u.phone
    FROM "LoanApplication" a JOIN "User" u ON u.id = a."userId"
    WHERE (a."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${w.from}::date AND ${w.to}::date
      AND (a."status"::text NOT IN ('draft', 'pan_pending')
           -- a stored state can lag: an application already sent to a lender is checked whatever it says
           OR EXISTS (SELECT 1 FROM "LenderApplication" la WHERE la."applicationId" = a.id))`;
  const rangeCustomers = checkedUsers.length
    ? await prisma.customer.findMany({
        where: { AND: [customerOtpWhere(), { OR: [
          { userId: { in: checkedUsers.map((u) => u.userId) } },
          { phone: { in: checkedUsers.map((u) => u.phone).filter((v): v is string => !!v) } },
        ] }] },
        select: { id: true, userId: true, phone: true, currentStage: true, createdAt: true },
      })
    : [];
  // "Joined earlier" (the small tag on each box): the person was already a customer before the range started, so they
  // are not in the Users box and came back in this range. Lets an admin see that Got offers / No offers are not only
  // the range's new users (1 Dec 2026: 157 new users, 165 checked, of whom 39 had joined earlier).
  const rangeStart = new Date(`${w.from}T00:00:00+05:30`);
  const rangeCounts: Record<string, number> = {};
  const earlierCounts: Record<string, number> = {};
  const rangeStatuses = await loadCustomerStatuses(rangeCustomers);
  for (const c of rangeCustomers) {
    const st = rangeStatuses.get(c.id);
    if (!st) continue;
    rangeCounts[st.key] = (rangeCounts[st.key] ?? 0) + 1;
    if (c.createdAt < rangeStart) earlierCounts[st.key] = (earlierCounts[st.key] ?? 0) + 1;
  }
  const pm = peopleMetrics(rangeCounts);
  const pmEarlier = peopleMetrics(earlierCounts);
  // Applied to offers in the range: each person once, however many lenders or days.
  const [ap] = await prisma.$queryRaw<{ n: bigint; earlier: bigint }[]>`
    SELECT count(DISTINCT z."userId") AS n,
           count(DISTINCT z."userId") FILTER (WHERE EXISTS (
             SELECT 1 FROM "User" u JOIN "Customer" c ON c."userId" = u.id OR c.phone = u.phone
             WHERE u.id = z."userId" AND c."createdAt" < ${rangeStart})) AS earlier
    FROM (
      SELECT x."userId", la."appliedAt" AS at FROM "LenderApplication" la JOIN "LoanApplication" x ON x.id = la."applicationId"
      UNION ALL
      SELECT r."userId", r."appliedAt" FROM "PartnerReferral" r WHERE r.provider = 'ympl' AND r."appliedAt" IS NOT NULL) z
    WHERE (z.at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${w.from}::date AND ${w.to}::date`;
  const totals = {
    ...peopleRangeTotals(days.reduce((n, d) => n + d.registered, 0), { applied: pm.checked, gotOffers: pm.gotOffers, rejected: pm.noOffers }),
    appliedOffers: Number(ap?.n ?? 0),
    // Of each box, how many joined before the range (0 for "All dates").
    // Checked in the range, but the check failed (technical) or has not answered: by current status, like the other boxes.
    checkFailed: CHECK_FAILED_STATUSES.reduce((n, k) => n + (rangeCounts[k] ?? 0), 0),
    notChecked: 0,
    earlier: {
      appliedOffers: Number(ap?.earlier ?? 0), applied: pmEarlier.checked, gotOffers: pmEarlier.gotOffers, rejected: pmEarlier.noOffers,
      checkFailed: CHECK_FAILED_STATUSES.reduce((n, k) => n + (earlierCounts[k] ?? 0), 0),
    },
  };

  // The range's NEW users (the Users box), each placed in exactly one box (lib/dashboardGraphs.ts newUserPlace), so the
  // boxes can be reconciled with Users. "Not checked yet" comes from here, per day too (by the day they joined).
  const rangeEnd = new Date(new Date(`${w.to}T00:00:00+05:30`).getTime() + 86_400_000);
  const newCustomers = await prisma.customer.findMany({
    where: { createdAt: { gte: rangeStart, lt: rangeEnd }, AND: [customerOtpWhere()] },
    select: { id: true, userId: true, phone: true, currentStage: true, createdAt: true },
  });
  const newStatuses = await loadCustomerStatuses(newCustomers);
  const checkedInRange = new Set(rangeCustomers.map((c) => c.id));
  const newUsers: Record<NewUserPlace, number> = { gotOffers: 0, noOffers: 0, checkFailed: 0, notChecked: 0, later: 0, other: 0 };
  const byBucket = new Map(days.map((d) => [d.day, d]));
  for (const c of newCustomers) {
    const place = newUserPlace(newStatuses.get(c.id)?.key, checkedInRange.has(c.id));
    newUsers[place] += 1;
    if (place !== 'notChecked') continue;
    const istIso = new Date(c.createdAt.getTime() + 330 * 60_000).toISOString();
    const row = byBucket.get(hourly ? `${istIso.slice(0, 13)}:00` : istIso.slice(0, 10));
    if (row) row.notChecked += 1;
  }
  totals.notChecked = newUsers.notChecked;
  return ok(res, { from: w.from, to: w.to, today, hourly, days, totals, newUsers }, 'People per day');
}));

// GET /api/admin/dashboard/partners
// The Dashboard's lender status graphs. Aurix = PEOPLE, once each, by their real status (the same read and rules as
// the Dashboard cards and the Customers page: lib/peopleMetrics.ts); Yubi = customers who went to Yubi; Revasure =
// what it answered to the leads we sent. All time.
adminRouter.get('/dashboard/partners', ah(async (_req, res) => {
  const customers = await prisma.customer.findMany({
    where: { AND: [customerOtpWhere()] },
    select: { id: true, userId: true, phone: true, currentStage: true },
  });
  const [full, aurixOnly, rev, yubi] = await Promise.all([
    loadCustomerStatuses(customers),
    // Aurix side only: Yubi has its own column in the chart, so its outcomes must not be counted in both.
    loadCustomerStatuses(customers, { yubi: false }),
    // Revasure and Yubi: PEOPLE too, each by their latest lead / referral (several leads for one person were counted
    // once per lead until 2026-12-02). Yubi = EVERY person Yubi holds, once, by the referral that got furthest
    // (lib/yubiPeople.ts; until 2026-12-07 only the people who opened Yubi's pages were counted).
    prisma.$queryRaw<{ status: string; count: bigint }[]>`
      SELECT status, count(*) AS count FROM (
        SELECT DISTINCT ON ("userId") status FROM "RevasureLead" ORDER BY "userId", "createdAt" DESC) x
      GROUP BY 1`,
    loadYubiPeople().then(yubiPeopleCounts),
  ]);
  const counts: Record<string, number> = {};
  for (const s of aurixOnly.values()) counts[s.key] = (counts[s.key] ?? 0) + 1;
  const aurix = aurixPeopleSlices(counts);
  const yubiPart = yubiSlices(yubi);
  const revPart = revasureSlices(rev.map((r) => ({ status: String(r.status), count: Number(r.count) })));
  const parts = {
    aurix: { ...aurix, people: aurix.total },
    yubi: { ...yubiPart, people: yubiPart.total },
    revasure: { ...revPart, people: revPart.total },
  };
  return ok(res, {
    ...parts,
    // The same numbers shaped for ONE chart: a row per status, a count per lender.
    statusRows: lenderStatusRows(parts),
    // The pie beside it: the four header-card groups (Offer received / In progress / Disbursed / Rejected), people once each.
    overall: overallFromPeople(customers.map((c) => ({ full: full.get(c.id)?.key, aurixOnly: aurixOnly.get(c.id)?.key }))),
  }, 'Partners');
}));

// GET /api/admin/dashboard/active-today?limit=25
// The Dashboard's "Active today" table: customers who did something themselves since 00:00 India time, newest first.
// For each: the last thing they did today (their latest app / website journey step), when, and their real status
// (lib/customerStatus.ts, the same one the Customers page shows). `total` is everyone active today, not just this page.
adminRouter.get('/dashboard/active-today', ah(async (req, res) => {
  const limit = Math.min(100, Math.max(5, parseInt(String(req.query.limit ?? '25'), 10) || 25));
  const dayStart = istDayStart(new Date());
  // lastActivityAt moves only on the customer's own actions (system events do not bump it).
  const where = { lastActivityAt: { gte: dayStart }, AND: [customerOtpWhere()] };
  const [rows, total] = await Promise.all([
    prisma.customer.findMany({
      where, orderBy: { lastActivityAt: 'desc' }, take: limit,
      select: { id: true, name: true, phone: true, userId: true, currentStage: true, lastActivityAt: true },
    }),
    prisma.customer.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const userIds = rows.map((r) => r.userId).filter((v): v is string => Boolean(v));
  const [statuses, accounts, events] = await Promise.all([
    loadCustomerStatuses(rows),
    // The customer row often has no name (it is created at the first touch); the account has the real one.
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, firstName: true, lastName: true } })
      : Promise.resolve([]),
    ids.length
      ? prisma.journeyEvent.findMany({
          where: { customerId: { in: ids }, occurredAt: { gte: dayStart }, channel: { in: ['app', 'website'] } },
          orderBy: { occurredAt: 'desc' },
          select: { customerId: true, name: true, channel: true, occurredAt: true },
        })
      : Promise.resolve([]),
  ]);
  // Newest first, so the first event seen for a customer is their latest today.
  const lastBy = new Map<string, { name: string; channel: string; occurredAt: Date }>();
  for (const e of events) if (!lastBy.has(e.customerId)) lastBy.set(e.customerId, e);
  const accountName = new Map(accounts.map((u) => [u.id, (u.fullName || [u.firstName, u.lastName].filter(Boolean).join(' ') || '').trim() || null]));

  return ok(res, {
    total,
    rows: rows.map((r) => {
      const last = lastBy.get(r.id);
      const st = statuses.get(r.id);
      return {
        id: r.id,
        name: r.name || (r.userId ? accountName.get(r.userId) ?? null : null),
        phone: r.phone,
        // null when they were active but took no journey step today (opened the app, looked around).
        action: last?.name ?? null,
        channel: last?.channel ?? null,
        at: r.lastActivityAt,
        status: st ? { key: st.key, label: st.label, tone: st.tone } : null,
      };
    }),
  }, 'Active today');
}));

// GET /api/admin/applications/summary?search=&from=&to=
// The Applications page: for each lender, how many records there are and how many are in each status chip, following
// the page's search and dates (never its status chip). The cards on top call it with no filters.
//   aurix    = SwiftLoan applications (the offers check). Chips: listFilters AURIX_CHIP_KEYS (an application with an applied
//              offer by its lender's furthest progress, otherwise by its stored status); zero chips are left out.
//   yubi     = PEOPLE Yubi holds, once each (lib/yubiPeople.ts), opened Yubi's pages or sent in the background; `opened`
//              = 1 / 0 narrows it. Chips: Yubi's own latest status on the person's furthest referral, or "waiting".
//   revasure = leads sent to Revasure. Chips: success, ineligible, low_income (saved, not sent: income below 10,000), duplicate, failed, pending.
adminRouter.get('/applications/summary', ah(async (req, res) => {
  const q = { ...(req.query as Record<string, unknown>), status: undefined, allStatuses: '1' };
  const matchedUserIds = await findUserIdsBySearch(searchTerm(q));
  const [aurix, yubi, revasure] = await Promise.all([
    // One count per chip, with the SAME where the list uses for that chip (listFilters aurixChipWhere), so a chip's
    // count is its list's total and the chips add up to All (each application is in exactly one chip).
    Promise.all(AURIX_CHIP_KEYS.map(async (k) => [k, await prisma.loanApplication.count({ where: buildLoanWhere({ ...q, status: k }) })] as const)),
    loadYubiPeople().then((all) => {
      const f = yubiFilterFrom(q, matchedUserIds, !!searchTerm(q));
      // Chips follow the Opened / Background switch; the switch's own two counts do not.
      const whole = countYubiPeople(filterYubiPeople(all, { ...f, opened: null }, { ignoreStatus: true }));
      return { ...countYubiPeople(filterYubiPeople(all, f, { ignoreStatus: true })), opened: whole.opened, background: whole.background, everyone: whole.total };
    }),
    prisma.revasureLead.groupBy({ by: ['status'], where: buildRevasureWhere(q, matchedUserIds), _count: { _all: true } }),
  ]);
  const add = (m: Record<string, number>, k: string, n: number) => { m[k] = (m[k] ?? 0) + n; };
  const a: Record<string, number> = {};
  for (const [k, n] of aurix) if (n > 0) a[k] = n;
  const y = yubi.byStatus;
  const r: Record<string, number> = {};
  for (const g of revasure) add(r, g.status, g._count._all);
  const total = (m: Record<string, number>) => Object.values(m).reduce((s, n) => s + n, 0);
  return ok(res, {
    aurix: { total: total(a), counts: a },
    yubi: { total: yubi.total, counts: y, opened: yubi.opened, background: yubi.background, everyone: yubi.everyone },
    revasure: { total: total(r), counts: r },
  }, 'Applications summary');
}));

// GET /api/admin/live-feed?limit=30
adminRouter.get('/live-feed', ah(async (req, res) => {
  const limit = Math.min(100, Math.max(5, parseInt(String(req.query.limit ?? '30'), 10) || 30));
  const events = await prisma.activityEvent.findMany({ orderBy: { ts: 'desc' }, take: limit });

  // Attach who each event belongs to, so the feed can name the person and link
  // through to them. Batched (one query for the whole page) rather than a join
  // per row. ActivityEvent.userId is a User id; the drill-through page is keyed
  // by Customer, so resolve both here.
  const userIds = [...new Set(events.map((e) => e.userId).filter(Boolean) as string[])];
  const [users, customers] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, phone: true } })
      : Promise.resolve([]),
    userIds.length
      ? prisma.customer.findMany({ where: { userId: { in: userIds } }, select: { id: true, userId: true } })
      : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const customerByUserId = new Map(customers.map((c) => [c.userId!, c.id]));

  const enriched = events.map((e) => ({
    ...e,
    user: e.userId ? userById.get(e.userId) ?? null : null,
    customerId: e.userId ? customerByUserId.get(e.userId) ?? null : null,
  }));
  return ok(res, enriched, 'Live feed');
}));

// GET /api/admin/active-users?limit=  — most-recently-active users, newest first,
// each with their phone and device/OS (from the latest session).
adminRouter.get('/active-users', ah(async (req, res) => {
  const limit = Math.min(50, Math.max(5, parseInt(String(req.query.limit ?? '15'), 10) || 15));
  // Pull a generous window of recent sessions, then keep the newest one per user
  // so a chatty user does not crowd out everyone else.
  // Only signed-in users: activity without a login is not shown (nor stored any more).
  const sessions = await prisma.session.findMany({
    where: { userId: { not: null } },
    orderBy: { startedAt: 'desc' },
    take: limit * 8,
    select: { id: true, userId: true, deviceInfo: true, startedAt: true, endedAt: true, pagesVisited: true },
  });

  const seen = new Set<string>();
  const picked: typeof sessions = [];
  for (const s of sessions) {
    const key = s.userId ?? `anon:${s.id}`; // anonymous sessions never dedupe together
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(s);
    if (picked.length >= limit) break;
  }

  const userIds = [...new Set(picked.map((s) => s.userId).filter(Boolean) as string[])];
  const [users, customers] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, phone: true } })
      : Promise.resolve([]),
    userIds.length
      ? prisma.customer.findMany({ where: { userId: { in: userIds } }, select: { id: true, userId: true, currentStage: true } })
      : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const custByUserId = new Map(customers.map((c) => [c.userId!, c]));

  const rows = picked.map((s) => {
    const u = s.userId ? userById.get(s.userId) : null;
    const c = s.userId ? custByUserId.get(s.userId) : null;
    const d = (s.deviceInfo ?? {}) as Record<string, unknown>;
    const platform = d.platform ? String(d.platform) : null;
    const osVersion = d.osVersion ? String(d.osVersion) : null;
    return {
      userId: s.userId ?? null,
      customerId: c?.id ?? null,
      name: u?.fullName ?? null,
      phone: u?.phone ?? null,
      stage: c?.currentStage ?? null,
      os: platform ? `${platform}${osVersion ? ` ${osVersion}` : ''}` : null,
      device: d.model ? String(d.model) : null,
      appVersion: d.appVersion ? String(d.appVersion) : null,
      lastActiveAt: s.startedAt,
      online: !s.endedAt,
      pagesVisited: s.pagesVisited,
    };
  });
  return ok(res, rows, 'Active users');
}));

// ─────────────────────────── loans / pipeline ───────────────────────────

// GET /api/admin/loans?status=&search=&lenderResult=any|approved|disbursed|rejected|in_progress&from=&to=&page=&pageSize=
// The filters are built by buildLoanWhere, the same function the CSV export and
// "start a campaign" use, so a file or campaign always matches the list.
adminRouter.get('/loans', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const where = buildLoanWhere(req.query as Record<string, unknown>);

  const [rows, total, requestedAgg] = await Promise.all([
    prisma.loanApplication.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip, take,
      include: {
        user: { select: { id: true, fullName: true, phone: true, pincode: true } },
        loan: true,
        _count: { select: { offers: true } },
        // Per-lender applications for this row (applied offers + their own
        // status), so the pipeline can show "3 lenders · 1 approved, 2 pending"
        // rather than just the parent application's single status.
        offers: {
          where: { applied: true },
          select: { id: true, lenderName: true, lenderStatus: true, partner: { select: { name: true } } },
        },
      },
    }),
    prisma.loanApplication.count({ where }),
    // Total requested across the WHOLE filtered pipeline (not just this page).
    prisma.loanApplication.aggregate({ _sum: { amount: true }, where }),
  ]);

  return ok(res, rows, 'Loans', { ...paginate(page, pageSize, total), requestedTotal: requestedAgg._sum.amount ?? 0 });
}));

// GET /api/admin/loans/:id  — single application + loan journey
adminRouter.get('/loans/:id', ah(async (req, res) => {
  const app = await prisma.loanApplication.findUnique({
    where: { id: req.params.id },
    include: {
      user: true,
      offers: { include: { partner: true }, orderBy: { createdAt: 'asc' } },
      loan: { include: { repayments: { orderBy: { dueDate: 'asc' } } } },
      kyc: true,
    },
  });
  if (!app) throw new HttpError(404, 'Application not found');
  // The lender's own words (admin only) ride on each offer so the lender timelines can show them.
  (app as any).offers = await attachLenderNotes(app.offers);

  // Timeline of loan-step events for this application/loan.
  const timeline = await prisma.activityEvent.findMany({
    where: { OR: [{ userId: app.userId, eventType: 'funnel' }] },
    orderBy: { ts: 'asc' }, take: 100,
  });

  return ok(res, { application: app, timeline }, 'Loan journey');
}));

// POST /api/admin/loans/:id/refresh-status — admin forces a live pull of this
// application's status from the lender (same fetch as the app's Refresh button
// and the scheduled poller) and persists any forward-only change. Write-role,
// audited. Returns the mapped result; the page re-reads /loans/:id to show it.
adminRouter.post('/loans/:id/refresh-status', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const r = await refreshApplicationStatus(req.params.id);
  if (!r.ok && r.error === 'Application not found') throw new HttpError(404, 'Application not found');

  // Also pull any Yubi (YMPL) referral this application proceeded with, so the
  // admin's manual refresh covers every lender on the loan, not just Aurix.
  if (yubiEnabled()) {
    const refs = await prisma.partnerReferral.findMany({
      where: { applicationId: req.params.id, provider: 'ympl' },
      select: { id: true, applicationId: true, userId: true },
    });
    for (const ref of refs) {
      await getReferralStatus(ref.applicationId, ref.userId).catch(() => {});
      await prisma.partnerReferral.update({ where: { id: ref.id }, data: { lastStatusCheckedAt: new Date() } }).catch(() => {});
    }
  }
  return ok(res, {
    changed: r.changed,
    status: r.status,
    mappedStatus: r.mappedStatus,
    skipped: r.skipped ?? null,
    error: r.error ?? null,
  }, r.changed ? 'Status updated from lender' : r.error ? 'Could not reach the lender' : r.skipped === 'no_user' ? 'No customer on this application' : 'Already up to date — no change from the lender');
}));

// ─────────────────────────── onboarding ───────────────────────────

// GET /api/admin/onboarding?status=&page=&pageSize=
adminRouter.get('/onboarding', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const status = req.query.status ? String(req.query.status) : undefined;
  const where: Record<string, unknown> = {};
  if (status) where.status = status;

  const [rows, total] = await Promise.all([
    prisma.onboardingFunnel.findMany({ where, orderBy: { updatedAt: 'desc' }, skip, take }),
    prisma.onboardingFunnel.count({ where }),
  ]);
  // Step distribution for the funnel widget.
  const byStep = await prisma.onboardingFunnel.groupBy({ by: ['stepName', 'status'], _count: { _all: true } });
  return ok(res, { rows, byStep }, 'Onboarding', paginate(page, pageSize, total));
}));

// GET /api/admin/onboarding/:userId — single user's onboarding journey
adminRouter.get('/onboarding/:userId', ah(async (req, res) => {
  const steps = await prisma.onboardingFunnel.findMany({ where: { userId: req.params.userId }, orderBy: { createdAt: 'asc' } });
  const events = await prisma.activityEvent.findMany({ where: { userId: req.params.userId }, orderBy: { ts: 'asc' }, take: 200 });
  return ok(res, { steps, events }, 'Onboarding journey');
}));

// ─────────────────────────── leads ───────────────────────────

// GET /api/admin/leads?status=&source=&search=&page=&pageSize=
adminRouter.get('/leads', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const where: Record<string, unknown> = {};
  if (req.query.status) where.status = String(req.query.status);
  if (req.query.source) where.source = String(req.query.source);
  if (req.query.search) {
    const s = String(req.query.search).trim();
    where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { phone: { contains: s } }, { city: { contains: s, mode: 'insensitive' } }];
  }
  const [rows, total] = await Promise.all([
    prisma.lead.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.lead.count({ where }),
  ]);

  // WS10 — attach the cross-channel conversation memory for each lead's number, so
  // the Leads page answers "have we actually spoken to this person, and where?"
  // rather than only "did they submit a form". One batched read off the
  // denormalised summary table, not an aggregation per row.
  const phones = Array.from(new Set(rows.map((r) => normalisePhone(r.phone)).filter(Boolean) as string[]));
  const summaries = phones.length
    ? await prisma.conversationSummary.findMany({ where: { phone: { in: phones } } })
    : [];
  const byPhone = new Map(summaries.map((s) => [s.phone, s]));

  return ok(
    res,
    rows.map((r) => {
      const s = byPhone.get(normalisePhone(r.phone) ?? '');
      return {
        ...r,
        conversations: s
          ? {
              count: s.conversationCount,
              channels: s.channels,
              channelLabels: s.channels.map((c) => CHANNEL_LABELS[c] ?? c),
              lastAt: s.lastAt,
              lastChannel: s.lastChannel,
              lastChannelLabel: s.lastChannel ? CHANNEL_LABELS[s.lastChannel] ?? s.lastChannel : null,
              lastOutcome: s.lastOutcome,
              /** False = inferred from the transcript; the UI must not imply certainty. */
              lastOutcomeConfirmed: s.lastOutcomeSource === 'agent',
              summary: s.summary,
            }
          : { count: 0, channels: [], channelLabels: [], lastAt: null, lastChannel: null,
              lastChannelLabel: null, lastOutcome: null, lastOutcomeConfirmed: false, summary: null },
      };
    }),
    'Leads',
    paginate(page, pageSize, total),
  );
}));

// GET /api/admin/leads/:id  — lead + (if converted) the user + any activity matched by phone
adminRouter.get('/leads/:id', ah(async (req, res) => {
  const lead = await prisma.lead.findUnique({ where: { id: req.params.id } });
  if (!lead) throw new HttpError(404, 'Lead not found');

  // If the lead converted to a real user, pull that user + their applications for the journey.
  let convertedUser = null;
  if (lead.convertedUserId) {
    convertedUser = await prisma.user.findUnique({
      where: { id: lead.convertedUserId },
      select: {
        id: true, fullName: true, phone: true, createdAt: true,
        applications: { select: { id: true, ref: true, amount: true, status: true }, orderBy: { createdAt: 'desc' } },
      },
    });
  }
  // WS10 — the full conversation history for this lead's number, so the lead page
  // is the one place an operator sees every exchange across website, phone and
  // app. Keyed on phone rather than lead id, because that is what ties the
  // channels together.
  const phone = normalisePhone(lead.phone);
  const [brief, conversations, customer] = phone
    ? await Promise.all([
        prisma.conversationSummary.findUnique({ where: { phone } }),
        prisma.callAttempt.findMany({ where: { phone }, orderBy: { startedAt: 'desc' }, take: 50 }),
        prisma.customer.findFirst({ where: { phone }, select: { id: true, currentStage: true } }),
      ])
    : [null, [], null];

  return ok(
    res,
    {
      lead,
      convertedUser,
      /** Cross-channel journey record, when this phone has one. */
      customerId: customer?.id ?? null,
      customerStage: customer?.currentStage ?? null,
      /** The paragraph summarising every conversation on this number. */
      brief: brief?.summary ?? null,
      conversationCount: brief?.conversationCount ?? conversations.length,
      channels: brief?.channels ?? [],
      conversations: conversations.map((c) => ({
        id: c.id,
        channel: c.channel,
        channelLabel: CHANNEL_LABELS[c.channel] ?? c.channel,
        agentRole: c.agentRole,
        startedAt: c.startedAt,
        endedAt: c.endedAt,
        durationSec: c.durationSec,
        summary: c.summary,
        transcript: c.transcript,
        outcome: c.outcome,
        outcomeConfirmed: c.outcomeSource === 'agent',
        outcomeSource: c.outcomeSource,
        details: c.details,
        recordingUrl: c.recordingUrl,
        providerConversationId: c.providerConversationId,
      })),
    },
    'Lead',
  );
}));

// PATCH /api/admin/leads/:id  { status?, note? }
adminRouter.patch('/leads/:id', ah(async (req, res) => {
  const lead = await prisma.lead.update({
    where: { id: req.params.id },
    data: { status: req.body?.status ?? undefined, note: req.body?.note ?? undefined },
  });
  log.info('lead updated', { id: lead.id, status: lead.status, noteChanged: req.body?.note !== undefined });
  return ok(res, lead, 'Lead updated');
}));

// ─────────────────────────── downloads / attribution ───────────────────────────

// GET /api/admin/downloads?page=&pageSize=&from=&to=
// `from`/`to` are ISO instants (the client computes them for Today / Yesterday /
// range in the viewer's own timezone). Each row is enriched with the matched
// user's name/phone and their current journey stage.
adminRouter.get('/downloads', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const q = req.query as Record<string, unknown>;
  const installedAt: { gte?: Date; lte?: Date } = {};
  const from = typeof q.from === 'string' ? new Date(q.from) : null;
  const to = typeof q.to === 'string' ? new Date(q.to) : null;
  if (from && !Number.isNaN(from.getTime())) installedAt.gte = from;
  if (to && !Number.isNaN(to.getTime())) installedAt.lte = to;
  const where = Object.keys(installedAt).length ? { installedAt } : {};

  const [rows, total, bySource, byPlatform, contextCount] = await Promise.all([
    prisma.appDownload.findMany({ where, orderBy: { installedAt: 'desc' }, skip, take }),
    prisma.appDownload.count({ where }),
    prisma.appDownload.groupBy({ by: ['source'], where, _count: { _all: true } }),
    prisma.appDownload.groupBy({ by: ['platform'], where, _count: { _all: true } }),
    prisma.appDownload.count({ where: { ...where, contextLoaded: true } }),
  ]);

  // Join the matched users -> identity + current journey stage (same pattern as
  // the active-users view): AppDownload.matchedUserId -> User, Customer.currentStage.
  const userIds = [...new Set(rows.map((r) => r.matchedUserId).filter(Boolean) as string[])];
  const [users, customers] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, firstName: true, phone: true } })
      : Promise.resolve([]),
    userIds.length
      ? prisma.customer.findMany({ where: { userId: { in: userIds } }, select: { userId: true, currentStage: true } })
      : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const custByUserId = new Map(customers.map((c) => [c.userId!, c]));
  const enriched = rows.map((r) => {
    const u = r.matchedUserId ? userById.get(r.matchedUserId) : null;
    const c = r.matchedUserId ? custByUserId.get(r.matchedUserId) : null;
    return {
      ...r,
      userId: r.matchedUserId ?? null,
      userName: u?.fullName ?? u?.firstName ?? null,
      userPhone: u?.phone ?? null,
      stage: c?.currentStage ?? null,
    };
  });

  return ok(res, {
    rows: enriched,
    bySource: bySource.map((g) => ({ source: g.source, count: g._count._all })),
    byPlatform: byPlatform.map((g) => ({ platform: g.platform, count: g._count._all })),
    contextInstalls: contextCount,
    organicInstalls: total - contextCount,
  }, 'Downloads', paginate(page, pageSize, total));
}));

// ─────────────────────────── revasure leads ───────────────────────────

// Total requested worth of the LoanApplications a set of partner rows point to
// (Revasure leads / Yubi referrals carry a plain applicationId FK, no amount of
// their own). Deduped so two rows on the same application count it once. Whole rupees.
/** The SwiftLoan application behind a Yubi referral / Revasure lead: its reference and the amount asked for. */
async function appRefsById(ids: (string | null)[]): Promise<Map<string, { id: string; ref: string; amount: number }>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const apps = await prisma.loanApplication.findMany({ where: { id: { in: want } }, select: { id: true, ref: true, amount: true } });
  return new Map(apps.map((a) => [a.id, a]));
}

async function linkedAppWorth(appIdRows: { applicationId: string | null }[]): Promise<number> {
  const ids = [...new Set(appIdRows.map((r) => r.applicationId).filter((x): x is string => !!x))];
  if (!ids.length) return 0;
  const agg = await prisma.loanApplication.aggregate({ _sum: { amount: true }, where: { id: { in: ids } } });
  return agg._sum.amount ?? 0;
}

// GET /api/admin/revasure?status=&search=&from=&to=&page=&pageSize=
// Leads pushed to Revasure (third lender group, fired in parallel at prequalify).
// status: success|duplicate|ineligible|failed|pending. search matches the source or
// Revasure lead id, or the customer's name or mobile. from/to filter on updatedAt.
// Rows carry the customer but never the stored request or response bodies (those
// hold applicant details); the detail route below returns them, redacted.
// byStatus follows search and dates but not the status param, so the stat strip
// still shows every status for the slice being looked at.
adminRouter.get('/revasure', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const q = req.query as Record<string, unknown>;
  const matchedUserIds = await findUserIdsBySearch(searchTerm(q));
  const where = buildRevasureWhere(q, matchedUserIds);

  const [rows, total, byStatus, allAppIds] = await Promise.all([
    prisma.revasureLead.findMany({
      where, orderBy: { updatedAt: 'desc' }, skip, take,
      select: {
        id: true, applicationId: true, userId: true, sourceLeadId: true, leadId: true, status: true,
        httpStatus: true, message: true, lastError: true, createdAt: true, updatedAt: true,
        // MIS status (uploaded by the admin from Revasure's status sheet).
        misStatus: true, misApprovedAmount: true, misDisbursedAmount: true, misDisbursementDate: true, misUpdatedAt: true,
      },
    }),
    prisma.revasureLead.count({ where }),
    prisma.revasureLead.groupBy({
      by: ['status'],
      // Count EVERY status (allStatuses) so the stat tiles still show Failed /
      // Pending counts — the default list just hides them from the genuine-leads view.
      where: buildRevasureWhere({ ...q, status: undefined, allStatuses: '1' }, matchedUserIds),
      _count: { _all: true },
    }),
    // Application worth across the WHOLE filtered set (not just this page).
    prisma.revasureLead.findMany({ where, select: { applicationId: true } }),
  ]);
  const [people, requestedTotal, apps] = await Promise.all([
    personsByUserId(rows.map((r) => r.userId)),
    linkedAppWorth(allAppIds),
    appRefsById(rows.map((r) => r.applicationId)),
  ]);
  return ok(res, {
    rows: rows.map((r) => ({ ...r, customer: people.get(r.userId) ?? null, application: apps.get(r.applicationId) ?? null })),
    byStatus: byStatus.map((g) => ({ status: g.status, count: g._count._all })),
  }, 'Revasure leads', { ...paginate(page, pageSize, total), requestedTotal });
}));

// GET /api/admin/revasure/:id — one lead's request/response, for support.
// Sensitive keys (PAN, Aadhaar, OTP, tokens, passwords) are dropped at any depth.
adminRouter.get('/revasure/:id', ah(async (req, res) => {
  const lead = await prisma.revasureLead.findUnique({ where: { id: req.params.id } });
  if (!lead) return res.status(404).json({ success: false, message: 'Not found' });
  return ok(res, {
    lead: {
      ...lead,
      requestBody: redactRevasurePayload(lead.requestBody),
      responseBody: redactRevasurePayload(lead.responseBody),
    },
  }, 'Revasure lead');
}));

// ─────────────────────────── yubi (YMPL) referrals ───────────────────────────

// GET /api/admin/yubi?opened=&status=&search=&from=&to=&page=&pageSize=
// Yubi, ONE row per person (owner, 2026-12-07; rules lib/yubiPeople.ts). Everyone Yubi holds is listed: people who
// opened Yubi's pages from our app or website (`opened=1`) and people we sent in the background at the eligibility
// check (`opened=0`), because Yubi works on every lead (it calls them) and reports by webhook. A person's row is the
// referral that got FURTHEST; `referrals` says how many we sent for them. search matches name or mobile; from/to
// filter on the person's latest Yubi activity (opened, or sent). byStatus follows everything but the status param.
// The stored create/auth payloads and the short-lived redirect URL are left out: they can hold tokens.
adminRouter.get('/yubi', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const q = req.query as Record<string, unknown>;
  const matchedUserIds = await findUserIdsBySearch(searchTerm(q));
  const f = yubiFilterFrom(q, matchedUserIds, !!searchTerm(q));
  const all = await loadYubiPeople();
  const slice = filterYubiPeople(all, f, { ignoreStatus: true });
  const counts = countYubiPeople(slice);
  const matched = f.status ? slice.filter((p) => yubiChipOf(p) === f.status) : slice;
  const pagePeople = matched.slice(skip, skip + take);

  const [full, people, requestedTotal, apps] = await Promise.all([
    prisma.partnerReferral.findMany({
      where: { id: { in: pagePeople.map((p) => p.primary.id) } },
      omit: { rawCreate: true, rawAuth: true, redirectUrl: true },
    }),
    personsByUserId(pagePeople.map((p) => p.userId)),
    // Application worth across the WHOLE filtered set (not just this page): each person's primary referral.
    linkedAppWorth(matched.map((p) => ({ applicationId: p.primary.applicationId }))),
    appRefsById(pagePeople.map((p) => p.primary.applicationId)),
  ]);
  const fullById = new Map(full.map((r) => [r.id, r]));
  const rows = pagePeople.flatMap((p) => {
    const r = fullById.get(p.primary.id);
    if (!r) return [];
    const who = people.get(p.userId);
    return [{
      ...r,
      opened: p.opened,
      referrals: p.referrals,
      firstSentAt: p.firstSentAt,
      activityAt: p.activityAt,
      application: apps.get(r.applicationId) ?? null,
      customerId: who?.id ?? null,
      user: who ? { id: p.userId, fullName: who.name, phone: who.phone } : null,
    }];
  });
  return ok(res, {
    rows,
    opened: counts.opened,
    background: counts.background,
    byStatus: Object.entries(counts.byStatus).map(([status, count]) => ({ status, count })),
  }, 'Yubi people', { ...paginate(page, pageSize, matched.length), requestedTotal });
}));

// ─────────────────────────── users ───────────────────────────

// GET /api/admin/users?search=&page=&pageSize=
adminRouter.get('/users', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  // Only accounts whose number was proven with an OTP (lib/listFilters.ts VERIFIED_USER).
  const where: Record<string, unknown> = { ...VERIFIED_USER };
  if (req.query.search) {
    const s = String(req.query.search).trim();
    where.OR = [{ fullName: { contains: s, mode: 'insensitive' } }, { phone: { contains: s } }, { email: { contains: s, mode: 'insensitive' } }];
  }
  // Filter by current journey stage: restrict to the users whose Customer is in
  // that stage. An unknown/empty stage set yields no users (correct).
  const stage = req.query.stage ? String(req.query.stage) : undefined;
  if (stage) {
    const staged = await prisma.customer.findMany({
      where: { currentStage: stage, userId: { not: null } } as Record<string, unknown>,
      select: { userId: true },
    });
    where.id = { in: staged.map((c) => c.userId!) };
  }
  // Joined-date range (ISO instants, computed in the viewer's timezone).
  const createdAt: { gte?: Date; lte?: Date } = {};
  const from = typeof req.query.from === 'string' ? new Date(req.query.from) : null;
  const to = typeof req.query.to === 'string' ? new Date(req.query.to) : null;
  if (from && !Number.isNaN(from.getTime())) createdAt.gte = from;
  if (to && !Number.isNaN(to.getTime())) createdAt.lte = to;
  if (Object.keys(createdAt).length) where.createdAt = createdAt;
  const [rows, total, worthAgg] = await Promise.all([
    prisma.user.findMany({
      where, orderBy: { createdAt: 'desc' }, skip, take,
      select: {
        id: true, fullName: true, firstName: true, phone: true, email: true, pincode: true,
        employment: true, monthlyIncome: true, createdAt: true,
        _count: { select: { applications: true, loans: true } },
      },
    }),
    prisma.user.count({ where }),
    // Total requested worth of every application by the filtered users (whole rupees).
    prisma.loanApplication.aggregate({ _sum: { amount: true }, where: { user: where } }),
  ]);
  // Attach each user's current stage for the stage column.
  const custs = rows.length
    ? await prisma.customer.findMany({ where: { userId: { in: rows.map((r) => r.id) } }, select: { userId: true, currentStage: true } })
    : [];
  const stageByUser = new Map(custs.map((c) => [c.userId!, c.currentStage]));
  const enriched = rows.map((r) => ({ ...r, stage: stageByUser.get(r.id) ?? null }));
  return ok(res, enriched, 'Users', { ...paginate(page, pageSize, total), requestedTotal: worthAgg._sum.amount ?? 0 });
}));

// GET /api/admin/users/:id — full profile + EVERY application the customer made
// across all three lender groups, so an operator can see (and manually track)
// exactly what a customer applied for:
//   • Aurix (Knight Fintech) — LenderApplication rows (one per applied offer)
//   • Yubi (YMPL)            — PartnerReferral rows that reached "applied"
//   • Revasure               — RevasureLead rows (created leads)
// PartnerReferral/RevasureLead are plain-FK models (no User relation), and
// LenderApplication links via its parent application — so they're fetched by
// userId separately and attached.
adminRouter.get('/users/:id', ah(async (req, res) => {
  const userId = req.params.id;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      applications: { orderBy: { createdAt: 'desc' }, include: { loan: true } },
      loans: { orderBy: { disbursedAt: 'desc' } },
      kyc: true,
      consents: true,
    },
  });
  if (!user) throw new HttpError(404, 'User not found');

  const [aurixApplications, partnerReferrals, revasureLeads, customer] = await Promise.all([
    // Aurix: per-lender applications (the actual "applied to this lender" records).
    prisma.lenderApplication.findMany({
      where: { application: { userId } },
      orderBy: { appliedAt: 'desc' },
      include: { offer: { select: { lenderName: true, apr: true, amount: true } } },
      omit: { lenderNote: false, lenderNoteAt: false }, // admin-only columns, hidden everywhere else
    }),
    // Yubi: every referral Yubi holds for this person (opened Yubi's pages or sent in the background).
    prisma.partnerReferral.findMany({
      where: { ...AT_YUBI, userId },
      orderBy: [{ appliedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      omit: { rawCreate: true, rawAuth: true, redirectUrl: true },
    }),
    // Revasure: every lead created for this customer.
    prisma.revasureLead.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } }),
    // Current journey stage (matched by userId, else by phone — the two ways a
    // Customer links to a User).
    prisma.customer.findFirst({
      where: { OR: [{ userId }, ...(user.phone ? [{ phone: user.phone }] : [])] },
      select: { id: true, currentStage: true, stageEnteredAt: true, lastActivityAt: true },
    }),
  ]);

  // Unified, lender-tagged list — the single source of truth for "what did this
  // customer apply for". Real-time status may not exist for every lender, but the
  // record of the application always does.
  const lenderApplications = [
    ...aurixApplications.map((a) => ({
      lenderGroup: 'knight_fintech', provider: 'aurix',
      lender: a.lenderName || a.offer?.lenderName || 'Knight Fintech partner',
      amount: a.amount, apr: a.apr ?? a.offer?.apr ?? null,
      status: a.status, appliedAt: a.appliedAt, ref: a.id,
      lenderNote: a.lenderNote ?? null, lenderNoteAt: a.lenderNoteAt ?? null,
    })),
    ...partnerReferrals.map((p) => ({
      lenderGroup: 'yubi', provider: 'ympl',
      lender: p.appliedLender || 'Yubi Markets partner',
      amount: null, apr: null,
      // The customer HAS applied (appliedAt is set), so surface the journey
      // status if we have one, else "applied" — never the referral's internal
      // registration status (e.g. "failed"/"pending_data"), which would wrongly
      // read as if no application was made.
      status: p.lastStatus || (p.appliedAt ? 'applied' : p.status), appliedAt: p.appliedAt, ref: p.id,
    })),
    ...revasureLeads.map((r) => ({
      lenderGroup: 'revasure', provider: 'revasure',
      lender: 'Revasure', amount: null, apr: null,
      status: r.status, appliedAt: r.createdAt, ref: r.leadId || r.sourceLeadId,
    })),
  ].sort((a, b) => new Date(b.appliedAt || 0).getTime() - new Date(a.appliedAt || 0).getTime());

  // Every voice call to this person (by phone: the dialler keys on the number, and a Customer link can be missing), newest first,
  // with what the agent was told and what it reported back — the same rows the customer profile shows.
  const calls = user.phone
    ? await prisma.callAttempt.findMany({ where: { phone: user.phone, channel: { in: ['phone_outbound', 'phone_inbound'] } }, orderBy: { queuedAt: 'desc' }, take: 50 })
    : [];

  return ok(res, { ...user, customer, aurixApplications, partnerReferrals, revasureLeads, lenderApplications, calls }, 'User profile');
}));

// ─────────────────────────── notifications ───────────────────────────

// GET /api/admin/notifications?unread=1&page=&pageSize=
adminRouter.get('/notifications', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>);
  const where: Record<string, unknown> = {};
  if (req.query.unread === '1' || req.query.unread === 'true') where.read = false;
  const [rows, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { read: false } }),
  ]);
  return ok(res, { rows, unread }, 'Notifications', paginate(page, pageSize, total));
}));

// PATCH /api/admin/notifications/:id/read
adminRouter.patch('/notifications/:id/read', ah(async (req, res) => {
  const n = await prisma.notification.update({ where: { id: req.params.id }, data: { read: true } });
  return ok(res, n, 'Marked read');
}));

// POST /api/admin/notifications/read-all
adminRouter.post('/notifications/read-all', ah(async (_req, res) => {
  await prisma.notification.updateMany({ where: { read: false }, data: { read: true } });
  return ok(res, null, 'All marked read');
}));

// ─────────────────────────── app configuration ───────────────────────────

// GET /api/admin/config — current nudge timers (any admin can view).
adminRouter.get('/config', ah(async (_req, res) => {
  return ok(res, await getNudgeConfig(true), 'App config');
}));

// PUT /api/admin/config — update nudge timers (administer role only). The mobile
// app picks up the change on its next config fetch (launch / foreground).
adminRouter.put('/config', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const b = req.body ?? {};
  const updated = await setNudgeConfig({
    nudgeEnabled: b.nudgeEnabled,
    nudgeIdleMs: b.nudgeIdleMs,
    nudgeDropoffMs: b.nudgeDropoffMs,
    nudgeEligibleMs: b.nudgeEligibleMs,
    nudgeStartMs: b.nudgeStartMs,
    nudgeRotateMs: b.nudgeRotateMs,
    nudgeSnoozeMs: b.nudgeSnoozeMs,
  });
  log.info('nudge config updated', { by: (req as any).admin?.email, ...updated });
  return ok(res, updated, 'Config saved');
}));
