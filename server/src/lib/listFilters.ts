/**
 * Filters for the admin list pages (Applications, Revasure, Yubi, Customers).
 *
 * One where-builder per list, used by the list endpoint and the CSV export. Because both
 * call the same function with the same query, "the file follows the filters on screen" is true
 * by construction rather than by keeping two copies in step.
 *
 * Everything except `findUserIdsBySearch` is pure (no database), so it is unit
 * tested directly.
 */
import { Prisma } from '@prisma/client';
import type { ApplicationStatus, JourneyStage } from '@prisma/client';
import { prisma } from './prisma.js';
import { STAGE_ORDER, TERMINAL_STAGES } from './journey.js';

type Query = Record<string, unknown>;

/** Export cap. A full table dump would time out and hold too much in memory. */
export const EXPORT_LIMIT = 10_000;

/** Every ApplicationStatus the Applications list lets an operator filter by (same list as the dashboard funnel). */
export const APP_STATUSES = [
  'draft', 'pan_pending', 'prequalifying', 'offers_ready', 'handoff',
  'under_review', 'approved', 'rejected', 'disbursed', 'closed',
] as const;

export const LENDER_RESULTS = ['any', 'approved', 'disbursed', 'rejected', 'in_progress'] as const;
export type LenderResult = (typeof LENDER_RESULTS)[number];

/** Stages a customer can be filtered by: the funnel plus the two exits. */
export const CUSTOMER_STAGES: string[] = [...STAGE_ORDER, 'rejected', 'lost'];

/* ─────────────────────────── small parsers ─────────────────────────── */

/** A query value as a trimmed string, or undefined. Repeated params (arrays) take the first value. */
export function qStr(v: unknown, max = 200): string | undefined {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().slice(0, max);
  return s || undefined;
}

/** Free-text search term, or undefined when blank. */
export function searchTerm(q: Query): string | undefined {
  return qStr(q.search, 100);
}

/**
 * The Customers search (list AND CSV export; SL-113, 2026-12-10). Matches, ignoring case:
 * the CRM row's name / email / phone, AND the linked account's full / first / last name and email (the account often holds
 * the real name when the CRM row has none). Several words must each match a name somewhere ("asha kumari" finds first
 * "Asha" + last "Kumari"). A typed number in any form ("+91 98765 43210") is matched on its digits.
 */
export function customerSearchWhere(raw: string): Prisma.CustomerWhereInput {
  const s = raw.trim().slice(0, 100);
  const ci = (v: string) => ({ contains: v, mode: 'insensitive' as const });
  const nameMatch = (v: string): Prisma.CustomerWhereInput[] => [
    { name: ci(v) },
    { user: { is: { OR: [{ fullName: ci(v) }, { firstName: ci(v) }, { lastName: ci(v) }] } } },
  ];
  const or: Prisma.CustomerWhereInput[] = [
    ...nameMatch(s),
    { email: ci(s) },
    { user: { is: { email: ci(s) } } },
    { phone: { contains: s } },
  ];
  const digits = s.replace(/[\s+()-]/g, '');
  if (/^\d{4,}$/.test(digits)) {
    const bare = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
    if (bare !== s) or.push({ phone: { contains: bare } });
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > 1) or.push({ AND: words.map((w) => ({ OR: nameMatch(w) })) });
  return { OR: or };
}

/** ?from=&to= (ISO instants) as a Prisma date filter. An unparseable date is ignored, never an error. */
export function dateRange(q: Query): { gte?: Date; lte?: Date } | undefined {
  const r: { gte?: Date; lte?: Date } = {};
  const f = qStr(q.from);
  const t = qStr(q.to);
  const from = f ? new Date(f) : null;
  const to = t ? new Date(t) : null;
  if (from && !Number.isNaN(from.getTime())) r.gte = from;
  if (to && !Number.isNaN(to.getTime())) r.lte = to;
  return Object.keys(r).length ? r : undefined;
}

/* ─────────────────────────── Applications ─────────────────────────── */

/** Offers that count as a lender application. */
const APPLIED = { applied: true } as const;
const REJECTED_STATES = ['rejected', 'failed'] as ApplicationStatus[];
const SETTLED_STATES = ['approved', 'disbursed', 'rejected', 'failed'] as ApplicationStatus[];

