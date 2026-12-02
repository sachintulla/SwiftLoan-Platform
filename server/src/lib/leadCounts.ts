/**
 * "Leads captured" counts PEOPLE, once each (owner's rule, lib/peopleMetrics.ts): one person who sent the website form
 * three times is one lead. A lead is the same person as another by its mobile number (every lead has one since the
 * form requires it; an old row without one counts on its own).
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export async function countLeadPeople(range?: { gte?: Date; lte?: Date; lt?: Date } | null): Promise<number> {
  const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (range?.gte) conds.push(Prisma.sql`l."createdAt" >= ${range.gte}`);
  if (range?.lte) conds.push(Prisma.sql`l."createdAt" <= ${range.lte}`);
  if (range?.lt) conds.push(Prisma.sql`l."createdAt" < ${range.lt}`);
  const [row] = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
    SELECT count(DISTINCT coalesce(l.phone, l.id)) AS n FROM "Lead" l WHERE ${Prisma.join(conds, ' AND ')}`);
  return Number(row?.n ?? 0);
}
