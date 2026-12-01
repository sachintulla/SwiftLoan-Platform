/**
 * Admin "App Downloads": installs with the context that travelled with the link.
 *
 * GET /api/admin/installs is read-only, so any signed-in admin may call it. It
 * leaves GET /api/admin/downloads (admin.routes.ts) untouched.
 *
 * AppDownload has no foreign keys, so the context filters (name, stage, sender,
 * channel) cannot be SQL filters. The handler loads the installs in the date
 * range (newest first, capped), enriches them with one batched query per table,
 * filters in memory and then paginates. The rules live in lib/installContextRead.ts.
 *
 * The LIST is capped; the tiles, funnel and charts are not. They count every install in
 * the period: the few that carry a link or an account are loaded in full, the rest are
 * counted in the database.
 *
 * Nothing sensitive is read: the selects below name their columns, so no PAN,
 * Aadhaar or OTP value can reach the response.
 */
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { ah } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin } from '../middleware/adminAuth.js';
import { STAGE_LABELS } from '../lib/journey.js';
import { loadInstallOverview, loadInstallList, resolveInstallWindow } from '../lib/installAnalyticsDb.js';
import {
  classifyConfidence, summariseInstalls, normaliseRef, parseInstallLinkPayload, pickContext,
  refLookupVariants, applyInstallFilters, SENT_BY_TYPES, CHANNEL_FILTER_VALUES,
  type ContextSources, type InstallRow, type InstallSummary,
} from '../lib/installContextRead.js';

/** Bare 10-digit Indian mobile, the shared join key across User / Customer / CallAttempt / MessageDelivery. */
function norm10(p: string | null | undefined): string | null {
  const d = (p ?? '').replace(/\D/g, '');
  if (!d) return null;
  const ten = d.length > 10 && d.startsWith('91') ? d.slice(2) : d;
  return ten.length === 10 ? ten : null;
}

export const adminInstallsRouter = Router();
adminInstallsRouter.use(requireAdmin);
adminInstallsRouter.use(requireActiveAdmin);

/**
 * Most installs LISTED per request (newest first). A period with more says so (`truncated`). The tiles, the funnel and the
 * charts are not worked out from this capped list: they count the whole period (summariseInstalls).
 */
const MAX_ROWS = 2000;
/** Most installs with a link reference or an account read for the whole-period numbers (there were 21 in all on 2026-11-30). */
const MAX_LINKED = 20000;

function parseDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : null;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export interface InstallsResult extends InstallSummary { rows: InstallRow[]; truncated: boolean }

/**
 * Everything the App Downloads page shows for one request, before paging. Read-only. `maxRows` caps the LIST only
 * (a parameter so a check can prove the numbers do not depend on it).
 */