/**
 * Per-lender result, expressed over the applications' applied offers.
 * `rejected` includes `failed`, and `in_progress` is everything that has not
 * reached approved, disbursed or rejected, the same split the pipeline's
 * "3 lenders - 1 Rejected" summary uses.
 */
export function lenderResultWhere(result: string | undefined): Prisma.LoanApplicationWhereInput | undefined {
  switch (result) {
    case 'any':
      return { offers: { some: APPLIED } };
    case 'approved':
      return { offers: { some: { ...APPLIED, lenderStatus: 'approved' } } };
    case 'disbursed':
      return { offers: { some: { ...APPLIED, lenderStatus: 'disbursed' } } };
    case 'rejected':
      return { offers: { some: { ...APPLIED, lenderStatus: { in: REJECTED_STATES } } } };
    case 'in_progress':
      return {
        offers: {
          some: {
            ...APPLIED,
            // NOT IN skips NULL rows in SQL, and an applied offer with no status yet is still in progress.
            OR: [{ lenderStatus: null }, { lenderStatus: { notIn: SETTLED_STATES } }],
          },
        },
      };
    default:
      return undefined;
  }
}

/**
 * GET /api/admin/loans filters: status, search (reference, name, mobile),
 * lenderResult and a created-on date range. An unknown status, lender result or
 * date is ignored rather than rejected, as the page has always behaved.
 */
/** Application statuses that mean the customer is still filling in their details. */
export const FILLING_STATUSES = ['draft', 'pan_pending', 'prequalifying'] as const satisfies readonly ApplicationStatus[];

/** An application that has an applied offer its lender rejected: "Rejected by lender", as opposed to "No offers". */
export const LENDER_REJECTED_OFFER = { offers: { some: { applied: true, lenderStatus: 'rejected' } } } as const satisfies Prisma.LoanApplicationWhereInput;

/**
 * The Aurix status chips on the Applications page. Every application is in exactly ONE of them, so the chips add up
 * to "All", and the list and the chip counts read the same where (`aurixChipWhere`), so a chip's count is its list.
 *
 * The stored `LoanApplication.status` lags the lender, so an application with an APPLIED offer (the customer tapped
 * Apply) is placed by that lender's progress, the furthest across its applied offers:
 *   disbursed (or closed) > approved > under_review > handoff (tapped Apply; any other or no lender status yet)
 *   > lender_rejected (every applied offer was rejected or failed by its lender).
 * Same order as the Customers status (customerStatus.ts LENDER_RANK). Only an application with NO applied offer uses
 * its stored status: filling (draft / PAN / checking), offers_ready, rejected (= no offers), failed, and the rare
 * lender-reported handoff / under_review / approved / disbursed / closed with no applied offer on our side.
 */
export const AURIX_CHIP_KEYS = [
  'filling', 'offers_ready', 'handoff', 'under_review', 'approved', 'disbursed', 'closed', 'rejected', 'lender_rejected', 'failed',
] as const;
export type AurixChip = (typeof AURIX_CHIP_KEYS)[number];

const LENDER_DISBURSED = ['disbursed', 'closed'] as ApplicationStatus[];
const LENDER_TURNED_DOWN = ['rejected', 'failed'] as ApplicationStatus[];
/** Lender states that are NOT "tapped Apply, lender has not moved yet". */
const LENDER_MOVED = [...LENDER_DISBURSED, 'approved', 'under_review', ...LENDER_TURNED_DOWN] as ApplicationStatus[];

const HAS_APPLIED: Prisma.LoanApplicationWhereInput = { offers: { some: { applied: true } } };
const appliedAt = (states: ApplicationStatus[]): Prisma.LoanApplicationWhereInput =>
  ({ offers: { some: { applied: true, lenderStatus: { in: states } } } });
const AT_DISBURSED = appliedAt(LENDER_DISBURSED);
const AT_APPROVED = appliedAt(['approved']);
const AT_REVIEW = appliedAt(['under_review']);
// NOT IN skips NULL rows in SQL, and an applied offer with no lender status yet is still "tapped Apply".
const AT_TAPPED: Prisma.LoanApplicationWhereInput = {
  offers: { some: { applied: true, OR: [{ lenderStatus: null }, { lenderStatus: { notIn: LENDER_MOVED } }] } },
};

