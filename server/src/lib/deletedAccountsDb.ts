/**
 * Deleted-account backup: the database side. Pure rules live in deletedAccounts.ts.
 *
 * `prepareDeletionBackup` READS everything tied to the person and returns `{ create }`, the `DeletedAccount` insert to run as the
 * FIRST operation of the delete transaction (users.routes.ts DELETE /me, customerErasure.ts eraseCustomer). If the copy
 * cannot be built or saved, the transaction fails and nothing is deleted: no copy, no delete.
 * It reads the same records `crmErasureOps` deletes (same filters), plus everything the User cascade removes.
 */
import { prisma } from './prisma.js';
import { phoneKey } from './messageStatus.js';
import { encryptJson, decryptJson, decryptPan } from './pii.js';
import { loadCustomerStatuses } from './customerStatusDb.js';
import { loadSnapshot } from './appDropoff.js';
import { deriveDropoff } from './dropoffSteps.js';
import { scoped } from './log.js';
import {
  SNAPSHOT_VERSION, stripSecrets, countsOf, displayNameOf, tenDigits, maskSnapshot, readSearch, leftOffOf, noOffersReasonText,
  type DeletionSource,
} from './deletedAccounts.js';

const log = scoped('deleted-account');

/** The newest rows kept from the high-volume tracking tables (everything else is kept in full). */
const ACTIVITY_LIMIT = 2000;
const SESSION_LIMIT = 500;

export interface DeletionContext {
  source: DeletionSource;
  /** The admin's email when an admin deleted it. */
  deletedBy?: string | null;
  reasonCode?: string | null;
  reasonDetails?: string | null;
}

