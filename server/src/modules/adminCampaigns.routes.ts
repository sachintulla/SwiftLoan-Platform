/**
 * Admin "WhatsApp Campaigns" API. Mounted at /api/admin/wa-campaigns.
 *
 *   POST   /parse                 multipart "file"            → headings, first rows, best-guess columns. Nothing is saved.
 *   POST   /                      multipart "file" + "config" → create a DRAFT campaign with its people. Nothing is sent.
 *   GET    /                      list, newest first, with counts
 *   GET    /:id                   one campaign: settings, counts, delivery reports, time left
 *   GET    /:id/recipients        its people (status filter, search, pages)
 *   PATCH  /:id                   change the pace / calling-hours switch (also while it runs)
 *   POST   /:id/test              { phone } send the first person's message to one test number
 *   POST   /:id/start             { scheduledAt? } start now, or at a set time
 *   POST   /:id/pause | /resume | /cancel | /retry-failed
 *   DELETE /:id                   a draft, cancelled or finished campaign
 *
 * Everyone signed in can look; creating, testing and starting need CAN_WRITE. Every call is in the audit log (auditAdmin).
 * Rules: lib/waCampaign.ts. Sender: lib/waCampaignRunner.ts (job `wa-campaign`).
 */
import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../lib/prisma.js';
import { ah } from '../middleware/error.js';
import { ok, created, fail, pageParams, paginate } from '../lib/http.js';
import { requireAdmin, requireActiveAdmin, auditAdmin, requireRole, CAN_WRITE } from '../middleware/adminAuth.js';
import { sendWhatsAppTemplate, whatsappConfigured } from '../lib/whatsapp.js';
import { withinCallingHours } from '../lib/leadCaller.js';
import {
  CAMPAIGN_LIMITS, buildRecipients, campaignPhone, canDo, guessColumns, paceProblem, parseSheet, perMinute, progressPercent,
  scheduleProblem, secondsToSend, validateCampaign, type CampaignAction, type Counts,
} from '../lib/waCampaign.js';
import { campaignCounts, countsForCampaigns, deliveryCounts, saveRecipients, waCampaignTick } from '../lib/waCampaignRunner.js';

export const adminCampaignsRouter = Router();
adminCampaignsRouter.use(requireAdmin);
adminCampaignsRouter.use(requireActiveAdmin);
adminCampaignsRouter.use(auditAdmin);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const write = requireRole(...CAN_WRITE);

/** Read the uploaded sheet, or answer 400 in plain words. */
function readUpload(req: { file?: Express.Multer.File }, res: Parameters<typeof fail>[0]) {
  if (!req.file) { fail(res, 400, 'Choose a file to upload.'); return null; }
  try {
    const sheet = parseSheet(req.file.buffer);
    if (sheet.rows.length > CAMPAIGN_LIMITS.maxRecipients) {
      fail(res, 400, `This file has ${sheet.rows.length.toLocaleString('en-IN')} rows. One campaign takes up to ${CAMPAIGN_LIMITS.maxRecipients.toLocaleString('en-IN')}.`);
      return null;
    }
    return sheet;
  } catch (e) {
    fail(res, 400, (e as Error).message);
    return null;
  }
}

interface CampaignRow {
  id: string; name: string; status: string; intervalSeconds: number; concurrency: number; respectCallingHours: boolean; scheduledAt: Date | null;
}

/** What the screens need beside the stored row: counts, progress, pace in words, and why nothing is going out right now. */
function view<T extends CampaignRow>(c: T, counts: Counts) {
  const waiting = counts.pending + counts.sending;
  return {
    ...c,
    counts,
    progress: progressPercent(counts),
    perMinute: perMinute(c.intervalSeconds, c.concurrency),
    secondsLeft: secondsToSend(waiting, c.intervalSeconds, c.concurrency),
    // Running, but held until the calling hours open.
    waitingForHours: c.status === 'running' && c.respectCallingHours && waiting > 0 && !withinCallingHours(),
  };
}

