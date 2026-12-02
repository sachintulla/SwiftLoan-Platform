import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ah } from '../middleware/error.js';
import { ok, created, fail } from '../lib/http.js';
import { trackJourney, JOURNEY_EVENTS } from '../lib/journey.js';
import { journeyNameFor } from '../lib/appEventMap.js';
import { handleAppNudge } from '../lib/appNudge.js';
import { verifyAccess } from '../lib/jwt.js';
import { scoped } from '../lib/log.js';

const log = scoped('tracking');

// Tracking endpoints. The mobile app calls these fire-and-forget, so they must be
// cheap, tolerant of missing fields, and never throw back something the app would
// surface. Activity is only RECORDED for a signed-in user (valid Bearer token):
// without one the call is acknowledged but nothing is saved. The one exception is
// /install, which is install attribution rather than user activity.
export const trackingRouter = Router();

/**
 * Best-effort: pull userId from a user JWT if one was attached, else null.
 *
 * This used to `require('../lib/jwt.js')` lazily. This file is ESM, so `require`
 * is not defined and the call threw on EVERY request — silently, because the
 * catch returned null. The result: every tracking row ever written
 * (sessions, events, onboarding steps, loan steps, installs) recorded
 * `userId: null`, so none of it could be attributed to a person, and the funnel
 * promotion below could never run.
 *
 * A static import is correct here — jwt.js imports nothing from this module, so
 * the cycle the lazy require was avoiding does not exist.
 */
function softUserId(req: { headers: Record<string, unknown> }): string | null {
  const header = String(req.headers['authorization'] || '');
  if (!header.startsWith('Bearer ')) return null;
  try {
    return (verifyAccess(header.slice(7)) as { sub?: string }).sub ?? null;
  } catch {
    // An expired or malformed token is a normal anonymous case, not an error.
    return null;
  }
}

/**
 * The userId columns written here are real foreign keys to User since 2026-12-02. A login token outlives an account that
 * was deleted a moment ago, so a write can be refused for an id that no longer exists (P2003): such a call is skipped,
 * never answered with a 500.
 */
const isMissingReference = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003';

/** An id that names an existing account, else null (an install's user_id comes from the request body). */
async function existingUserId(id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !id) return null;
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } }).catch(() => null);
  return user?.id ?? null;
}

/** Acknowledge a tracking call that was deliberately not stored (nobody signed in). */
const notRecorded = (res: Parameters<typeof ok>[0], what: string) =>
  ok(res, { skipped: 'not_signed_in' }, `${what} not recorded — user is not signed in`);

// POST /api/track/session/start  { device_info }
trackingRouter.post('/session/start', ah(async (req, res) => {
  const userId = softUserId(req);
  if (!userId) return notRecorded(res, 'Session');
  let session: { id: string };
  try {
    session = await prisma.session.create({
      data: { userId, deviceInfo: req.body?.device_info ?? req.body?.deviceInfo ?? undefined },
    });
  } catch (e) {
    if (isMissingReference(e)) return notRecorded(res, 'Session');
    throw e;
  }
  return created(res, { session_id: session.id }, 'Session started');
}));

// POST /api/track/session/end  { session_id, pages_visited }
trackingRouter.post('/session/end', ah(async (req, res) => {
  const sessionId = req.body?.session_id ?? req.body?.sessionId;
  if (!sessionId) return fail(res, 400, 'session_id required');
  const existing = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!existing) return fail(res, 404, 'Session not found');
  const endedAt = new Date();
  const durationSec = Math.max(0, Math.round((endedAt.getTime() - existing.startedAt.getTime()) / 1000));
  const session = await prisma.session.update({
    where: { id: sessionId },
    data: {
      endedAt,
      durationSec,
      pagesVisited: Number(req.body?.pages_visited ?? req.body?.pagesVisited ?? existing.pagesVisited) || existing.pagesVisited,
    },
  });
  return ok(res, { session_id: session.id, durationSec }, 'Session ended');
}));