export async function prepareDeletionBackup(
  p: { userId?: string | null; customerIds: string[]; phone?: string | null },
  ctx: DeletionContext,
) {
  const userId = p.userId ?? null;
  const ids = p.customerIds;
  const phone = p.phone ?? '__none__';
  const pKey = phoneKey(p.phone) ?? '__none__';
  const byCustomerOrPhone = { OR: [{ customerId: { in: ids } }, { phone }] };

  const user = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        omit: { panEnc: false, creditScore: false },
        include: {
          applications: {
            omit: { panEnc: true, panNumber: true },
            include: { offers: true, lenderApplications: { omit: { lenderNote: false, lenderNoteAt: false } } },
            orderBy: { createdAt: 'asc' },
          },
          loans: { include: { repayments: true } },
          kyc: true,
          consents: true,
          tickets: { include: { messages: { orderBy: { createdAt: 'asc' } } } },
          journeyReminders: true,
          lenderNudges: true,
          appDropoffs: true,
          partnerReferrals: true,
          revasureLeads: true,
          onboardingSteps: true,
          trackingSessions: { orderBy: { startedAt: 'desc' }, take: SESSION_LIMIT },
          activityEvents: { orderBy: { ts: 'desc' }, take: ACTIVITY_LIMIT },
          // Credit card offer + card referral programme (the rows are removed with the account).
          cardLead: true,
          cardReferralCode: true,
          cardReferralsMade: true,
          cardReferralFrom: true,
          cardPayouts: true,
          cardReferralBlock: true,
        },
      })
    : null;

  let pan: string | null = null;
  if (user?.panEnc) { try { pan = decryptPan(user.panEnc); } catch { pan = null; } }

  let prefill: unknown = null;
  if (userId) {
    const row = await prisma.mobilePrefill.findUnique({ where: { userId }, omit: { dataEnc: false } }).catch(() => null);
    if (row) {
      let data: unknown = null;
      if (row.dataEnc) { try { data = decryptJson(row.dataEnc); } catch { data = null; } }
      prefill = { ...row, data };
    }
  }

  const [customers, calls, conversations, outboundRequests, messages, leads, crmReminders] = await Promise.all([
    prisma.customer.findMany({ where: { id: { in: ids } }, include: { events: { orderBy: { occurredAt: 'asc' } } } }),
    prisma.callAttempt.findMany({ where: byCustomerOrPhone, orderBy: { createdAt: 'asc' } }),
    prisma.conversationSummary.findMany({ where: byCustomerOrPhone }),
    prisma.outboundRequest.findMany({ where: { customerId: { in: ids } } }),
    prisma.messageDelivery.findMany({ where: { OR: [{ customerId: { in: ids } }, { phone: pKey }] }, orderBy: { createdAt: 'asc' } }),
    prisma.lead.findMany({ where: { phone } }),
    prisma.journeyReminder.findMany({ where: byCustomerOrPhone }),
  ]);

  const {
    applications = [], loans = [], kyc = [], consents = [], tickets = [], journeyReminders = [], lenderNudges = [],
    appDropoffs = [], partnerReferrals = [], revasureLeads = [], onboardingSteps = [], trackingSessions = [],
    activityEvents = [], cardLead = null, cardReferralCode = null, cardReferralsMade = [], cardReferralFrom = null, cardPayouts = [],
    cardReferralBlock = null, ...profile
  } = (user ?? {}) as Record<string, unknown[]> & Record<string, unknown>;

  // Reminders reachable through the account AND through the CRM row: keep each once.
  const reminderById = new Map<string, unknown>();
  for (const r of [...(journeyReminders as { id: string }[]), ...crmReminders]) reminderById.set(r.id, r);

  const journeyEvents = customers.flatMap((c) => c.events);
  const snapshot = stripSecrets({
    snapshotVersion: SNAPSHOT_VERSION,
    profile: user ? { ...profile, pan } : null,
    prefill,
    applications, loans, kyc, consents, tickets, partnerReferrals, revasureLeads,
    customers: customers.map(({ events: _e, ...c }) => c),
    journeyEvents,
    calls, conversations, messages, outboundRequests, leads,
    journeyReminders: [...reminderById.values()],
    appDropoffs, lenderNudges, onboardingSteps, trackingSessions, activityEvents,
    cardApplications: cardLead ? [cardLead] : [],
    cardReferrals: [
      ...(cardReferralCode ? [{ kind: 'own_code', ...(cardReferralCode as object) }] : []),
      ...(cardReferralFrom ? [{ kind: 'joined_with_a_friends_code', ...(cardReferralFrom as object) }] : []),
      ...(cardReferralBlock ? [{ kind: 'switched_off_by_admin', ...(cardReferralBlock as object) }] : []),
      ...(cardReferralsMade as object[]).map((r) => ({ kind: 'friend_referred', ...r })),
    ],
    cardPayouts,
    limits: { activityEvents: ACTIVITY_LIMIT, trackingSessions: SESSION_LIMIT },
  }) as Record<string, unknown>;

  // Where they stood when they deleted: their real status (same rules as Admin -> Customers) and the step they left off at
  // (same rules as the drop-off messages). Read BEFORE the delete. A failure here never blocks the delete: it is left blank.
  const journey = await journeyAtDeletion({ userId, customers: customers as { id: string; currentStage: string }[], phone: p.phone ?? null });
  const latestApp = (applications as { ref?: string; amount?: number; status?: string; updatedAt?: Date }[])
    .slice().sort((a, b) => +new Date(b.updatedAt ?? 0) - +new Date(a.updatedAt ?? 0))[0];

  const bare = tenDigits(p.phone ?? (user as { phone?: string } | null)?.phone);
  const firstCustomer = customers[0] as { name?: string | null } | undefined;
  const u = user as { fullName?: string | null; firstName?: string | null; lastName?: string | null; createdAt?: Date } | null;
  const dataEnc = encryptJson(snapshot);
  const loanRows = loans as { status?: string }[];

  // Returned WRAPPED: a Prisma query starts running as soon as anything awaits it, and an async function's return
  // value is awaited. The caller puts `.create` inside its $transaction array, so it only runs with the deletes.
  const create = prisma.deletedAccount.create({
    data: {
      source: ctx.source,
      deletedBy: ctx.deletedBy ?? null,
      reasonCode: ctx.reasonCode ?? null,
      reasonDetails: ctx.reasonDetails ?? null,
      formerUserId: userId,
      displayName: displayNameOf(u?.fullName, [u?.firstName, u?.lastName].filter(Boolean).join(' '), firstCustomer?.name, leads[0]?.name),
      phone: bare ?? p.phone ?? null,
      phoneLast4: bare ? bare.slice(-4) : null,
      ...journey,
      lastAppRef: latestApp?.ref ?? null,
      lastAppAmount: typeof latestApp?.amount === 'number' ? latestApp.amount : null,
      lastAppStatus: latestApp?.status ?? null,
      accountCreatedAt: u?.createdAt ?? null,
      hadApplication: (applications as unknown[]).length > 0,
      hadLoan: loanRows.length > 0,
      hadActiveLoan: loanRows.some((l) => l.status !== 'closed'),
      counts: countsOf(snapshot),
      snapshotVersion: SNAPSHOT_VERSION,
      sizeBytes: Buffer.byteLength(dataEnc),
      dataEnc,
    },
    select: { id: true },
  });
  return { create };
}