// POST /parse — look at a sheet before anything is saved.
adminCampaignsRouter.post('/parse', write, upload.single('file'), ah(async (req, res) => {
  const sheet = readUpload(req, res);
  if (!sheet) return;
  return ok(res, {
    fileName: req.file?.originalname ?? null,
    columns: sheet.columns,
    headless: sheet.headless,
    totalRows: sheet.rows.length,
    sample: sheet.rows.slice(0, 8),
    guess: guessColumns(sheet),
  }, 'Sheet read');
}));

// POST / — create the draft (file + config JSON). Returns the campaign and the rows that were left out.
adminCampaignsRouter.post('/', write, upload.single('file'), ah(async (req, res) => {
  const sheet = readUpload(req, res);
  if (!sheet) return;
  let config: unknown;
  try { config = JSON.parse(String(req.body?.config ?? '')); } catch { return fail(res, 400, 'The campaign settings were not sent.'); }
  const checked = validateCampaign(config as Record<string, unknown>, sheet.columns.length);
  if (!checked.ok) return res.status(400).json({ success: false, message: 'Some settings need fixing.', error: 'Some settings need fixing.', errors: checked.errors });
  const s = checked.settings;
  const built = buildRecipients(sheet, s.mapping);
  if (!built.recipients.length) return fail(res, 400, 'No row in this file has a valid mobile number and all the values the message needs.');

  const campaign = await prisma.waCampaign.create({
    data: {
      name: s.name, description: s.description, templateName: s.templateName, language: s.language, category: s.category, templateBody: s.templateBody,
      variableCount: s.variableCount, intervalSeconds: s.intervalSeconds, concurrency: s.concurrency, respectCallingHours: s.respectCallingHours,
      fileName: req.file?.originalname?.slice(0, 200) ?? null, totalCount: built.recipients.length, createdBy: req.admin?.email ?? null,
    },
  });
  const saved = await saveRecipients(campaign.id, built.recipients);
  return created(res, {
    campaign: view(campaign, await campaignCounts(campaign.id)),
    leftOut: built.issues.length,
    issues: built.issues.slice(0, 200),
    doNotContact: saved.skipped,
  }, 'Campaign saved as a draft');
}));

// GET / — the list.
adminCampaignsRouter.get('/', ah(async (req, res) => {
  const { page, pageSize, skip } = pageParams(req.query as Record<string, unknown>, 20);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
  const where = status ? { status } : {};
  const [rows, total] = await Promise.all([
    prisma.waCampaign.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: pageSize }),
    prisma.waCampaign.count({ where }),
  ]);
  const counts = await countsForCampaigns(rows.map((r) => r.id));
  return ok(res, { items: rows.map((r) => view(r, counts.get(r.id)!)), sendingReady: await whatsappConfigured() }, 'Campaigns', paginate(page, pageSize, total));
}));

// GET /:id — one campaign.
adminCampaignsRouter.get('/:id', ah(async (req, res) => {
  const c = await prisma.waCampaign.findUnique({ where: { id: req.params.id } });
  if (!c) return fail(res, 404, 'Campaign not found');
  const [counts, delivery, first] = await Promise.all([
    campaignCounts(c.id),
    deliveryCounts(c.id),
    prisma.waCampaignRecipient.findFirst({ where: { campaignId: c.id }, orderBy: { rowNumber: 'asc' }, select: { name: true, phone: true, variables: true } }),
  ]);
  return ok(res, { ...view(c, counts), delivery, firstRecipient: first, sendingReady: await whatsappConfigured() }, 'Campaign');
}));

