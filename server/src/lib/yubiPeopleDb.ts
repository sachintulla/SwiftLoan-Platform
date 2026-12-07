/**
 * Database side of "one Yubi record per person" (rules: yubiPeople.ts). One slim read of every referral Yubi holds,
 * grouped in memory (about 6,500 rows for 3,500 people on 7 Dec 2026): the same shape as the customer-status filter,
 * which also decides in memory because the answer is not a column.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { groupYubiPeople, pickPrimary, type YubiPerson, type YubiPeopleFilter } from './yubiPeople.js';

export interface YubiReferralSlim {
  id: string;
  userId: string;
  applicationId: string;
  /** Our own hand-off state (created, referred, token_issued, failed, pending_data). */
  status: string;
  /** Yubi's own latest word (NEW_LEAD, LEAD_REJECTED, …), or null when Yubi has said nothing. */
  lastStatus: string | null;
  appliedAt: Date | null;
  appliedLender: string | null;
  createdAt: Date;
}

/**
 * A referral Yubi really holds: Yubi accepted it (it has Yubi's id), or the person opened Yubi with it. A row whose
 * create failed or is still waiting for a PIN code was never at Yubi and is not a Yubi record.
 */
export const AT_YUBI: Prisma.PartnerReferralWhereInput = {
  provider: 'ympl',
  OR: [{ ymplReferralId: { not: null } }, { appliedAt: { not: null } }],
};

const SLIM = { id: true, userId: true, applicationId: true, status: true, lastStatus: true, appliedAt: true, appliedLender: true, createdAt: true } as const;

/** Every person Yubi holds, once each, newest activity first. */
export async function loadYubiPeople(): Promise<YubiPerson<YubiReferralSlim>[]> {
  const rows = await prisma.partnerReferral.findMany({ where: AT_YUBI, select: SLIM });
  return groupYubiPeople(rows);
}

/** One person's Yubi record (their primary referral), or null when Yubi does not hold them. */
export async function loadYubiPerson(userId: string): Promise<YubiPerson<YubiReferralSlim> | null> {
  const rows = await prisma.partnerReferral.findMany({ where: { ...AT_YUBI, userId }, select: SLIM });
  return groupYubiPeople(rows)[0] ?? null;
}

/**
 * The referral to REUSE for a person Yubi already holds, so they are never sent twice: their primary among the
 * referrals Yubi accepted. Null when Yubi has never accepted this person.
 */
export async function existingReferralFor(userId: string) {
  const rows = await prisma.partnerReferral.findMany({
    where: { userId, provider: 'ympl', ymplReferralId: { not: null } },
  });
  return pickPrimary(rows);
}

/** The page's filters (status, opened, search, dates) as a people filter. `matchedUserIds` = who the search matched. */
export function yubiFilterFrom(q: Record<string, unknown>, matchedUserIds: string[] | undefined, searching: boolean): YubiPeopleFilter {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const day = (v: unknown) => { const d = str(v) ? new Date(str(v)) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  return {
    status: str(q.status) || null,
    opened: str(q.opened) || null,
    userIds: searching ? (matchedUserIds ?? []) : null,
    from: day(q.from),
    to: day(q.to),
  };
}

/**
 * The lender chart's Yubi column: every person Yubi holds, once, by their primary referral, as (our hand-off state,
 * Yubi's word) pairs with a count.
 */
export function yubiPeopleCounts(people: YubiPerson<YubiReferralSlim>[]): { status: string | null; lastStatus: string | null; count: number }[] {
  const m = new Map<string, { status: string | null; lastStatus: string | null; count: number }>();
  for (const p of people) {
    const k = `${p.primary.status}|${p.primary.lastStatus ?? ''}`;
    const row = m.get(k) ?? { status: p.primary.status, lastStatus: p.primary.lastStatus, count: 0 };
    row.count += 1;
    m.set(k, row);
  }
  return [...m.values()];
}
