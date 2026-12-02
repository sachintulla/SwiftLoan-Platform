/**
 * "Amount requested" (owner, 2026-12-02, final): each person ONCE, at the amount on their LATEST request. Repeat attempts
 * are not added up. The single rule for the Dashboard card and the Slack message (total and period). Only applications
 * that went past filling in details count (a draft is not a request). Whole rupees.
 * (Highest and lowest per person were both tried the same day and dropped.)
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export async function sumRequestedAmount(range?: { gte?: Date; lte?: Date; lt?: Date } | null): Promise<number> {
  const conds: Prisma.Sql[] = [Prisma.sql`a."status"::text NOT IN ('draft', 'pan_pending')`, Prisma.sql`a."amount" IS NOT NULL`];
  if (range?.gte) conds.push(Prisma.sql`a."createdAt" >= ${range.gte}`);
  if (range?.lte) conds.push(Prisma.sql`a."createdAt" <= ${range.lte}`);
  if (range?.lt) conds.push(Prisma.sql`a."createdAt" < ${range.lt}`);
  const [row] = await prisma.$queryRaw<{ total: bigint | null }[]>(Prisma.sql`
    SELECT sum(x.amount) AS total FROM (
      SELECT DISTINCT ON (a."userId") a."amount" AS amount FROM "LoanApplication" a
      WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY a."userId", a."createdAt" DESC) x`);
  return Number(row?.total ?? 0);
}