export async function loadInstalls(q: Record<string, unknown>, maxRows: number = MAX_ROWS): Promise<InstallsResult> {
  const installedAt: { gte?: Date; lte?: Date; lt?: Date } = {};
  if (typeof q.period === 'string') {
    // The App Downloads page: the same India-day window as its numbers and graph (lib/installAnalytics.ts).
    const w = await resolveInstallWindow(q);
    installedAt.gte = w.start;
    installedAt.lt = w.end;
  } else {
    const from = parseDate(q.from);
    const to = parseDate(q.to);
    if (from) installedAt.gte = from;
    if (to) installedAt.lte = to;
  }
  const where = Object.keys(installedAt).length ? { installedAt } : {};
  // linked=1: only installs that can be tied to a person (they carry one of our links, or an account). The page's
  // "From our links" list; every other install is anonymous and has nothing to show in these columns.
  const linkedOnly = q.linked === '1' || q.linked === 'true';
  const LINKED_ONLY = { OR: [{ referrer: { not: null } }, { matchedUserId: { not: null } }] };
  const select = { id: true, platform: true, source: true, campaignId: true, referrer: true, matchedUserId: true, matchMethod: true, installedAt: true } as const;

  // Three reads of the same period: the newest installs for the list; every install that can be tied to a link or an
  // account (few), which is all the per-person numbers can ever come from; and plain counts of the rest.
  const [listed, linked, plainGroups] = await Promise.all([
    prisma.appDownload.findMany({ where: linkedOnly ? { ...where, ...LINKED_ONLY } : where, orderBy: { installedAt: 'desc' }, take: maxRows, select }),
    prisma.appDownload.findMany({ where: { ...where, ...LINKED_ONLY }, orderBy: { installedAt: 'desc' }, take: MAX_LINKED, select }),
    linkedOnly
      ? Promise.resolve([])
      : prisma.appDownload.groupBy({
          by: ['platform', 'source', 'campaignId'],
          where: { ...where, referrer: null, matchedUserId: null },
          _count: { _all: true },
        }),
  ]);
  const plain = plainGroups.map((g) => ({ platform: g.platform, source: g.source, campaignId: g.campaignId, count: g._count._all }));
  const truncated = linked.length + plain.reduce((n, g) => n + g.count, 0) > listed.length;
  // Enrich each install once, whichever read it came from.
  const listedIds = new Set(listed.map((d) => d.id));
  const downloads = [...listed, ...linked.filter((d) => !listedIds.has(d.id))];

  // ── batch keys ──
  const userIds = [...new Set(downloads.map((d) => d.matchedUserId).filter((v): v is string => !!v))];
  const refSet = new Set<string>(); // every spelling to look up
  for (const d of downloads) for (const v of refLookupVariants(d.referrer)) refSet.add(v);
  const refs = [...refSet];
  const linkKeys = refs.map((r) => `install_link:${r}`);

  // Wave 1 — everything keyed by the link's ref token. One query per table, never one per row.
  const [links, reminders, nudges, leads] = await Promise.all([
    linkKeys.length
      ? prisma.outboundRequest.findMany({
          where: { kind: 'install_link', status: 'sent', idempotencyKey: { in: linkKeys } },
          select: { idempotencyKey: true, payload: true, sentAt: true, createdAt: true },
        })
      : Promise.resolve([]),
    refs.length
      ? prisma.journeyReminder.findMany({ where: { token: { in: refs } }, select: { token: true, firstName: true, phone: true, history: true, createdAt: true } })
      : Promise.resolve([]),
    refs.length
      ? prisma.lenderNudge.findMany({ where: { token: { in: refs } }, select: { token: true, firstName: true, phone: true, lenderName: true, history: true, createdAt: true } })
      : Promise.resolve([]),
    refs.length
      ? prisma.lead.findMany({ where: { token: { in: refs } }, select: { token: true, name: true, phone: true, productInterest: true, amount: true, source: true, createdAt: true } })
      : Promise.resolve([]),
  ]);

  // The phone that travelled with each link (reminder/nudge/lead), indexed by ref token.
  // This is what makes Customer / Loan / Stage live even for installs that were never
  // tied to a user id: most installs carry no play-referrer, so matchedUserId stays null,
  // but the link always carried a phone we can resolve to the person's current record.
  const phoneByToken = new Map<string, string>();
  const addPhone = (token: string | null, phone: string | null) => {
    const k = normaliseRef(token); const p = norm10(phone);
    if (k && p && !phoneByToken.has(k)) phoneByToken.set(k, p);
  };
  for (const r of reminders) addPhone(r.token, r.phone);
  for (const n of nudges) addPhone(n.token, n.phone);
  for (const l of leads) addPhone(l.token, l.phone);

  // Wave 2 — resolve the people. Phones from links become users; matched users stay matched.
  const refPhones = [...new Set(phoneByToken.values())];
  const phoneUsers = refPhones.length
    ? await prisma.user.findMany({ where: { phone: { in: refPhones } }, select: { id: true, fullName: true, firstName: true, phone: true } })
    : [];
  const userByPhone = new Map(phoneUsers.map((u) => [norm10(u.phone)!, u]));

  // Effective user per download: the matched user, else the user the link's phone resolves to.
  const effUserId = new Map<string, string>(); // downloadId -> userId
  for (const d of downloads) {
    const key = normaliseRef(d.referrer);
    const viaPhone = key ? userByPhone.get(phoneByToken.get(key) ?? '') : undefined;
    const uid = d.matchedUserId ?? viaPhone?.id ?? null;
    if (uid) effUserId.set(d.id, uid);
  }
  const resolvedUserIds = [...new Set(effUserId.values())];
  // Every phone we might have reached this person on (matched user's own phone + link phones).
  const allPhones = [...new Set([...refPhones])];

  // Wave 3 — live state for the resolved people + the last time we reached them on any channel.
  const [customers, loans, messages, calls] = await Promise.all([
    resolvedUserIds.length
      ? prisma.customer.findMany({ where: { userId: { in: resolvedUserIds } }, select: { id: true, userId: true, name: true, phone: true, currentStage: true } })
      : Promise.resolve([]),
    resolvedUserIds.length
      ? prisma.loanApplication.findMany({
          where: { userId: { in: resolvedUserIds } },
          orderBy: { createdAt: 'desc' },
          distinct: ['userId'],
          select: { userId: true, amount: true, loanType: true, status: true, _count: { select: { offers: true } } },
        })
      : Promise.resolve([]),
    allPhones.length
      ? prisma.messageDelivery.findMany({
          where: { phone: { in: allPhones } },
          orderBy: { createdAt: 'desc' },
          select: { phone: true, channel: true, createdAt: true },
        })
      : Promise.resolve([]),
    allPhones.length
      ? prisma.callAttempt.findMany({
          where: { phone: { in: allPhones } },
          orderBy: { startedAt: 'desc' },
          select: { phone: true, channel: true, startedAt: true, createdAt: true },
        })
      : Promise.resolve([]),
  ]);
  // Matched users may have a phone the link never carried — fold those in for the name lookups.
  const userIdsForNames = [...new Set([...userIds, ...resolvedUserIds])];

  // Latest contact per bare phone, across SMS/WhatsApp (MessageDelivery) and calls (CallAttempt).
  const lastContactByPhone = new Map<string, { at: string; channel: string }>();
  const noteContact = (phone: string | null, when: Date | null | undefined, channel: string) => {
    const p = norm10(phone); if (!p || !when) return;
    const prev = lastContactByPhone.get(p);
    if (!prev || when.getTime() > new Date(prev.at).getTime()) lastContactByPhone.set(p, { at: when.toISOString(), channel });
  };
  for (const m of messages) noteContact(m.phone, m.createdAt, m.channel === 'whatsapp' ? 'WhatsApp' : 'SMS');
  for (const c of calls) noteContact(c.phone, c.startedAt ?? c.createdAt, 'Call');

  // Second wave: names for the matched users, and the admins who pushed links.
  const adminIds = new Set<string>();
  const parsedLinks = new Map<string, { info: ReturnType<typeof parseInstallLinkPayload>; recordedAt: string | null }>();
  for (const l of links) {
    const key = normaliseRef(l.idempotencyKey.slice('install_link:'.length));
    if (!key) continue;
    const info = parseInstallLinkPayload(l.payload);
    if (info.sentById) adminIds.add(info.sentById);
    parsedLinks.set(key, { info, recordedAt: iso(l.sentAt ?? l.createdAt) });
  }
  const nameUserIds = [...new Set(userIdsForNames)];
  const [users, admins] = await Promise.all([
    nameUserIds.length
      ? prisma.user.findMany({ where: { id: { in: nameUserIds } }, select: { id: true, fullName: true, firstName: true, phone: true } })
      : Promise.resolve([]),
    adminIds.size
      ? prisma.adminUser.findMany({ where: { id: { in: [...adminIds] } }, select: { id: true, name: true, email: true } })
      : Promise.resolve([]),
  ]);

  // ── index everything by normalised ref / user ──
  const byToken = <T extends { token: string | null }>(arr: T[]) => {
    const m = new Map<string, T>();
    for (const x of arr) { const k = normaliseRef(x.token); if (k && !m.has(k)) m.set(k, x); }
    return m;
  };
  const reminderBy = byToken(reminders);
  const nudgeBy = byToken(nudges);
  const leadBy = byToken(leads);
  const userById = new Map(users.map((u) => [u.id, u]));
  const adminById = new Map(admins.map((a) => [a.id, a]));
  const custByUser = new Map(customers.map((c) => [c.userId!, c]));
  const loanByUser = new Map(loans.map((l) => [l.userId, l]));

  const enriched: InstallRow[] = downloads.map((d) => {
    const key = normaliseRef(d.referrer);
    // The person, resolved live: the matched user, else whoever the link's phone belongs to.
    const uid = effUserId.get(d.id);
    const user = uid ? userById.get(uid) : undefined;
    const cust = uid ? custByUser.get(uid) : undefined;
    const loan = uid ? loanByUser.get(uid) : undefined;
    const phoneKey = (key ? phoneByToken.get(key) : null) ?? norm10(cust?.phone) ?? norm10(user?.phone);
    const lastContact = phoneKey ? lastContactByPhone.get(phoneKey) ?? null : null;

    const link = key ? parsedLinks.get(key) : undefined;
    const reminder = key ? reminderBy.get(key) : undefined;
    const nudge = key ? nudgeBy.get(key) : undefined;
    const lead = key ? leadBy.get(key) : undefined;
    const admin = link?.info.sentById ? adminById.get(link.info.sentById) : undefined;

    const sources: ContextSources = {
      ref: d.referrer,
      source: d.source,
      campaignId: d.campaignId,
      installLink: link ? { ...link.info, adminLabel: admin?.name ?? admin?.email ?? null, recordedAt: link.recordedAt } : null,
      reminder: reminder ? { firstName: reminder.firstName, phone: reminder.phone, history: reminder.history, createdAt: iso(reminder.createdAt) } : null,
      lenderNudge: nudge ? { firstName: nudge.firstName, phone: nudge.phone, lenderName: nudge.lenderName, history: nudge.history, createdAt: iso(nudge.createdAt) } : null,
      lead: lead ? { name: lead.name, phone: lead.phone, productInterest: lead.productInterest, amountRupees: lead.amount, source: lead.source, createdAt: iso(lead.createdAt) } : null,
      loan: loan ? { amountRupees: loan.amount, loanType: loan.loanType } : null,
    };

    return {
      id: d.id,
      installedAt: d.installedAt.toISOString(),
      platform: d.platform,
      source: d.source,
      campaignId: d.campaignId ?? null,
      matchMethod: d.matchMethod ?? null,
      confidence: classifyConfidence(d.matchMethod),
      customer: cust
        ? {
            id: cust.id,
            userId: cust.userId,
            name: cust.name ?? user?.fullName ?? user?.firstName ?? null,
            phone: cust.phone ?? user?.phone ?? null,
            stage: cust.currentStage,
            stageLabel: STAGE_LABELS[cust.currentStage] ?? cust.currentStage,
          }
        : null,
      context: pickContext(sources),
      signedIn: !!uid,
      application: loan ? { status: loan.status, offerCount: loan._count.offers } : null,
      lastContact,
    };
  });

  const byId = new Map(enriched.map((r) => [r.id, r]));
  const rowsOf = (list: { id: string }[]) => list.map((d) => byId.get(d.id)).filter((r): r is InstallRow => !!r);

  // Stats, the funnel and the source charts describe the whole date window; the filters narrow only the table.
  const summary = summariseInstalls(rowsOf(linked), plain);

  const rows = applyInstallFilters(rowsOf(listed), {
    search: typeof q.search === 'string' ? q.search.slice(0, 80) : null,
    stage: typeof q.stage === 'string' && q.stage in STAGE_LABELS ? q.stage : null,
    sentBy: oneOf(q.sentBy, SENT_BY_TYPES),
    channel: oneOf(q.channel, CHANNEL_FILTER_VALUES),
    platform: oneOf(q.platform, ['android', 'ios'] as const),
    followUp: q.followUp === '1' || q.followUp === 'true',
  });

  return { rows, ...summary, truncated };
}