/** Where for one Aurix chip (see AURIX_CHIP_KEYS). */
export function aurixChipWhere(chip: AurixChip): Prisma.LoanApplicationWhereInput {
  const stored = (s: ApplicationStatus | ApplicationStatus[]): Prisma.LoanApplicationWhereInput =>
    ({ AND: [{ status: Array.isArray(s) ? { in: s } : s }, { NOT: HAS_APPLIED }] });
  switch (chip) {
    case 'disbursed': return { OR: [AT_DISBURSED, stored('disbursed')] };
    case 'closed': return stored('closed');
    case 'approved': return { OR: [{ AND: [AT_APPROVED, { NOT: AT_DISBURSED }] }, stored('approved')] };
    case 'under_review': return { OR: [{ AND: [AT_REVIEW, { NOT: { OR: [AT_DISBURSED, AT_APPROVED] } }] }, stored('under_review')] };
    case 'handoff': return { OR: [{ AND: [AT_TAPPED, { NOT: { OR: [AT_DISBURSED, AT_APPROVED, AT_REVIEW] } }] }, stored('handoff')] };
    // Applied, and nothing applied is anywhere but rejected / failed by its lender.
    case 'lender_rejected': return { AND: [HAS_APPLIED, { NOT: { OR: [AT_DISBURSED, AT_APPROVED, AT_REVIEW, AT_TAPPED] } }] };
    case 'filling': return stored([...FILLING_STATUSES]);
    case 'offers_ready': return stored('offers_ready');
    case 'rejected': return stored('rejected'); // "No offers": the check found none and they applied nowhere.
    case 'failed': return stored('failed');
  }
}

/**
 * The same rule for one row already in memory (its applied offers), so a row's status badge always names the chip it
 * is listed under. `offers` must be the APPLIED offers (or carry `applied`). Mirrored in admin lenders.tsx aurixStatusKey.
 */
export function aurixChipOf(app: { status: string; offers?: { applied?: boolean; lenderStatus?: string | null }[] }): AurixChip {
  const applied = (app.offers ?? []).filter((o) => o.applied !== false);
  if (applied.length) {
    const has = (states: readonly string[]) => applied.some((o) => o.lenderStatus != null && states.includes(o.lenderStatus));
    if (has(LENDER_DISBURSED)) return 'disbursed';
    if (has(['approved'])) return 'approved';
    if (has(['under_review'])) return 'under_review';
    if (applied.some((o) => o.lenderStatus == null || !(LENDER_MOVED as string[]).includes(o.lenderStatus))) return 'handoff';
    return 'lender_rejected';
  }
  if ((FILLING_STATUSES as readonly string[]).includes(app.status)) return 'filling';
  return (AURIX_CHIP_KEYS as readonly string[]).includes(app.status) ? (app.status as AurixChip) : 'failed';
}

export function buildLoanWhere(q: Query): Prisma.LoanApplicationWhereInput {
  const where: Prisma.LoanApplicationWhereInput = {};
  const and: Prisma.LoanApplicationWhereInput[] = [];
  const status = qStr(q.status);
  if (status && (AURIX_CHIP_KEYS as readonly string[]).includes(status)) {
    // One chip (see AURIX_CHIP_KEYS). 'failed' is a technical dead-end, shown only when its chip is picked.
    and.push(aurixChipWhere(status as AurixChip));
  } else if (status && (APP_STATUSES as readonly string[]).includes(status)) {
    // A stored status with no chip of its own (draft, pan_pending, prequalifying): the raw stored value, as before.
    where.status = status as ApplicationStatus;
  } else if (!status && qStr(q.allStatuses) !== '1') {
    // Default view = genuine KnightFT/Aurix leads: hide technical failures (the Failed chip), so they
    // don't inflate the count or the requested-amount total. Same rule as Revasure/Yubi.
    and.push({ NOT: aurixChipWhere('failed') });
  }

  const search = searchTerm(q);
  if (search) {
    where.OR = [
      { ref: { contains: search, mode: 'insensitive' } },
      { user: { fullName: { contains: search, mode: 'insensitive' } } },
      { user: { phone: { contains: search } } },
    ];
  }

  const lender = lenderResultWhere(qStr(q.lenderResult));
  if (lender) and.push(lender);
  if (and.length) where.AND = and;

  const range = dateRange(q);
  if (range) where.createdAt = range;
  return where;
}

