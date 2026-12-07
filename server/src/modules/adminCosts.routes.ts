/**
 * Admin → Cost analysis. Today only the Meta ads tab (more providers will be added as their own tabs).
 *
 * Every endpoint is read-only and open to every signed-in admin. None of them calls Meta: they read the copy the sync
 * job keeps (lib/metaAdsSync.ts), so they answer fast whatever Meta is doing. "Sync now" only starts a sync in the
 * background and answers at once (202); the page then watches `GET /meta/sync`.
 */
import { Router } from 'express';
import { ah } from '../middleware/error.js';
import { ok, fail } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin } from '../middleware/adminAuth.js';
import { loadMetaBreakdown, loadMetaCampaign, loadMetaDashboard, loadMetaOverview, loadMetaSyncRuns } from '../lib/metaAdsRead.js';
import { metaAdsConfig } from '../lib/metaAds.js';
import { runMetaSync } from '../lib/metaAdsSync.js';
import { prisma } from '../lib/prisma.js';

export const adminCostsRouter = Router();
adminCostsRouter.use(requireAdmin);
adminCostsRouter.use(requireActiveAdmin);

const q = (req: { query: unknown }) => req.query as Record<string, unknown>;

/** Everything the Meta ads tab shows for a period (cards, graph, campaigns, tally). */
adminCostsRouter.get('/meta/overview', ah(async (req, res) => ok(res, await loadMetaOverview(q(req)))));

/** One campaign's ad sets and ads for the period (the expandable rows). */
adminCostsRouter.get('/meta/campaigns/:id', ah(async (req, res) => {
  const id = String(req.params.id ?? '');
  if (!/^\d{1,30}$/.test(id)) return fail(res, 400, 'Unknown campaign');
  return ok(res, await loadMetaCampaign(id, q(req)));
}));

/** Who saw the ads: kind = age_gender | region | placement | device. */
adminCostsRouter.get('/meta/breakdowns', ah(async (req, res) => ok(res, await loadMetaBreakdown(q(req).kind, q(req)))));

/** The few numbers the Dashboard shows. */
adminCostsRouter.get('/meta/dashboard', ah(async (_req, res) => ok(res, await loadMetaDashboard())));

/** Latest sync runs. */
adminCostsRouter.get('/meta/sync', ah(async (_req, res) => ok(res, { configured: metaAdsConfig().enabled, runs: await loadMetaSyncRuns(10) })));

/** "Sync now": starts a sync in the background. Refused while one is running or one started less than 2 minutes ago. */
adminCostsRouter.post('/meta/sync', ah(async (_req, res) => {
  if (!metaAdsConfig().enabled) return fail(res, 409, 'Meta is not connected yet: META_ADS_TOKEN is not set on the server.');
  const recent = await prisma.metaSyncRun.findFirst({ where: { startedAt: { gte: new Date(Date.now() - 2 * 60_000) } }, select: { id: true, status: true } });
  if (recent) return fail(res, 429, recent.status === 'running' ? 'A sync is already running.' : 'A sync ran less than 2 minutes ago. Try again shortly.');
  void runMetaSync({ trigger: 'manual' });
  res.status(202).json({ success: true, data: { started: true }, message: 'Sync started' });
}));