// GET /api/admin/installs/overview?period=today|yesterday|7d|30d|all|custom&from=YYYY-MM-DD&to=YYYY-MM-DD&platform=&source=
// The numbers, the source list and the per-day graph of the App Downloads page. Counted in the database for the whole
// period (India days), so nothing is cut short.
adminInstallsRouter.get('/overview', ah(async (req, res) => {
  return ok(res, await loadInstallOverview(req.query as Record<string, unknown>), 'Install overview');
}));

// GET /api/admin/installs/list?period=&from=&to=&platform=&source=&page=&pageSize=
// Every install in the period, newest first, paged in the database.
adminInstallsRouter.get('/list', ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const { page, pageSize, skip, take } = pageParams(q);
  const r = await loadInstallList(q, { skip, take });
  return ok(res, { rows: r.rows }, 'Installs', paginate(page, pageSize, r.total));
}));

// GET /api/admin/installs?from=&to=&page=&pageSize=&search=&stage=&sentBy=&channel=&platform=&followUp=1
// With period= (and from/to as India days) it covers the same window as the two endpoints above; linked=1 lists only
// the installs that can be tied to a person.
adminInstallsRouter.get('/', ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const { page, pageSize, skip, take } = pageParams(q);
  const r = await loadInstalls(q);
  return ok(
    res,
    { rows: r.rows.slice(skip, skip + take), stats: r.stats, funnel: r.funnel, bySource: r.bySource, byPlatform: r.byPlatform, truncated: r.truncated },
    'Installs',
    paginate(page, pageSize, r.rows.length),
  );
}));
