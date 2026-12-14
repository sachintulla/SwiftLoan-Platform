/**
 * Admin "Deleted accounts" API, mounted at /api/admin/deleted-accounts. SUPER ADMINS ONLY (every route).
 *   GET  /              list: ?search= (name, full phone or last 4 digits) &from=&to= (ISO) &source=app|website|admin &page=&pageSize=
 *   GET  /:id           one deleted account with its saved copy: everything shown, the PAN always masked (no way to unmask it)
 * Owner, 2026-12-10: copies are kept permanently for now. Every view is written to the Admin Audit Log (explicitly, since
 * auditAdmin skips reads).
 */
import { Router } from 'express';
import { ah, HttpError } from '../middleware/error.js';
import { ok, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_ADMINISTER } from '../middleware/adminAuth.js';
import { writeAuditLog } from '../lib/adminSecurity.js';
import { listDeletedAccounts, readDeletedAccount } from '../lib/deletedAccountsDb.js';
import { DELETION_SOURCES } from '../lib/deletedAccounts.js';

export const adminDeletedAccountsRouter = Router();
adminDeletedAccountsRouter.use(requireAdmin);
adminDeletedAccountsRouter.use(requireActiveAdmin);
adminDeletedAccountsRouter.use(requireRole(...CAN_ADMINISTER));
adminDeletedAccountsRouter.use(auditAdmin);

const dateParam = (v: unknown) => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

adminDeletedAccountsRouter.get('/', ah(async (req, res) => {
  const { page, pageSize, skip, take } = pageParams(req.query as Record<string, unknown>, 25);
  const source = typeof req.query.source === 'string' && (DELETION_SOURCES as readonly string[]).includes(req.query.source) ? req.query.source : null;
  const { rows, total, totals } = await listDeletedAccounts({
    search: req.query.search, from: dateParam(req.query.from), to: dateParam(req.query.to), source, skip, take,
  });
  return ok(res, { rows, totals }, 'Deleted accounts', paginate(page, pageSize, total));
}));

adminDeletedAccountsRouter.get('/:id', ah(async (req, res) => {
  const row = await readDeletedAccount(String(req.params.id));
  if (!row) throw new HttpError(404, 'Deleted account not found');
  void writeAuditLog(req, 200, { kind: 'viewed', summary: `Viewed deleted account · ${row.displayName ?? row.phone ?? row.id}` });
  return ok(res, row, 'Deleted account');
}));
