/**
 * Database side of the customer's real status (rules: customerStatus.ts). Three grouped reads for any number of
 * customers, so a list page costs the same as one row. Arrays are passed as ONE parameter each (`= ANY($1)`), so the
 * "whole list" read used by the status filter and the export is not limited by the number of bind parameters.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { deriveCustomerStatus, type CustomerFacts, type CustomerStatus, type CustomerStatusKey, type LenderApplicationFact } from './customerStatus.js';
import { yubiAsLenderFact } from './yubiStatus.js';
import { bestYubiOutcome } from './yubiPeople.js';
import { rejectedSourceOf, disbursedLenderOf, type RejectedSource } from './peopleMetrics.js';

/**
 * An application whose eligibility check ended with NO offers, in SQL (alias `a`): the same states customerStatus.ts
 * calls "No offers found". Used wherever a count of "no offers" is made from applications (People per day, Slack), so
 * they cannot drift from the customer status. A `failed` check is technical, never "no offers", except a "duplicate".
 */
export const NO_OFFERS_APP_SQL = Prisma.sql`(a."status"::text = 'rejected'
  OR (a."status"::text = 'failed' AND lower(coalesce(a."prequalifyReason", '')) = 'duplicate')
  OR (a."status"::text IN ('prequalifying', 'under_review', 'handoff')
      AND lower(coalesce(a."prequalifyReason", '')) IN ('not_eligible', 'duplicate')))`;

export interface StatusSubject {
  id: string;
  userId: string | null;
  phone: string | null;
  currentStage: string;
}

interface UserRow { id: string; phone: string | null; phoneVerified: boolean; panOnFile: boolean }
interface ApplicationRow { userId: string; status: string; prequalifyReason: string | null; offerCount: number }
interface LenderRow { userId: string; status: string; lenderName: string | null }
interface YubiRow { userId: string; lastStatus: string | null; appliedLender: string | null; createdAt: Date; appliedAt: Date | null }

/** `yubi: false` reads the Aurix side only (the lender chart shows Yubi in its own column, so it must not be counted twice). */
export interface StatusOptions { yubi?: boolean }