// POST /api/track/event  { event_type, event_name, screen, metadata?, session_id? }
trackingRouter.post('/event', ah(async (req, res) => {
  const b = req.body ?? {};
  const eventName = b.event_name ?? b.eventName;
  if (!eventName) return fail(res, 400, 'event_name required');
  const userId = softUserId(req);
  if (!userId) return notRecorded(res, 'Event');
  const data = {
    sessionId: b.session_id ?? b.sessionId ?? null,
    userId,
    eventType: b.event_type ?? b.eventType ?? 'action',
    eventName,
    screen: b.screen ?? null,
    metadata: b.metadata ?? undefined,
  };
  // Resilience: the client may send a session_id that no longer exists (e.g. the
  // DB was reset while the app still holds an old id) — that FK violation must
  // not 500 an analytics call. Retry once with a null session, and if the write
  // still fails, degrade to a no-op rather than throwing.
  let event: { id: string; sessionId: string | null; eventType: string } | null = null;
  try {
    event = await prisma.activityEvent.create({ data });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
      event = await prisma.activityEvent.create({ data: { ...data, sessionId: null } }).catch(() => null);
    } else {
      log.error('activity event write failed', { eventName, error: String(e) });
    }
  }
  if (!event) return created(res, { event_id: null }, 'Event skipped');
  // Keep the session's page counter roughly current for navigation events.
  if (event.sessionId && (event.eventType === 'navigation')) {
    await prisma.session.update({ where: { id: event.sessionId }, data: { pagesVisited: { increment: 1 } } }).catch(() => {});
  }

  // WS11 — promote real funnel steps to canonical journey events.
  //
  // Until now this endpoint wrote only an ActivityEvent, so the admin funnel, the
  // stage progression and every stall rule saw nothing from the app. One write
  // here feeds all three, plus the Upshot mirror inside recordJourneyEvent.
  //
  // Identity comes from the authenticated session (`softUserId`), never from the
  // body: /api/track/* is public, so trusting a client-supplied user_id would let
  // anyone advance another person's funnel — and a fabricated
  // `eligibility_completed` silences the very rule meant to catch a drop-off.
  const journeyName = journeyNameFor(String(eventName));
  // The app fires `application_submitted` when its status screen opens, which people reach without applying. It only counts as a
  // journey step for someone who really has a lender application; otherwise it moved them to "Application submitted / KYC done"
  // and the voice agent's briefing contradicted itself (2026-11-04).
  const fakeSubmit = journeyName === JOURNEY_EVENTS.APPLICATION_SUBMITTED && !!userId
    && !(await prisma.lenderApplication.findFirst({ where: { application: { userId } }, select: { id: true } }).catch(() => null));
  if (journeyName && userId && !fakeSubmit) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }).catch(() => null);
    if (user?.phone) {
      // Fire-and-forget: analytics must never fail on a journey write.
      trackJourney(
        { phone: user.phone, userId, source: 'app' },
        {
          channel: 'app',
          name: journeyName,
          screen: b.screen ?? null,
          metadata: { via: 'app_telemetry', appEvent: eventName },
          // The ActivityEvent above already is the telemetry — do not write a second.
          mirrorTelemetry: false,
        },
      ).catch((e) => log.error('journey promotion failed', { userId, eventName, error: String(e) }));
    }
  }

  // Proactive-help nudge from the app (user stalled): raise an admin alert and,
  // for actionable stalls, expedite an outbound follow-up (callback/SMS).
  // Fire-and-forget — analytics must never fail the request.
  if (event.eventType === 'nudge' && userId) {
    const label = typeof (b.metadata as any)?.label === 'string' ? (b.metadata as any).label : undefined;
    handleAppNudge(userId, String(eventName), b.screen ?? null, label)
      .catch((e) => log.error('app nudge follow-up threw', { userId, error: String(e) }));
  }

  return created(res, { event_id: event.id }, 'Event recorded');
}));

