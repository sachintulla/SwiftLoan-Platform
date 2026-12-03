/**
 * Admin "API & Webhook Errors" page backend.
 *
 * GET /api/admin/api-errors        → failed rows from ApiLog (paginated) + facet counts
 * GET /api/admin/api-errors/facets → just the counts (targets, status classes, totals), under the same filters
 *
 * Read-only over the existing ApiLog table (lib/apiLog.ts), which already records
 * every inbound request/response — webhook payloads received from Aurix / Yubi /
 * the app included — and every outbound call to Aurix / Yubi / Revasure, with its
 * error. This page surfaces only the failures (4xx/5xx or a captured error),
 * inside the admin dashboard and behind admin auth. Bodies are already redacted
 * for sensitive keys by lib/apiLog.ts; only failed calls are saved, and kept for `tracking.apiLogKeepDays` (Admin → Timings, default 30).
 */
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { ah } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin } from '../middleware/adminAuth.js';
import { buildApiErrorWhere, classifyRow, facetWheres, STATUS_CLASSES, type ApiErrorFilters } from '../lib/apiErrors.js';

export const adminApiErrorsRouter = Router();
adminApiErrorsRouter.use(requireAdmin);
adminApiErrorsRouter.use(requireActiveAdmin);

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : null;

function parseDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function filtersFrom(q: Record<string, unknown>): ApiErrorFilters {
  return {
    direction: oneOf(q.direction, ['inbound', 'outbound'] as const),
    target: str(q.target),
    statusClass: oneOf(q.statusClass, STATUS_CLASSES),
    q: str(q.q)?.slice(0, 120) ?? null,
    from: parseDate(q.from),
    to: parseDate(q.to),
    includeNoise: q.includeNoise === '1',
  };
}

/**
 * Counts that drive the tiles and filter options, each counted in the database with the same `where` the list uses
 * for it (facetWheres), so a tile always equals the list's total under the same filters.
 */
async function facets(f: ApiErrorFilters) {
  const w = facetWheres(f);
  const [total, byTarget, byDirection, byClass, noise] = await Promise.all([
    prisma.apiLog.count({ where: w.total }),
    prisma.apiLog.groupBy({ by: ['target'], where: w.byTarget, _count: { _all: true } }),
    prisma.apiLog.groupBy({ by: ['direction'], where: w.byDirection, _count: { _all: true } }),
    Promise.all(w.byClass.map(async (c) => ({ statusClass: c.statusClass, count: await prisma.apiLog.count({ where: c.where }) }))),
    prisma.apiLog.count({ where: w.noise }),
  ]);
  return {
    total,
    noise,
    includesNoise: !!f.includeNoise,
    byTarget: byTarget.map((t) => ({ target: t.target, count: t._count._all })).sort((a, b) => b.count - a.count),
    byDirection: byDirection.map((d) => ({ direction: d.direction, count: d._count._all })),
    byClass,
  };
}

// GET /api/admin/api-errors?direction=&target=&statusClass=&q=&from=&to=&page=&pageSize=
adminApiErrorsRouter.get('/', ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const { page, pageSize, skip, take } = pageParams(q);
  const filters = filtersFrom(q);
  const where = buildApiErrorWhere(filters);

  const [rows, total, facet] = await Promise.all([
    prisma.apiLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true, createdAt: true, direction: true, source: true, target: true,
        method: true, url: true, status: true, durationMs: true,
        requestBody: true, responseBody: true, error: true, meta: true,
      },
    }),
    prisma.apiLog.count({ where }),
    facets(filters),
  ]);

  const data = rows.map((r) => ({ ...r, statusClass: classifyRow(r) }));
  return ok(res, { rows: data, facets: facet }, 'API errors', paginate(page, pageSize, total));
}));

// GET /api/admin/api-errors/facets?<same filters as the list> — counts only (for a sidebar badge / quick glance).
adminApiErrorsRouter.get('/facets', ah(async (req, res) => {
  return ok(res, await facets(filtersFrom(req.query as Record<string, unknown>)), 'API error facets');
}));