/** The stored facts behind each customer's status, keyed by customer id. */
export async function loadCustomerFacts(customers: StatusSubject[], opts: StatusOptions = {}): Promise<Map<string, CustomerFacts>> {
  const out = new Map<string, CustomerFacts>();
  if (!customers.length) return out;

  const userIds = [...new Set(customers.map((c) => c.userId).filter((v): v is string => !!v))];
  // The PHONE is the strong identity (same rule as the customer page): the account registered with the customer's number
  // wins, which also heals a customer linked to an older account id. The id link is the fallback.
  const phones = [...new Set(customers.map((c) => c.phone).filter((v): v is string => !!v))];

  const users = userIds.length || phones.length
    ? await prisma.$queryRaw<UserRow[]>(Prisma.sql`
        SELECT id, phone, "phoneVerified", "panOnFile"
        FROM "User"
        WHERE id = ANY(${userIds}::text[]) OR phone = ANY(${phones}::text[])`)
    : [];
  const ids = users.map((u) => u.id);

  const [applications, lenderApps, yubiRows] = ids.length
    ? await Promise.all([
        // Each person's most recent application that went past filling in details, with how many offers it holds; a
        // person with only drafts gets their latest draft. Someone who checked eligibility and then opened a new draft
        // used to drop back to "Filling details" and out of every "checked" count (59 people on 2 Dec 2026).
        prisma.$queryRaw<ApplicationRow[]>(Prisma.sql`
          SELECT DISTINCT ON (a."userId") a."userId", a.status::text AS status, a."prequalifyReason",
                 (SELECT count(*)::int FROM "Offer" o WHERE o."applicationId" = a.id) AS "offerCount"
          FROM "LoanApplication" a
          WHERE a."userId" = ANY(${ids}::text[])
          ORDER BY a."userId", (a.status::text IN ('draft', 'pan_pending')), a."createdAt" DESC`),
        prisma.$queryRaw<LenderRow[]>(Prisma.sql`
          SELECT a."userId", la.status::text AS status, la."lenderName"
          FROM "LenderApplication" la
          JOIN "LoanApplication" a ON a.id = la."applicationId"
          WHERE a."userId" = ANY(${ids}::text[])
          ORDER BY la."appliedAt" DESC`),
        // EVERY Yubi referral of the person (owner, 2026-12-07), whether they opened Yubi's pages or were only sent in
        // the background: Yubi works on every lead (it calls them) and reports the lender's decision, so a disbursed /
        // approved / rejected referral is a lender outcome, and an offer or a "no" is read with the offers check.
        opts.yubi === false
          ? Promise.resolve([] as YubiRow[])
          : prisma.$queryRaw<YubiRow[]>(Prisma.sql`
              SELECT r."userId", r."lastStatus", r."appliedLender", r."createdAt", r."appliedAt"
              FROM "PartnerReferral" r
              WHERE r."userId" = ANY(${ids}::text[]) AND r.provider = 'ympl' AND r."lastStatus" IS NOT NULL`),
      ])
    : [[], [], []];

  const userById = new Map(users.map((u) => [u.id, u]));
  const userByPhone = new Map(users.filter((u) => u.phone).map((u) => [u.phone as string, u]));
  const appByUser = new Map(applications.map((a) => [a.userId, a]));
  const lenderByUser = new Map<string, LenderApplicationFact[]>();
  for (const la of lenderApps) {
    const list = lenderByUser.get(la.userId) ?? [];
    list.push({ status: la.status, lenderName: la.lenderName });
    lenderByUser.set(la.userId, list);
  }
  const yubiByUser = new Map<string, YubiRow[]>();
  for (const y of yubiRows) {
    const said = yubiByUser.get(y.userId) ?? [];
    said.push(y);
    yubiByUser.set(y.userId, said);
    const fact = yubiAsLenderFact(y.lastStatus, y.appliedLender);
    if (!fact) continue;
    const list = lenderByUser.get(y.userId) ?? [];
    list.push(fact);
    lenderByUser.set(y.userId, list);
  }

  const accountOf = (c: StatusSubject) =>
    (c.phone ? userByPhone.get(c.phone) : null) ?? (c.userId ? userById.get(c.userId) : null) ?? null;
  // A customer with no account whose number was verified once HAD an account that has since been deleted (an OTP can
  // only be verified by an account). Since 2026-12-02 Customer.userId is a foreign key emptied when the account is
  // deleted, so the old test "still holds a userId" no longer finds them; the otp_verified journey event does.
  const noAccount = customers.filter((c) => !accountOf(c)).map((c) => c.id);
  const verifiedOnce = new Set(
    noAccount.length
      ? (await prisma.journeyEvent.findMany({
          where: { customerId: { in: noAccount }, name: 'otp_verified' },
          distinct: ['customerId'],
          select: { customerId: true },
        })).map((e) => e.customerId)
      : [],
  );

  for (const c of customers) {
    const u = accountOf(c);
    if (!u) {
      out.set(c.id, { stage: c.currentStage, accountDeleted: !!c.userId || verifiedOnce.has(c.id), account: null });
      continue;
    }
    const a = appByUser.get(u.id);
    out.set(c.id, {
      stage: c.currentStage,
      account: {
        phoneVerified: u.phoneVerified,
        panOnFile: u.panOnFile,
        application: a ? { status: a.status, prequalifyReason: a.prequalifyReason, offerCount: Number(a.offerCount) || 0 } : null,
        lenderApplications: lenderByUser.get(u.id) ?? [],
        yubi: yubiByUser.has(u.id) ? bestYubiOutcome(yubiByUser.get(u.id)!) : null,
      },
    });
  }
  return out;
}

/** Each customer's real status, keyed by customer id. */
export async function loadCustomerStatuses(customers: StatusSubject[], opts: StatusOptions = {}): Promise<Map<string, CustomerStatus>> {
  const facts = await loadCustomerFacts(customers, opts);
  const out = new Map<string, CustomerStatus>();
  for (const [id, f] of facts) out.set(id, deriveCustomerStatus(f));
  return out;
}

/**
 * The ids of the customers matching `where` whose real status is `key`, newest activity first. The status is not a
 * column (it is decided by several tables), so the filter reads the slim list and decides in memory; the caller pages
 * over the returned ids. `counts` is how the same slice splits across every status, for the filter's numbers.
 */
export async function customerIdsByStatus(
  where: Prisma.CustomerWhereInput,
  key: CustomerStatusKey | null,
  opts: StatusOptions = {},
): Promise<{ ids: string[]; counts: Record<string, number>; rejectedBy: Record<RejectedSource, number>; disbursedBy: Record<string, number> }> {
  const all = await prisma.customer.findMany({
    where,
    orderBy: { lastActivityAt: 'desc' },
    select: { id: true, userId: true, phone: true, currentStage: true },
  });
  const statuses = await loadCustomerStatuses(all, opts);
  const counts: Record<string, number> = {};
  const rejectedBy: Record<RejectedSource, number> = { aurix_and_yubi: 0, aurix: 0, yubi: 0 };
  const disbursedBy: Record<string, number> = {};
  const ids: string[] = [];
  for (const c of all) {
    const st = statuses.get(c.id);
    const k = st?.key;
    if (!k) continue;
    counts[k] = (counts[k] ?? 0) + 1;
    const src = rejectedSourceOf(st);
    if (src) rejectedBy[src] += 1;
    const lender = disbursedLenderOf(st);
    if (lender) disbursedBy[lender] = (disbursedBy[lender] ?? 0) + 1;
    if (!key || k === key) ids.push(c.id);
  }
  return { ids, counts, rejectedBy, disbursedBy };
}