// GET /:id/recipients — the people.
adminCampaignsRouter.get('/:id/recipients', ah(async (req, res) => {
  const { page, pageSize, skip } = pageParams(req.query as Record<string, unknown>, 50);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const digits = search.replace(/\D/g, '');
  const where = {
    campaignId: req.params.id,
    ...(status ? { status } : {}),
    ...(search ? { OR: [...(digits ? [{ phone: { contains: digits } }] : []), { name: { contains: search, mode: 'insensitive' as const } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.waCampaignRecipient.findMany({ where, orderBy: { rowNumber: 'asc' }, skip, take: pageSize }),
    prisma.waCampaignRecipient.count({ where }),
  ]);
  // What WhatsApp said afterwards, for the rows on this page.
  const ids = rows.map((r) => r.messageId).filter((v): v is string => !!v);
  const reports = ids.length
    ? await prisma.messageDelivery.findMany({ where: { providerRef: { in: ids } }, select: { providerRef: true, status: true, failureCode: true, failureReason: true, deliveredAt: true, readAt: true } })
    : [];
  const byRef = new Map(reports.map((d) => [d.providerRef, d]));
  return ok(res, rows.map((r) => ({ ...r, delivery: r.messageId ? byRef.get(r.messageId) ?? null : null })), 'Recipients', paginate(page, pageSize, total));
}));

/** Load a campaign and check the action is allowed in its state, or answer. */
async function loadFor(action: CampaignAction, id: string, res: Parameters<typeof fail>[0]) {
  const c = await prisma.waCampaign.findUnique({ where: { id } });
  if (!c) { fail(res, 404, 'Campaign not found'); return null; }
  if (!canDo(action, c.status)) { fail(res, 409, `A campaign that is ${c.status} cannot do that.`); return null; }
  return c;
}

// PATCH /:id — pace and calling hours.
adminCampaignsRouter.patch('/:id', write, ah(async (req, res) => {
  const c = await loadFor('edit_pace', req.params.id, res);
  if (!c) return;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const intervalSeconds = b.intervalSeconds ?? c.intervalSeconds;
  const concurrency = b.concurrency ?? c.concurrency;
  const errors = paceProblem(intervalSeconds, concurrency);
  if (Object.keys(errors).length) return res.status(400).json({ success: false, message: Object.values(errors)[0], error: Object.values(errors)[0], errors });
  const updated = await prisma.waCampaign.update({
    where: { id: c.id },
    data: {
      intervalSeconds: Number(intervalSeconds), concurrency: Number(concurrency),
      ...(typeof b.respectCallingHours === 'boolean' ? { respectCallingHours: b.respectCallingHours } : {}),
    },
  });
  return ok(res, view(updated, await campaignCounts(c.id)), 'Saved');
}));

// POST /:id/test — one real message to a number the admin types, with the first person's values.
adminCampaignsRouter.post('/:id/test', write, ah(async (req, res) => {
  const c = await prisma.waCampaign.findUnique({ where: { id: req.params.id } });
  if (!c) return fail(res, 404, 'Campaign not found');
  const phone = campaignPhone((req.body as Record<string, unknown>)?.phone);
  if (!phone) return fail(res, 400, 'Type a valid 10-digit mobile number for the test.');
  const first = await prisma.waCampaignRecipient.findFirst({ where: { campaignId: c.id }, orderBy: { rowNumber: 'asc' }, select: { variables: true } });
  const placeholders = Array.isArray(first?.variables) ? (first!.variables as unknown[]).map((v) => String(v ?? '')) : [];
  const r = await sendWhatsAppTemplate({
    phone, templateName: c.templateName, language: c.language, placeholders,
    ...(c.category ? { category: c.category } : {}),
    referenceId: `wactest:${c.id}:${Date.now()}`,
    track: { kind: 'test', trigger: { by: `Campaign test: ${c.name} (${req.admin?.email ?? 'admin'})` } },
  });
  if (!r.ok) return fail(res, 502, `WhatsApp did not accept the test. ${r.error || r.providerStatus || `Provider answered ${r.status}`}`);
  return ok(res, { messageId: r.messageId ?? null, phone }, 'Test sent');
}));

// POST /:id/start — now, or at a set time.
adminCampaignsRouter.post('/:id/start', write, ah(async (req, res) => {
  const raw = (req.body as Record<string, unknown>)?.scheduledAt;
  const c = await loadFor(raw ? 'schedule' : 'start', req.params.id, res);
  if (!c) return;
  if (!(await whatsappConfigured())) return fail(res, 409, 'WhatsApp sending is not set up on this server (Admin → Configs → WhatsApp (Vox) → Connection).');
  const counts = await campaignCounts(c.id);
  if (counts.pending === 0) return fail(res, 409, 'Nobody on this list is waiting for a message.');
  const now = new Date();
  if (raw) {
    const at = new Date(String(raw));
    const problem = scheduleProblem(at, now);
    if (problem) return fail(res, 400, problem);
    const updated = await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'scheduled', scheduledAt: at, pausedReason: null } });
    return ok(res, view(updated, counts), 'Campaign scheduled');
  }
  const updated = await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'running', startedAt: now, scheduledAt: null, nextSendAt: now, pausedReason: null } });
  void waCampaignTick().catch(() => undefined); // the first message goes now, not at the next tick
  return ok(res, view(updated, counts), 'Campaign started');
}));

