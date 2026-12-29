import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { notFound, errorHandler } from './middleware/error.js';
import { prisma } from './lib/prisma.js';
import { debugHttpLog } from './lib/debugHttpLog.js';
import { apiLogMiddleware } from './lib/apiLog.js';
import { logsRouter } from './modules/logs.routes.js';

import { authRouter } from './modules/auth.routes.js';
import { usersRouter } from './modules/users.routes.js';
import { emailVerifyRouter } from './modules/emailVerify.routes.js';
import { applicationsRouter } from './modules/applications.routes.js';
import { kycRouter } from './modules/kyc.routes.js';
import { loansRouter } from './modules/loans.routes.js';
import { catalogRouter } from './modules/catalog.routes.js';
import { toolsRouter } from './modules/tools.routes.js';
import { supportRouter } from './modules/support.routes.js';
import { trackingRouter } from './modules/tracking.routes.js';
import { adminRouter } from './modules/admin.routes.js';
import { adminRevasureMisRouter } from './modules/adminRevasureMis.routes.js';
import { adminAuthRouter } from './modules/adminAuth.routes.js';
import { contextRouter, contextLookupRouter, contextSaveRouter } from './modules/context.routes.js';
import { configRouter } from './modules/config.routes.js';
import { cardRouter } from './modules/card.routes.js';
import { adminCardRouter } from './modules/adminCard.routes.js';
import { downloadsRouter } from './modules/downloads.routes.js';
import { prequalifyingRouter } from './modules/prequalifying.routes.js';
import { customersRouter } from './modules/customers.routes.js';
import { integrationsRouter } from './modules/integrations.routes.js';
import { apiKeysRouter } from './modules/apiKeys.routes.js';
import { callsRouter } from './modules/calls.routes.js';
import { whatsappRouter } from './modules/whatsapp.routes.js';
import { adminMessagesRouter } from './modules/adminMessages.routes.js';
import { adminAlertsRouter } from './modules/adminAlerts.routes.js';
import { adminEmailRouter } from './modules/adminEmail.routes.js';
import { adminTimingsRouter } from './modules/adminTimings.routes.js';
import { adminTestNumbersRouter } from './modules/adminTestNumbers.routes.js';
import { adminDeletedAccountsRouter } from './modules/adminDeletedAccounts.routes.js';
import { whatsappStatusRouter } from './modules/whatsappStatus.routes.js';
import { agentsRouter } from './modules/agents.routes.js';
import { stallRulesRouter } from './modules/stallRules.routes.js';
import { stageOutreachRouter } from './modules/stageOutreach.routes.js';
import { adminOpsRouter } from './modules/adminOps.routes.js';
import { adminListActionsRouter } from './modules/adminListActions.routes.js';
import { adminSupportRouter } from './modules/adminSupport.routes.js';
import { dlRouter, attributionRouter } from './modules/referral.routes.js';
import { voiceRouter } from './modules/voice.routes.js';
import { slackBotRouter } from './modules/slackBot.routes.js';
import { conversationsRouter } from './modules/conversations.routes.js';
import { notifyRouter } from './modules/notify.routes.js';
import { upshotTriggerRouter } from './modules/upshotTrigger.routes.js';
import { adminConversationsRouter } from './modules/adminConversations.routes.js';
import { webhooksRouter } from './modules/webhooks.routes.js';
import { aurixWebhookRouter } from './modules/aurixWebhook.routes.js';
import { yubiWebhookRouter } from './modules/yubiWebhook.routes.js';
import { websiteRouter } from './modules/website.routes.js';
import { websiteAuthRouter } from './modules/websiteAuth.routes.js';
import { websiteActivityRouter } from './modules/websiteActivity.routes.js';
import { journeyRouter } from './modules/journey.routes.js';
import { metaRouter } from './modules/meta.routes.js';
import { adminOutreachRouter } from './modules/adminOutreach.routes.js';
import { adminInstallsRouter } from './modules/adminInstalls.routes.js';
import { adminCostsRouter } from './modules/adminCosts.routes.js';
import { adminAnalyticsRouter } from './modules/adminAnalytics.routes.js';
import { adminCampaignsRouter } from './modules/adminCampaigns.routes.js';
import { adminNotificationCenterRouter } from './modules/adminNotificationCenter.routes.js';
import { adminApiErrorsRouter } from './modules/adminApiErrors.routes.js';

