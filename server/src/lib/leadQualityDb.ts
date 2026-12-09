/** Database side of the Analytics page (rules: lib/leadQuality.ts). People = verified customers who joined in the period. */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { customerOtpWhere } from './listFilters.js';
import { loadCustomerStatuses } from './customerStatusDb.js';
import { buildLeadQuality, type LeadPerson } from './leadQuality.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** India day "YYYY-MM-DD" → the UTC moment it starts. */
const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);

export async function loadLeadQuality(q: Record<string, unknown>, now: Date = new Date()) {
  const from = typeof q.from === 'string' && DAY.test(q.from) ? q.from : null;
  const to = typeof q.to === 'string' && DAY.test(q.to) ? q.to : null;
  const createdAt: Prisma.DateTimeFilter = {};
  if (from) createdAt.gte = istStart(from);
  if (to) createdAt.lt = new Date(istStart(to).getTime() + 86_400_000);

  const customers = await prisma.customer.findMany({
    where: { AND: [customerOtpWhere(), ...(from || to ? [{ createdAt }] : [])] },
    select: { id: true, userId: true, phone: true, currentStage: true },
  });
  const statuses = await loadCustomerStatuses(customers);

  const userIds = [...new Set(customers.map((c) => c.userId).filter((v): v is string => !!v))];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        // creditScore is omitted by default (lib/prisma.ts): read here only to put people into bands, never sent out.
        select: { id: true, creditScore: true, monthlyIncome: true, employment: true, dob: true, state: true },
      })
    : [];
  const byUser = new Map(users.map((u) => [u.id, u]));
  const reasons = userIds.length
    ? await prisma.$queryRaw<{ userId: string; reason: string | null }[]>`
        SELECT DISTINCT ON ("userId") "userId", "prequalifyReason" AS "reason" FROM "LoanApplication"
        WHERE "userId" = ANY(${userIds}) AND status::text NOT IN ('draft', 'pan_pending')
        ORDER BY "userId", "createdAt" DESC`
    : [];
  const reasonBy = new Map(reasons.map((r) => [r.userId, r.reason]));

  const people: LeadPerson[] = customers.map((c) => {
    const u = c.userId ? byUser.get(c.userId) : undefined;
    return {
      status: statuses.get(c.id)?.key ?? 'otp_verified',
      score: u?.creditScore ?? null, income: u?.monthlyIncome ?? null, employment: u?.employment ?? null,
      dob: u?.dob ?? null, state: u?.state ?? null, prequalifyReason: c.userId ? reasonBy.get(c.userId) ?? null : null,
    };
  });

  return { window: { from, to }, ...buildLeadQuality(people, now) };
}
