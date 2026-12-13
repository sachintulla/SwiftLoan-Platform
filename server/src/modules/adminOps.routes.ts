/**
 * WS6 — admin operations: audit log, CSV export, and Ello reconciliation.
 *
 * Mounted at /api/admin/ops.
 */
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { ah } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import {
  requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_ADMINISTER, CAN_WRITE,
} from '../middleware/adminAuth.js';
import { reconcileStaleCalls, CALL_STALE_MINUTES } from '../lib/callReconcile.js';
import { scoped } from '../lib/log.js';
import { toCsv } from '../lib/csv.js';
import { auditExport, sendCsv, csvFilename } from '../lib/exportAudit.js';
import { AUDIT_KINDS } from '../lib/auditKinds.js';
import { EXPORT_LIMIT, buildCustomerExportWhere, customerOtpWhere, qStr } from '../lib/listFilters.js';
import { isCustomerStatusKey } from '../lib/customerStatus.js';
import { customerIdsByStatus, loadCustomerStatuses } from '../lib/customerStatusDb.js';

const log = scoped('admin-ops');

export const adminOpsRouter = Router();
adminOpsRouter.use(requireAdmin);
adminOpsRouter.use(requireActiveAdmin);
adminOpsRouter.use(auditAdmin);

/* ─────────────────────────── audit log ─────────────────────────── */

// GET /api/admin/ops/audit?kind=&from=&to=&search=&adminEmail=&entity=&entityId=&page=
// Important admin actions only (rows with a `kind`, lib/auditKinds.ts), newest first, with the machine's IP and the time.
// search = an admin email, an IP address, an id or words of the summary.
adminOpsRouter.get('/audit', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 50);
  const q = req.query as Record<string, string | undefined>;

  const base: Record<string, unknown> = { kind: { not: null } };
  if (q.adminId) base.adminId = q.adminId;
  if (q.adminEmail) base.adminEmail = q.adminEmail;
  if (q.action) base.action = { contains: q.action };
  if (q.entity) base.entity = q.entity;
  if (q.entityId) base.entityId = q.entityId;
  const from = q.from ? new Date(q.from) : null;
  const to = q.to ? new Date(q.to) : null;
  if ((from && !Number.isNaN(+from)) || (to && !Number.isNaN(+to))) {
    base.createdAt = { ...(from && !Number.isNaN(+from) ? { gte: from } : {}), ...(to && !Number.isNaN(+to) ? { lte: to } : {}) };
  }
  const term = (q.search ?? '').trim().slice(0, 80);
  if (term) {
    base.OR = [
      { adminEmail: { contains: term, mode: 'insensitive' } },
      { ip: { contains: term } },
      { summary: { contains: term, mode: 'insensitive' } },
      { entityId: term },
    ];
  }
  const where = q.kind && (AUDIT_KINDS as readonly string[]).includes(q.kind) ? { ...base, kind: q.kind } : base;

  const [rows, total, kinds, admins] = await Promise.all([
    prisma.adminAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
    prisma.adminAuditLog.count({ where }),
    // Counts per kind for the same slice (ignoring the kind filter itself), so the chips show what each would list.
    prisma.adminAuditLog.groupBy({ by: ['kind'], where: base, _count: { _all: true } }),
    prisma.adminAuditLog.groupBy({ by: ['adminEmail'], where: { kind: { not: null }, adminEmail: { not: null } }, _count: { _all: true }, orderBy: { _count: { adminEmail: 'desc' } }, take: 50 }),
  ]);

  const kindCounts: Record<string, number> = {};
  for (const k of kinds) if (k.kind) kindCounts[k.kind] = k._count._all;
  return ok(
    res,
    {
      entries: rows,
      kinds: kindCounts,
      admins: admins.map((a) => ({ email: a.adminEmail, count: a._count._all })),
    },
    'Audit log',
    paginate(page, pageSize, total),
  );
}));

/* ─────────────────────────── CSV export ─────────────────────────── */

// Both exports need CAN_WRITE (the analyst role cannot take customer data out) and are
// audited: auditAdmin skips GET, so each export records itself with auditExport.