export function createApp() {
  const app = express();

  // The deployed box sits behind one nginx reverse proxy (Via: ... in every
  // response). Without this, Express won't trust X-Forwarded-For at all, so
  // req.ip falls back to the proxy's own socket address for every request —
  // meaning every rate limiter below pools ALL traffic (real Ello calls,
  // manual testing, anyone) into one shared bucket regardless of real origin.
  // Confirmed live: ERR_ERL_UNEXPECTED_X_FORWARDED_FOR spamming the log, and
  // a real user's second call in the same minute as unrelated testing traffic
  // got wrongly 429'd on get_user_context — trust exactly 1 hop (this one
  // proxy), not `true` (unlimited hops — spoofable if this box is ever put
  // behind more than one proxy without revisiting this).
  app.set('trust proxy', 1);

  app.use(helmet());
  // `credentials: true` + reflecting the request's own origin (rather than '*')
  // is required for the website's httpOnly session cookie (websiteAuth.routes.ts)
  // to flow on a cross-port/cross-subdomain fetch with `credentials: 'include'`.
  // Every existing caller that doesn't send credentials is unaffected.
  app.use(cors({ origin: true, credentials: true }));
  // Capture the raw body so webhook signature checks (e.g. Knight Fintech's
  // X-KF-Signature = base64(sha256(shared_secret + raw_body))) can recompute it.
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
  app.use(cookieParser());
  // Access logging (method, path, status, timing) for EVERY request, in every
  // environment. This used to be gated to non-prod only — meaning the
  // deployed dev/prod boxes had no request-level log at all, only whatever a
  // handler happened to console.log itself. 'combined' in prod (no ANSI
  // colour codes, which read as garbage in a redirected log file); 'dev' is
  // fine locally where a terminal renders them.
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
  // Opt-in full request/response body logging — see debugHttpLog.ts for why
  // this is off unless DEBUG_HTTP_LOGS=true is explicitly set.
  if (env.debugHttpLogs) app.use(debugHttpLog());
  // Persist every inbound request/response to the ApiLog table (24h retention)
  // for the internal /logs page. Redacted + fire-and-forget — see lib/apiLog.ts.
  app.use(apiLogMiddleware());

  // ── Rate limiting ──
  // Previously only the two auth routes were throttled, which left every public
  // endpoint open: /api/track/* could be flooded, and /api/context/create could
  // be scripted to create unlimited leads — each of which now triggers an
  // automatic outbound call, i.e. a real telephony bill and calls to real
  // people. These buckets are sized per-route by blast radius.
  const limiter = (windowMs: number, max: number, message: string, skip?: (req: express.Request) => boolean) =>
    rateLimit({
      windowMs,
      max,
      ...(skip ? { skip } : {}),
      standardHeaders: true,
      legacyHeaders: false,
      message: { success: false, data: null, message, error: message },
    });

  const authLimiter = limiter(60_000, 30, 'Too many attempts, try again shortly');
  // Strictest: every accepted request can cost money.
  const leadLimiter = limiter(60_000, 5, 'Too many submissions, please wait a minute');
  // High volume by design, but bounded.
  const trackLimiter = limiter(60_000, 300, 'Too many tracking events');
  const webhookLimiter = limiter(60_000, 240, 'Too many webhook posts');
  // WhatsApp delivery reports come in bursts: up to 1,000 sends a minute (limits.whatsappPerMinute), several reports each, and Vox
  // sends every report twice. At 240 a minute the 7 AM batch had 802 reports refused (and lost) on 23 Nov 2026. The route checks its
  // own key, so a high ceiling is safe.
  const whatsappStatusLimiter = limiter(60_000, 12_000, 'Too many WhatsApp status posts');
  // Catch-all floor for everything else. It counts per IP and every WhatsApp report comes from the gateway's servers, so it would
  // cap those at 600 a minute whatever their own limit says: the WhatsApp status webhook has its own limit (above) instead.
  const globalLimiter = limiter(60_000, 600, 'Too many requests', (req) => req.path.startsWith('/webhooks/whatsapp'));

  app.use('/api', globalLimiter);

  // Liveness: "is the process up". Deliberately cheap and dependency-free — a
  // load balancer must not restart a healthy API because the database blipped.
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', service: 'swiftloan-api', time: new Date().toISOString() }));

  // Readiness: "can this instance actually serve traffic". Checks the database,
  // because /api/health returning ok with a dead DB meant a broken instance
  // stayed in the load-balancer pool.
  app.get('/api/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return res.json({ status: 'ready', db: 'up', time: new Date().toISOString() });
    } catch (e) {
      return res.status(503).json({
        status: 'not-ready',
        db: 'down',
        error: (e as Error)?.message ?? 'database unreachable',
      });
    }
  });

  app.use('/api/auth', authLimiter, authRouter);
  app.use('/api/users/me/email', emailVerifyRouter); // optional email verification (a code by email)
  app.use('/api/users', usersRouter);
  app.use('/api/applications', applicationsRouter);
  app.use('/api/kyc', kycRouter);
  app.use('/api/loans', loansRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/tools', toolsRouter);
  app.use('/api/support', supportRouter);

  // ── WS4: activity tracking + admin dashboard (additive) ──
  app.use('/api/track', trackLimiter, trackingRouter);
  // ── Install attribution ──
  // /claim is public (no account yet) and writes a row per call, so it shares the tracking bucket.
  // Returns a phone number and first name for a link's reference ID, so far stricter than the other tracking routes.
  app.use('/api/attribution/resume', limiter(60_000, 20, 'Too many attempts, try again shortly'));
  app.use('/api/attribution', trackLimiter, attributionRouter);
  // Website Meta Conversions API relay (consent-gated, small event allow-list).
  app.use('/api/meta', limiter(60_000, 60, 'Too many events'), metaRouter);
  app.use('/api/admin/auth', authLimiter, adminAuthRouter);
  // ── WS5: outbound calling + provider webhooks ──
  // Mounted before the catch-all adminRouter so its requireAdmin/404 does not
  // swallow these paths.
  app.use('/api/admin/calls', callsRouter);
  app.use('/api/admin/whatsapp', whatsappRouter);
  app.use('/api/admin/messages', adminMessagesRouter); // delivery status of outbound WhatsApp/SMS
  app.use('/api/admin/alerts', adminAlertsRouter); // everything sent to customers (WhatsApp, SMS, push, calls) as one list
  app.use('/api/admin/email', adminEmailRouter); // emails our team writes to a customer (verified addresses only)
  app.use('/api/admin/api-errors', adminApiErrorsRouter); // failed API/webhook calls (ApiLog), with payloads
  app.use('/api/admin/timings', adminTimingsRouter); // every admin-editable timing and limit
  app.use('/api/admin/deleted-accounts', adminDeletedAccountsRouter); // sealed copies of deleted accounts (super admins only)
  app.use('/api/admin/test-numbers', adminTestNumbersRouter); // numbers that may sign in with the shared test code
  app.use('/api/admin/agents', agentsRouter);
  app.use('/api/admin/stall-rules', stallRulesRouter);
  app.use('/api/admin/stage-outreach', stageOutreachRouter);
  app.use('/api/admin/ops', adminOpsRouter);
  app.use('/api/admin/list-actions', adminListActionsRouter); // CSV export of the Loans, Revasure and Yubi lists
  app.use('/api/admin/revasure/mis', adminRevasureMisRouter); // Revasure MIS status-sheet upload (preview/apply/history)
  app.use('/api/admin/support', adminSupportRouter);
  app.use('/api/admin/conversations', adminConversationsRouter);
  app.use('/api/admin/customers', customersRouter);
  app.use('/api/admin/integrations', integrationsRouter);
  app.use('/api/admin/api-keys', apiKeysRouter);
  // PUBLIC — the marketing site has no login. Rate-limited because each call
  // starts a billable Ello session.
  app.use('/api/voice', limiter(60_000, 20, 'Too many voice session requests'), voiceRouter);
  // WS10 — agent-facing conversation memory. Secret-authenticated (see the module).
  app.use('/api/conversations', limiter(60_000, 120, 'Too many conversation API requests'), conversationsRouter);
  // Channel-agnostic transactional notify (SMS/WhatsApp) to one customer.
  // Dual-auth (admin JWT or x-api-key) — used by the dashboard and by Ello post-call.
  app.use('/api/notify', limiter(60_000, 60, 'Too many notify requests'), notifyRouter);
  // PUBLIC — an Upshot journey posts here to place a call. Every guard
  // (calling hours, cooldown, do-not-call) is enforced server-side.
  app.use('/api/webhooks/whatsapp', whatsappStatusLimiter, whatsappStatusRouter); // PUBLIC — the WhatsApp gateway posts delivery status here
  app.use('/api/webhooks/upshot', webhookLimiter, upshotTriggerRouter);
  app.use('/api/webhooks/aurix', webhookLimiter, aurixWebhookRouter); // PUBLIC — Aurix/KFT posts loan status here
  app.use('/api/webhooks/kft', webhookLimiter, aurixWebhookRouter); // PUBLIC — alias for the KFT journey contract
  app.use('/api/webhooks/yubi', webhookLimiter, yubiWebhookRouter); // PUBLIC — Yubi/YMPL posts referral status here
  app.use('/api/webhooks', webhookLimiter, webhooksRouter); // PUBLIC — Ello posts here
  app.use('/api/slack', webhookLimiter, slackBotRouter); // PUBLIC — Slack Events API posts here (signature-verified)

  app.use('/api/admin/analytics', adminAnalyticsRouter); // Analytics: lead quality for the marketing team (bands and counts only)
  app.use('/api/admin/costs', adminCostsRouter); // Cost analysis (Meta ads today): read-only copy kept by the meta-ads-sync job
  app.use('/api/admin/wa-campaigns', adminCampaignsRouter); // WhatsApp campaigns: upload a list, pick a template, pace, schedule (job wa-campaign sends)
  app.use('/api/admin/card', adminCardRouter); // Credit card offer + card referral programme (referrals, card status sheet, reward payouts)
  app.use('/api/admin/installs', adminInstallsRouter); // App Downloads: installs with the context that travelled with the link
  app.use('/api/admin/notification-center', adminNotificationCenterRouter); // Notifications page: filters, counts, scoped mark-as-read
  app.use('/api/admin/outreach', adminOutreachRouter); // Manual WhatsApp, SMS and push from the customer page
  app.use('/api/admin', adminRouter);

  // ── WS3: context handoff + app-download landing pages ──
  // /lookup and /save mounted separately, BEFORE the general /api/context
  // line, so they get their own agent-facing-tool-sized limit instead of
  // falling through to leadLimiter's 5/min (correctly strict for /create, far
  // too strict for a tool Ello calls on every call — see contextLookupRouter's
  // own comment in context.routes.ts).
  app.use('/api/context/lookup', limiter(60_000, 120, 'Too many context lookup requests'), contextLookupRouter);
  app.use('/api/context/save', limiter(60_000, 120, 'Too many context save requests'), contextSaveRouter);
  app.use('/api/context', leadLimiter, contextRouter);
  // Credit card offer + card referral programme (app and website). /click and /offer are public; the rest needs a login.
  app.use('/api/card', limiter(60_000, 120, 'Too many requests, try again shortly'), cardRouter);
  app.use('/api/config', configRouter); // PUBLIC — app fetches admin-tuned config

  // Internal API-traffic viewer (last 24h of app↔API and API↔Aurix). Mounted
  // at both /logs and /api/logs so it's reachable however the edge proxies it.
  // Optionally gated by LOGS_ACCESS_TOKEN (?key=…).
  app.use('/logs', logsRouter);
  app.use('/api/logs', logsRouter);
  // The website's OWN login (real User + a short, sliding session cookie) —
  // mounted before the lead-only /api/website line below so it isn't shadowed.
  // Distinct from /api/auth/otp/*: same login, shorter cookie-based session.
  app.use('/api/website/auth', authLimiter, websiteAuthRouter);
  // The website tab's activity ping (install-reminder idle clock). Its own, roomier bucket; before
  // the lead-only /api/website line below so it isn't shadowed.
  app.use('/api/website/activity', trackLimiter, websiteActivityRouter);
  // The signed-in app user's unfinished website visit (resume offer after login).
  app.use('/api/journey', journeyRouter);
  // PUBLIC — post-lead-capture phone verification (OTP) + callback consent for
  // the marketing site. Separate from /api/auth/otp/*: that flow creates a
  // User row and issues real app tokens, the wrong side effect here. Each
  // accepted OTP request can send a real SMS, so it shares the strictest bucket.
  app.use('/api/website', leadLimiter, websiteRouter);
  app.use('/', limiter(60_000, 60, 'Too many download requests'), dlRouter); // /dl?ref= shareable download link
  app.use('/', downloadsRouter); // /api/downloads/manifest + /d/:token landing pages
  app.use('/', prequalifyingRouter); // /api/prequalifying-offers + /api/admin/prequalifying-offers

  // Allow the admin dashboard (localhost:4001) to call this API in the browser.
  // (cors() above is permissive; this comment marks the intended consumer.)

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