// POST /api/track/onboarding/step  { step_number, step_name, status, time_spent_seconds, session_id? }
trackingRouter.post('/onboarding/step', ah(async (req, res) => {
  const b = req.body ?? {};
  const stepName = b.step_name ?? b.stepName;
  if (stepName == null) return fail(res, 400, 'step_name required');
  const userId = softUserId(req);
  if (!userId) return notRecorded(res, 'Onboarding step');
  const ofData = {
    userId,
    sessionId: b.session_id ?? b.sessionId ?? null,
    stepNumber: Number(b.step_number ?? b.stepNumber ?? 0) || 0,
    stepName,
    status: b.status ?? 'started',
    timeSpentSec: Number(b.time_spent_seconds ?? b.timeSpentSeconds ?? 0) || 0,
  };
  // Same resilience as /event: a stale/unknown session_id must not 500.
  let row: { id: string } | null = null;
  try {
    row = await prisma.onboardingFunnel.create({ data: ofData });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
      row = await prisma.onboardingFunnel.create({ data: { ...ofData, sessionId: null } }).catch(() => null);
    } else {
      log.error('onboarding step write failed', { stepName, error: String(e) });
    }
  }
  if (!row) return created(res, { id: null }, 'Onboarding step skipped');
  return created(res, { id: row.id }, 'Onboarding step recorded');
}));

// POST /api/track/loan/step  { loan_id, step_name, status, time_spent_seconds, hold_reason? }
// Recorded as an activity event tagged to the loan (no schema change to Loan).
trackingRouter.post('/loan/step', ah(async (req, res) => {
  const b = req.body ?? {};
  const stepName = b.step_name ?? b.stepName;
  if (!stepName) return fail(res, 400, 'step_name required');
  const userId = softUserId(req);
  if (!userId) return notRecorded(res, 'Loan step');
  const event = await prisma.activityEvent.create({
    data: {
      userId,
      eventType: 'funnel',
      eventName: `loan_${stepName}`,
      screen: b.screen ?? null,
      metadata: {
        loan_id: b.loan_id ?? b.loanId ?? null,
        step_name: stepName,
        status: b.status ?? 'started',
        time_spent_seconds: Number(b.time_spent_seconds ?? b.timeSpentSeconds ?? 0) || 0,
        hold_reason: b.hold_reason ?? b.holdReason ?? null,
      },
    },
  }).catch((e) => {
    if (isMissingReference(e)) return null;
    throw e;
  });
  if (!event) return notRecorded(res, 'Loan step');
  return created(res, { event_id: event.id }, 'Loan step recorded');
}));

// POST /api/track/install  { platform, source?, campaign_id?, referrer?, context_token?, session_id? }
// WS5: nothing wrote AppDownload before this, so install attribution had no
// data at all. When the install carries a WS3 context token we can resolve the
// person's phone from the Lead and attach the install to their
// journey immediately; otherwise it is recorded anonymously and gets attributed
// retroactively at OTP verify (auth.routes.ts), which links phone -> Customer.
trackingRouter.post('/install', ah(async (req, res) => {
  const b = req.body ?? {};
  const platform = String(b.platform ?? '').toLowerCase();
  if (!platform) return fail(res, 400, 'platform required');

  const contextToken = b.context_token ?? b.contextToken ?? null;
  const ctx = contextToken
    ? await prisma.lead.findUnique({ where: { token: String(contextToken).toUpperCase() } })
    : null;

  const userId = await existingUserId(softUserId(req) ?? b.user_id ?? null);

  const download = await prisma.appDownload.create({
    data: {
      platform,
      source: b.source ?? (ctx ? ctx.source : 'organic'),
      campaignId: b.campaign_id ?? b.campaignId ?? null,
      referrer: b.referrer ?? null,
      matchedUserId: userId,
      contextLoaded: !!ctx,
      installedAt: new Date(),
    },
  });

  // Only resolvable when we already know who this is (context token or an
  // authenticated session); a cold organic install is anonymous by definition.
  if (ctx?.phone || userId) {
    trackJourney(
      {
        phone: ctx?.phone ?? null,
        userId,
        name: ctx?.name ?? null,
        city: ctx?.city ?? null,
        source: b.campaign_id ? 'campaign' : ctx ? 'website' : 'app',
        campaignId: b.campaign_id ?? b.campaignId ?? null,
        referrer: b.referrer ?? null,
      },
      {
        channel: 'app',
        name: JOURNEY_EVENTS.APP_INSTALLED,
        metadata: { platform, contextLoaded: !!ctx, downloadId: download.id },
      },
    ).catch(() => {});
  }

  log.info('app install recorded', { platform, source: download.source, contextLoaded: !!ctx, phone: ctx?.phone ?? null });
  return created(res, { download_id: download.id, context_loaded: !!ctx }, 'Install recorded');
}));