export interface LenderOffer { lenderStatus?: string | null }

/** Compact per-lender summary for a pipeline row, e.g. "3 lenders . 1 Active, 1 Rejected". Matches the page wording. */
export function loanLenderSummary(offers: LenderOffer[] | null | undefined): string {
  const applied = offers ?? [];
  if (applied.length === 0) return '-';
  const approved = applied.filter((o) => o.lenderStatus === 'approved').length;
  const disbursed = applied.filter((o) => o.lenderStatus === 'disbursed').length;
  const rejected = applied.filter((o) => o.lenderStatus === 'rejected' || o.lenderStatus === 'failed').length;
  const parts: string[] = [];
  if (disbursed) parts.push(`${disbursed} Active`);
  if (approved) parts.push(`${approved} Approved`);
  if (rejected) parts.push(`${rejected} Rejected`);
  const pending = applied.length - approved - disbursed - rejected;
  if (pending) parts.push(`${pending} in progress`);
  return `${applied.length} lender${applied.length === 1 ? '' : 's'}${parts.length ? ' - ' + parts.join(', ') : ''}`;
}

/* ─────────────────────────── Revasure / Yubi ─────────────────────────── */

/** Users whose name or mobile contains the search term, capped so a short fragment like "98" cannot return the whole table. */
const USER_LOOKUP_CAP = 2000;

/**
 * Revasure and Yubi rows hold only a userId (no relation), so a search by customer
 * name or mobile has to be resolved to user ids first. Returns undefined when
 * there is no search, so callers can tell "no search" from "search matched nobody".
 */
export async function findUserIdsBySearch(search: string | undefined): Promise<string[] | undefined> {
  if (!search) return undefined;
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { fullName: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
      ],
    },
    select: { id: true },
    take: USER_LOOKUP_CAP,
  });
  return users.map((u) => u.id);
}

/** Who a Revasure or Yubi row belongs to. `id` is the Customer id (for the /customers link), null when the user has no customer row yet. */
export interface PersonRef { id: string | null; name: string | null; phone: string | null }

/**
 * Name, mobile and customer id for a set of user ids, in a fixed number of
 * queries per 1,000 users. Revasure and Yubi rows hold a plain userId with no relation.
 */
export async function personsByUserId(userIds: (string | null | undefined)[]): Promise<Map<string, PersonRef>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  const out = new Map<string, PersonRef>();
  for (let i = 0; i < ids.length; i += 1000) {
    const slice = ids.slice(i, i + 1000);
    const [users, customers] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: slice } }, select: { id: true, fullName: true, firstName: true, phone: true } }),
      prisma.customer.findMany({ where: { userId: { in: slice } }, select: { id: true, userId: true, name: true, phone: true } }),
    ]);
    const customerByUser = new Map(customers.map((c) => [c.userId as string, c]));
    for (const u of users) {
      const c = customerByUser.get(u.id);
      out.set(u.id, {
        id: c?.id ?? null,
        name: u.fullName || u.firstName || c?.name || null,
        phone: u.phone || c?.phone || null,
      });
    }
  }
  return out;
}

/**
 * GET /api/admin/revasure filters: status, search, and an updated-on date range.
 * `matchedUserIds` is the result of `findUserIdsBySearch(searchTerm(q))`: the
 * source lead id or Revasure lead id may match the term directly, or the lead may
 * belong to a customer whose name or mobile does.
 */
// A RevasureLead counts as a genuine lead once Revasure has actually responded
// about it — accepted (success), already had it (duplicate), or decided it
// doesn't qualify (ineligible). failed / pending / disabled / skipped never
// reached Revasure, so they are attempts, not leads. REVASURE_SENT in
// lib/revasureLead.ts plus `low_income`: not sent (income below Revasure's minimum),
// but a real "not eligible" outcome for that customer, so it is listed too.
export const REVASURE_GENUINE = ['success', 'duplicate', 'ineligible', 'low_income'] as const;

