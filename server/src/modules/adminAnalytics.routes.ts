/** Admin → Analytics: lead quality for the marketing team (lib/leadQuality.ts). Read-only, counts and bands only. */
import { Router } from 'express';
import { ah } from '../middleware/error.js';
import { ok } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin } from '../middleware/adminAuth.js';
import { loadLeadQuality } from '../lib/leadQualityDb.js';

export const adminAnalyticsRouter = Router();
adminAnalyticsRouter.use(requireAdmin);
adminAnalyticsRouter.use(requireActiveAdmin);

/** GET /api/admin/analytics/lead-quality?from=YYYY-MM-DD&to=YYYY-MM-DD (India days; none = all time). */
adminAnalyticsRouter.get('/lead-quality', ah(async (req, res) => ok(res, await loadLeadQuality(req.query as Record<string, unknown>), 'Lead quality')));