adminCampaignsRouter.post('/:id/pause', write, ah(async (req, res) => {
  const c = await loadFor('pause', req.params.id, res);
  if (!c) return;
  const updated = await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'paused', pausedReason: null } });
  return ok(res, view(updated, await campaignCounts(c.id)), 'Campaign paused');
}));

adminCampaignsRouter.post('/:id/resume', write, ah(async (req, res) => {
  const c = await loadFor('resume', req.params.id, res);
  if (!c) return;
  const counts = await campaignCounts(c.id);
  if (counts.pending === 0) return fail(res, 409, 'Nobody on this list is waiting for a message.');
  const now = new Date();
  // A campaign paused before its scheduled time goes back to waiting for that time.
  const stillScheduled = !c.startedAt && c.scheduledAt && c.scheduledAt.getTime() > now.getTime();
  const updated = await prisma.waCampaign.update({
    where: { id: c.id },
    data: stillScheduled ? { status: 'scheduled', pausedReason: null } : { status: 'running', startedAt: c.startedAt ?? now, nextSendAt: now, pausedReason: null },
  });
  if (!stillScheduled) void waCampaignTick().catch(() => undefined);
  return ok(res, view(updated, counts), stillScheduled ? 'Campaign scheduled again' : 'Campaign resumed');
}));

adminCampaignsRouter.post('/:id/cancel', write, ah(async (req, res) => {
  const c = await loadFor('cancel', req.params.id, res);
  if (!c) return;
  const updated = await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'cancelled', nextSendAt: null, completedAt: new Date() } });
  // People who were still waiting will not be messaged.
  await prisma.waCampaignRecipient.updateMany({ where: { campaignId: c.id, status: 'pending' }, data: { status: 'skipped', error: 'Campaign cancelled before this message went' } });
  return ok(res, view(updated, await campaignCounts(c.id)), 'Campaign cancelled');
}));

// POST /:id/retry-failed — put the failed people back in the queue. The campaign is left paused: the admin resumes it.
adminCampaignsRouter.post('/:id/retry-failed', write, ah(async (req, res) => {
  const c = await loadFor('retry_failed', req.params.id, res);
  if (!c) return;
  const moved = await prisma.waCampaignRecipient.updateMany({ where: { campaignId: c.id, status: 'failed' }, data: { status: 'pending', error: null, messageId: null, attemptedAt: null } });
  if (moved.count === 0) return fail(res, 409, 'No failed messages to send again.');
  const updated = await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'paused', completedAt: null, pausedReason: `${moved.count} failed message(s) are back in the queue. Press Resume to send them.` } });
  return ok(res, view(updated, await campaignCounts(c.id)), `${moved.count} message(s) queued again`);
}));

adminCampaignsRouter.delete('/:id', write, ah(async (req, res) => {
  const c = await loadFor('delete', req.params.id, res);
  if (!c) return;
  await prisma.waCampaign.delete({ where: { id: c.id } });
  return ok(res, { id: c.id }, 'Campaign deleted');
}));