export function buildRevasureWhere(q: Query, matchedUserIds?: string[]): Prisma.RevasureLeadWhereInput {
  const where: Prisma.RevasureLeadWhereInput = {};
  const status = qStr(q.status);
  if (status) where.status = status;
  // Default view (no specific status chosen) = genuine leads only, so failed /
  // pending attempts don't inflate the count or the worth. `allStatuses=1` is the
  // escape the stat tiles use to count every status (so Failed/Pending stay
  // clickable). Picking a specific status chip still shows exactly that status.
  else if (qStr(q.allStatuses) !== '1') where.status = { in: [...REVASURE_GENUINE] };

  const search = searchTerm(q);
  if (search) {
    const or: Prisma.RevasureLeadWhereInput[] = [
      { sourceLeadId: { contains: search, mode: 'insensitive' } },
      { leadId: { contains: search, mode: 'insensitive' } },
    ];
    if (matchedUserIds?.length) or.push({ userId: { in: matchedUserIds } });
    where.OR = or;
  }

  const range = dateRange(q);
  if (range) where.updatedAt = range;
  return where;
}

// The Yubi list is one row per PERSON and is filtered in memory: lib/yubiPeople.ts (filterYubiPeople).

/* ─────────────────────────── Customers export ─────────────────────────── */

/**
 * The customers list's filters, for the CSV export: stage (funnel plus rejected
 * and lost; anything else ignored), source, campaign, search (name, mobile,
 * email), joined-on date range, and "inactive for N minutes".
 */
export function buildCustomerExportWhere(q: Query): Prisma.CustomerWhereInput {
  const where: Prisma.CustomerWhereInput = {};
  const stage = qStr(q.stage);
  if (stage && CUSTOMER_STAGES.includes(stage)) where.currentStage = stage as JourneyStage;
  const source = qStr(q.source);
  if (source) where.firstSource = source;
  const campaignId = qStr(q.campaignId);
  if (campaignId) where.campaignId = campaignId;

  const range = dateRange(q);
  if (range) where.createdAt = range;

  const search = searchTerm(q);
  if (search) Object.assign(where, customerSearchWhere(search));

  const stalled = parseInt(qStr(q.stalledMinutes) ?? '', 10);
  if (Number.isFinite(stalled) && stalled > 0) {
    // Same rule as the list: no website or app activity in the last N minutes, finished journeys excluded.
    const cutoff = new Date(Date.now() - stalled * 60_000);
    where.events = { none: { channel: { in: ['website', 'app'] }, occurredAt: { gte: cutoff } } };
    where.AND = [{ currentStage: { notIn: TERMINAL_STAGES } }];
  }
  return where;
}

/**
 * People who asked for an OTP and never entered it are NOT counted or listed anywhere in the admin (owner, 2026-12-02).
 * They already have a Customer row and a User row, but nothing about them is proven. There is no switch to show them:
 * the Customers page's old `?otp=unverified` / `?otp=all` views were removed with this rule, and the argument is ignored.
 * Website enquiries and callers, who never asked for an OTP, are still customers.
 *   - Customers: `customerOtpWhere()` (Prisma) or `VERIFIED_CUSTOMER_SQL` (raw SQL, table alias `c`).
 *   - Accounts:  `VERIFIED_USER` (Prisma) or `u."phoneVerified"` (raw SQL).
 * The two pick out the same people: on prod on 2026-12-02 all 223 accounts with `phoneVerified = false` were exactly the
 * 223 customers with an OTP request and no OTP verify.
 */
export function customerOtpWhere(_ignored?: unknown): Prisma.CustomerWhereInput {
  return {
    NOT: {
      AND: [
        { events: { some: { name: 'otp_requested' } } },
        { events: { none: { name: 'otp_verified' } } },
      ],
    },
  };
}

/** Raw-SQL twin of `customerOtpWhere()`, for a query whose Customer table is aliased `c`. */
export const VERIFIED_CUSTOMER_SQL = Prisma.sql`NOT (
  EXISTS (SELECT 1 FROM "JourneyEvent" je WHERE je."customerId" = c."id" AND je."name" = 'otp_requested')
  AND NOT EXISTS (SELECT 1 FROM "JourneyEvent" je WHERE je."customerId" = c."id" AND je."name" = 'otp_verified'))`;