async function journeyAtDeletion(p: { userId: string | null; customers: { id: string; currentStage: string }[]; phone: string | null }) {
  const out = {
    statusKey: null as string | null, statusLabel: null as string | null, statusDetail: null as string | null,
    leftOffKey: null as string | null, leftOffLabel: null as string | null, leftOffAt: null as Date | null, leftOffReason: null as string | null,
  };
  try {
    const c = p.customers[0];
    const subject = { id: c?.id ?? 'deleted-account', userId: p.userId, phone: p.phone, currentStage: c?.currentStage ?? 'otp_requested' };
    const st = (await loadCustomerStatuses([subject])).get(subject.id);
    if (st) { out.statusKey = st.key; out.statusLabel = st.label; out.statusDetail = st.detail; }
  } catch (e) { log.warn('status at deletion not read', { error: (e as Error).message }); }
  try {
    const snap = p.userId ? await loadSnapshot(p.userId) : null;
    const d = snap ? deriveDropoff(snap.snapshot) : null;
    const left = leftOffOf(d?.status ?? null, !!p.userId);
    out.leftOffKey = left.key;
    out.leftOffLabel = left.label;
    out.leftOffAt = d?.since ?? null;
    out.leftOffReason = noOffersReasonText(d?.reason);
  } catch (e) { log.warn('left-off step at deletion not read', { error: (e as Error).message }); }
  return out;
}

/* ───────────────────────────── admin reads ───────────────────────────── */

const LIST_SELECT = {
  id: true, deletedAt: true, source: true, deletedBy: true, reasonCode: true, reasonDetails: true, displayName: true,
  phone: true, statusKey: true, statusLabel: true, statusDetail: true, leftOffKey: true, leftOffLabel: true, leftOffAt: true,
  leftOffReason: true, lastAppRef: true, lastAppAmount: true, lastAppStatus: true, accountCreatedAt: true, hadApplication: true, hadLoan: true, hadActiveLoan: true, counts: true,
  sizeBytes: true,
} as const;

export async function listDeletedAccounts(q: { search?: unknown; from?: Date | null; to?: Date | null; source?: string | null; skip: number; take: number }) {
  const s = readSearch(q.search);
  const where: Record<string, unknown> = {};
  if (s?.kind === 'phone') where.phone = s.phone;
  else if (s?.kind === 'last4') where.phoneLast4 = s.last4;
  else if (s?.kind === 'name') where.displayName = { contains: s.text, mode: 'insensitive' };
  if (q.source) where.source = q.source;
  if (q.from || q.to) where.deletedAt = { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) };

  const [rows, total, bySource, unpaidLoan, last30] = await Promise.all([
    prisma.deletedAccount.findMany({ where, select: LIST_SELECT, orderBy: { deletedAt: 'desc' }, skip: q.skip, take: q.take }),
    prisma.deletedAccount.count({ where }),
    prisma.deletedAccount.groupBy({ by: ['source'], _count: { _all: true } }),
    prisma.deletedAccount.count({ where: { hadActiveLoan: true } }),
    prisma.deletedAccount.count({ where: { deletedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
  ]);
  const totals = { all: 0, app: 0, website: 0, admin: 0, unpaidLoan, last30 } as Record<string, number>;
  for (const g of bySource) { totals[g.source] = g._count._all; totals.all += g._count._all; }
  return { rows, total, totals };
}

/** One deleted account with its copy, PAN masked (the only thing hidden). Null when the id is unknown. */
export async function readDeletedAccount(id: string) {
  const row = await prisma.deletedAccount.findUnique({ where: { id }, omit: { dataEnc: false } });
  if (!row) return null;
  const { dataEnc, ...meta } = row;
  let snapshot: unknown = null;
  let readError: string | null = null;
  try { snapshot = decryptJson(dataEnc); } catch { readError = 'The saved copy could not be opened with this server\'s encryption key.'; }
  return { ...meta, readError, snapshot: snapshot ? maskSnapshot(snapshot) : null };
}