// GET /api/admin/ops/export/customers.csv?status=&stage=&source=&campaignId=&search=&from=&to=&stalledMinutes=&otp=
// Follows every filter the Customers page has, through the same builder rules as the list. `status` (and the two
// status columns) is the customer's real status, read from stored data (lib/customerStatus.ts).
adminOpsRouter.get('/export/customers.csv', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const where = { AND: [buildCustomerExportWhere(q), customerOtpWhere(q.otp)] };

  let found;
  if (isCustomerStatusKey(q.status)) {
    // The real status is not a column: pick the matching ids first (already newest activity first), then read them in
    // chunks so the id list never outgrows what one query may carry.
    const { ids } = await customerIdsByStatus(where, q.status);
    const wanted = ids.slice(0, EXPORT_LIMIT + 1);
    const byId = new Map<string, Awaited<ReturnType<typeof prisma.customer.findMany>>[number]>();
    for (let i = 0; i < wanted.length; i += 5000) {
      const chunk = await prisma.customer.findMany({ where: { id: { in: wanted.slice(i, i + 5000) } } });
      for (const c of chunk) byId.set(c.id, c);
    }
    found = wanted.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c);
  } else {
    found = await prisma.customer.findMany({ where, orderBy: { lastActivityAt: 'desc' }, take: EXPORT_LIMIT + 1 });
  }
  const truncated = found.length > EXPORT_LIMIT;
  const rows = found.slice(0, EXPORT_LIMIT);
  const statusById = await loadCustomerStatuses(rows);

  const csv = toCsv(
    ['id', 'name', 'phone', 'email', 'city', 'source', 'campaign', 'status', 'statusDetail', 'stage',
     'stageEnteredAt', 'lastActivityAt', 'firstSeenAt', 'utmSource', 'utmCampaign'],
    rows.map((c) => [
      c.id, c.name, c.phone, c.email, c.city, c.firstSource, c.campaignId,
      statusById.get(c.id)?.label ?? '', statusById.get(c.id)?.detail ?? '',
      c.currentStage, c.stageEnteredAt, c.lastActivityAt, c.firstSeenAt, c.utmSource, c.utmCampaign,
    ]),
  );
  await auditExport(req, {
    name: 'customers',
    filters: pickDefined(q, ['status', 'stage', 'source', 'campaignId', 'search', 'from', 'to', 'stalledMinutes', 'otp']),
    rows: rows.length,
    truncated,
  });
  return sendCsv(res, csvFilename('customers'), csv);
}));

// GET /api/admin/ops/export/calls.csv?status=
adminOpsRouter.get('/export/calls.csv', requireRole(...CAN_WRITE), ah(async (req, res) => {
  const q = req.query as Record<string, string | undefined>;
  const where: Record<string, unknown> = { channel: { in: ['phone_outbound', 'phone_inbound'] } };
  if (q.status) where.status = q.status;

  const found = await prisma.callAttempt.findMany({
    where,
    orderBy: { queuedAt: 'desc' },
    take: EXPORT_LIMIT + 1,
    include: { customer: { select: { name: true, firstSource: true } } },
  });
  const truncated = found.length > EXPORT_LIMIT;
  const rows = found.slice(0, EXPORT_LIMIT);

  const csv = toCsv(
    ['id', 'phone', 'customer', 'source', 'status', 'outcome',
     'answered', 'durationSec', 'attempt', 'queuedAt', 'endedAt', 'error'],
    rows.map((r) => [
      r.id, r.phone, r.customer?.name, r.customer?.firstSource,
      r.status, r.outcome, r.answered, r.durationSec, r.attempt,
      r.queuedAt, r.endedAt, r.error,
    ]),
  );
  await auditExport(req, {
    name: 'calls_legacy',
    filters: pickDefined(q, ['status']),
    rows: rows.length,
    truncated,
  });
  return sendCsv(res, csvFilename('calls'), csv);
}));

/** The named query params that were actually set, for the audit record. */
function pickDefined(q: Record<string, unknown>, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = qStr(q[k]);
    if (v) out[k] = v;
  }
  return out;
}

/* ─────────────────── stale-call reconciliation ─────────────────── */

// POST /api/admin/ops/reconcile-calls  { olderThanMinutes? }
// The same sweep the `call-reconcile` job runs automatically; exposed so an
// operator can unwedge a campaign without waiting for the next tick.
adminOpsRouter.post('/reconcile-calls', requireRole(...CAN_ADMINISTER), ah(async (req, res) => {
  const raw = Number((req.body as Record<string, unknown> | undefined)?.olderThanMinutes);
  const r = await reconcileStaleCalls(Number.isFinite(raw) ? raw : CALL_STALE_MINUTES);
  log.info('manual reconcile run', r);

  return ok(
    res,
    r,
    r.checked
      ? `Closed ${r.updated} stale call(s)`
      : 'No stale calls to reconcile',
  );
}));