/** Accounts the admin counts and lists: the number was proven with an OTP. */
export const VERIFIED_USER = { phoneVerified: true } as const satisfies Prisma.UserWhereInput;

/* ─────────────────────────── redaction ─────────────────────────── */

/** Keys that can carry identity documents or secrets. Matched anywhere in the key name, any case. */
export const SENSITIVE_KEY = /pan|aadhaar|aadhar|otp|password|token/i;

/**
 * Copy of a stored request or response body with every sensitive key dropped, at
 * any depth. The Revasure library masks PAN and OTP before it stores a body; this
 * is a second guard for the support view. The pattern is deliberately broad, so a
 * key such as "company" (it contains "pan") is dropped too.
 */
export function redactRevasurePayload(json: unknown, depth = 0): unknown {
  if (depth > 25) return null;
  if (Array.isArray(json)) return json.map((v) => redactRevasurePayload(v, depth + 1));
  if (json && typeof json === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(json as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(k)) continue;
      out[k] = redactRevasurePayload(v, depth + 1);
    }
    return out;
  }
  return json;
}

/* ─────────────────────────── CSV shapes ─────────────────────────── */

/**
 * Export columns. Never PAN, Aadhaar, OTP, a token, or a stored request or
 * response body. A test asserts these lists against FORBIDDEN_EXPORT_COLUMN.
 */
export const LOAN_CSV_HEADERS = ['ref', 'name', 'phone', 'loanType', 'amountRupees', 'status', 'lenderSummary', 'appliedAt'];
export const REVASURE_CSV_HEADERS = ['sourceLeadId', 'revasureLeadId', 'customerName', 'phone', 'status', 'httpStatus', 'message', 'updatedAt'];
export const YUBI_CSV_HEADERS = ['customerName', 'phone', 'appliedLender', 'status', 'openedYubi', 'openedAt', 'firstSentAt'];

export const FORBIDDEN_EXPORT_COLUMN = /pan|aadhaar|aadhar|otp|password|token|requestBody|responseBody|secret/i;

export function loanCsvRow(a: {
  ref: string; loanType: string; amount: number; status: string; createdAt: Date;
  user?: { fullName?: string | null; phone?: string | null } | null;
  offers?: LenderOffer[] | null;
}): unknown[] {
  return [a.ref, a.user?.fullName, a.user?.phone, a.loanType, a.amount, a.status, loanLenderSummary(a.offers), a.createdAt];
}

export function revasureCsvRow(r: {
  sourceLeadId: string; leadId: string | null; status: string; httpStatus: number | null;
  message: string | null; lastError: string | null; updatedAt: Date;
}, who: { name?: string | null; phone?: string | null } | null): unknown[] {
  const message = (r.message || r.lastError || '').slice(0, 300);
  return [r.sourceLeadId, r.leadId, who?.name, who?.phone, r.status, r.httpStatus, message, r.updatedAt];
}

export function yubiCsvRow(r: {
  appliedLender: string | null; lastStatus: string | null; status: string; appliedAt: Date | null;
  opened?: boolean; firstSentAt?: Date | null;
}, who: { name?: string | null; phone?: string | null } | null): unknown[] {
  return [who?.name, who?.phone, r.appliedLender, r.lastStatus || r.status, (r.opened ?? !!r.appliedAt) ? 'yes' : 'no', r.appliedAt, r.firstSentAt ?? null];
}

/* ─────────────────────────── list names ─────────────────────────── */

export type ListKind = 'loans' | 'revasure' | 'yubi';
export const LIST_KINDS: ListKind[] = ['loans', 'revasure', 'yubi'];

/** Filter keys each list understands. Anything else a client sends is dropped before it reaches a builder or an audit row. */
export const LIST_FILTER_KEYS: Record<ListKind, string[]> = {
  loans: ['status', 'search', 'lenderResult', 'from', 'to', 'allStatuses'],
  revasure: ['status', 'search', 'from', 'to', 'allStatuses'],
  yubi: ['opened', 'status', 'search', 'from', 'to'],
};

export function pickFilters(kind: ListKind, raw: Query): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of LIST_FILTER_KEYS[kind]) {
    const v = qStr(raw[key], key === 'search' ? 100 : 64);
    if (v) out[key] = v;
  }
  return out;
}
