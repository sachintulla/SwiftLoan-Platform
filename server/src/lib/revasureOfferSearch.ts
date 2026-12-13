/**
 * Revasure (AryseFin) offers, fetched in the background and saved as our own Offer rows.
 *
 * How it works (found on Revasure staging, Dec 2026):
 *  1. Revasure's Create Lead (lib/revasureLead.ts) answers with an `offer_url`.
 *  2. Opening that page runs AryseFin's ONDC buyer app: it sends the customer's details to each
 *     ONDC lender and every lender's answer is stored on AryseFin's side (~30 s, the page shows a
 *     60-second wait). Nothing asks the lenders until the page is opened, so our server opens it
 *     in a headless Chrome (playwright-core + an INSTALLED Chrome; no browser is downloaded).
 *  3. `POST {api}/getFirstPageData` (form field `mobileNumber`) returns the stored answers; the
 *     priced ones (`on_select`) are parsed by lib/revasureOffers.ts and saved as Offer rows on the
 *     application, marked `offerType = revasure_ondc`, so the app and website show them in the
 *     same cards as Aurix offers. Apply opens AryseFin's page for that one lender.
 *
 * Runs after prequalify answered, never inside it, and never throws. The search state lives in
 * this process's memory (one API node): `GET /applications/:id` reports it so the screens keep
 * checking while it runs. After a restart the state is simply unknown ("off").
 *
 * Switches (env): REVASURE_OFFERS_ENABLED=false turns it off; REVASURE_OFFERS_API (default the
 * staging host https://uat.arysefin.com); REVASURE_BROWSER_PATH (default: Google Chrome on a Mac; `none` = no browser);
 * REVASURE_OFFERS_WAIT_SECONDS (how long the page is kept open, default 75);
 * REVASURE_OFFERS_MAX_BROWSERS (searches at once, default 2).
 */
import { existsSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { recordApiLog } from './apiLog.js';
import type { RevasureResult } from './revasureLead.js';
import { parseRevasureOffers, lendersSearched, revasureApplyUrl, REVASURE_OFFER_TYPE, type RevasureOffer } from './revasureOffers.js';

const log = scoped('revasure-offers');

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** Where an installed browser is looked for when REVASURE_BROWSER_PATH is not set: a Mac, then the server image (Alpine's Chromium). */
const KNOWN_BROWSERS = [MAC_CHROME, '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const POLL_MS = 5_000;
/** Analytics and ad trackers on AryseFin's page: blocked so our server never counts as a visitor. */
const TRACKERS = /googletagmanager|google-analytics|analytics\.google|doubleclick|googleadservices|google\.[a-z.]+\/(ccm|rmkt|pagead|ads)|facebook|bing\.com|clarity\.ms|openai\.com|\.on\.aws\/events|run\.app\/events/i;

export interface RevasureOffersConfig {
  enabled: boolean;
  apiBase: string;
  browserPath: string | null;
  waitMs: number;
  maxBrowsers: number;
}

export function revasureOffersConfig(): RevasureOffersConfig {
  const envPath = process.env.REVASURE_BROWSER_PATH;
  const browserPath = envPath === 'none' ? null : envPath || KNOWN_BROWSERS.find((b) => existsSync(b)) || null;
  const wait = Number(process.env.REVASURE_OFFERS_WAIT_SECONDS);
  const max = Number(process.env.REVASURE_OFFERS_MAX_BROWSERS);
  return {
    enabled: process.env.REVASURE_OFFERS_ENABLED !== 'false',
    apiBase: (process.env.REVASURE_OFFERS_API || 'https://uat.arysefin.com').replace(/\/+$/, ''),
    browserPath,
    waitMs: (Number.isFinite(wait) && wait >= 10 && wait <= 300 ? wait : 75) * 1000,
    maxBrowsers: Number.isFinite(max) && max >= 1 && max <= 10 ? Math.floor(max) : 2,
  };
}

/** searching = running now; done = offers saved; none = finished with no offer; off = not running here. */
export type RevasureSearchState = 'searching' | 'done' | 'none' | 'off';
export interface RevasureSearchStatus {
  state: RevasureSearchState;
  startedAt?: string;
  finishedAt?: string;
  offerCount?: number;
  lendersAsked?: number;
}

const searches = new Map<string, RevasureSearchStatus>();

/** What the screens are told about this application's Revasure search. */
export function revasureSearchStatus(applicationId: string): RevasureSearchStatus {
  return searches.get(applicationId) ?? { state: 'off' };
}

/** Test hook. */
export function _resetRevasureSearches(): void {
  searches.clear();
  running = 0;
  waiting.length = 0;
}

// ── At most N headless browsers at once; the rest wait their turn ──
let running = 0;
const waiting: Array<() => void> = [];
async function withBrowserSlot<T>(max: number, fn: () => Promise<T>): Promise<T> {
  if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try { return await fn(); } finally {
    running--;
    waiting.shift()?.();
  }
}

/** Whether a Create Lead outcome can lead to offers (a page to open exists). */
export function canSearch(result: RevasureResult | null | undefined): result is RevasureResult & { offerUrl: string } {
  return !!result?.offerUrl && ['success', 'duplicate', 'skipped'].includes(result.status);
}

/**
 * Start the background search for an application. Returns at once; never throws.
 * Called with the Create Lead outcome from prequalify.
 */
export function startRevasureOfferSearch(applicationId: string, userId: string, result: RevasureResult | null | undefined): void {
  const cfg = revasureOffersConfig();
  if (!cfg.enabled || !canSearch(result)) return;
  if (searches.get(applicationId)?.state === 'searching') return;
  searches.set(applicationId, { state: 'searching', startedAt: new Date().toISOString() });
  void runSearch(applicationId, userId, result.offerUrl, cfg).catch((e) => {
    log.warn('search threw', { applicationId, error: (e as Error).message });
    finish(applicationId, 0, 0);
  });
}

function finish(applicationId: string, offerCount: number, lendersAsked: number): void {
  const prev = searches.get(applicationId);
  searches.set(applicationId, {
    state: offerCount > 0 ? 'done' : 'none',
    startedAt: prev?.startedAt,
    finishedAt: new Date().toISOString(),
    offerCount,
    lendersAsked,
  });
}

/** POST getFirstPageData for a mobile number. Null on any failure (recorded in the API log). */
export async function fetchRevasureAnswers(cfg: RevasureOffersConfig, mobile: string): Promise<unknown[] | null> {
  const url = `${cfg.apiBase}/getFirstPageData`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let status = 0;
  let error: string | null = null;
  try {
    const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ mobileNumber: mobile }), signal: controller.signal });
    status = res.status;
    if (!res.ok) { error = `HTTP ${res.status}`; return null; }
    const body = await res.json().catch(() => null);
    return Array.isArray(body) ? body : [];
  } catch (e: any) {
    error = e?.name === 'AbortError' ? 'timed out after 15000ms' : (e?.message || 'network error');
    return null;
  } finally {
    clearTimeout(timer);
    // Only failures are kept by recordApiLog; the reply holds the customer's name and contact, so it is never passed.
    if (error) recordApiLog({ direction: 'outbound', source: 'swiftloan-api', target: 'revasure_offers', method: 'POST', url, status: status || null, durationMs: Date.now() - startedAt, error });
  }
}

async function runSearch(applicationId: string, userId: string, offerUrl: string, cfg: RevasureOffersConfig): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
  const mobile = (user?.phone || '').replace(/\D/g, '').slice(-10);
  if (mobile.length !== 10) { finish(applicationId, 0, 0); return; }

  let saved = 0;
  let asked = 0;
  let lastKey = '';
  const check = async (): Promise<void> => {
    const answers = await fetchRevasureAnswers(cfg, mobile);
    if (!answers) return;
    asked = Math.max(asked, lendersSearched(answers));
    const offers = parseRevasureOffers(answers);
    const key = offers.map((o) => `${o.bppId}:${o.transactionId}:${o.amount}`).join('|');
    if (offers.length && key !== lastKey) {
      lastKey = key;
      saved = await saveRevasureOffers(applicationId, offers, offerUrl, mobile);
      const prev = searches.get(applicationId);
      // Still searching: more lenders may answer; the screens show what is saved so far.
      searches.set(applicationId, { ...prev, state: 'searching', offerCount: saved, lendersAsked: asked });
    }
  };

  // Lenders may already have answered for this number (an earlier search): no browser needed.
  await check();
  if (saved > 0) { finish(applicationId, saved, asked); log.info('offers already on file', { applicationId, offers: saved }); return; }

  if (!cfg.browserPath) {
    log.warn('no browser to open the Revasure page (set REVASURE_BROWSER_PATH); offers not fetched', { applicationId });
    finish(applicationId, 0, asked);
    return;
  }

  await withBrowserSlot(cfg.maxBrowsers, async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath: cfg.browserPath!,
      headless: true,
      // In the server image the process is root inside a container: Chromium needs these there.
      args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [],
    });
    try {
      const page = await browser.newPage();
      await page.route('**/*', (route) => (TRACKERS.test(route.request().url()) ? route.abort() : route.continue()));
      await page.goto(offerUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      log.info('opened the Revasure page; lenders are being asked', { applicationId });
      const until = Date.now() + cfg.waitMs;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        await check();
      }
    } finally {
      await browser.close().catch(() => {});
    }
  });
  await check();
  finish(applicationId, saved, asked);
  log.info('search finished', { applicationId, offers: saved, lendersAsked: asked });
}

let partnerId: string | null = null;
/** The LenderPartner row Revasure offers hang on. Inactive, so prequalify never treats it as an Aurix-style partner. */
async function revasurePartnerId(): Promise<string> {
  if (partnerId) return partnerId;
  const row = await prisma.lenderPartner.upsert({
    where: { name: 'Revasure' },
    update: {},
    create: { name: 'Revasure', icon: 'account_balance', baseApr: 0, active: false, provider: 'revasure', tagline: 'ONDC lenders via Revasure' },
    select: { id: true },
  });
  partnerId = row.id;
  return row.id;
}

/**
 * Replace this application's Revasure offers with `offers` (offers the customer already applied
 * to are kept and not duplicated). Returns how many Revasure offers the application now has.
 */
export async function saveRevasureOffers(applicationId: string, offers: RevasureOffer[], offerUrl: string, mobile: string): Promise<number> {
  const pid = await revasurePartnerId();
  return prisma.$transaction(async (tx) => {
    // Same lock prequalify takes, so a re-run of prequalify and this save never interleave.
    await tx.$queryRaw`SELECT id FROM "LoanApplication" WHERE id = ${applicationId} FOR UPDATE`;
    const app = await tx.loanApplication.findUnique({ where: { id: applicationId }, select: { status: true } });
    if (!app) return 0;
    // Offers are UPDATED in place, one row per lender: the search saves several times as lenders answer,
    // and the app may already be holding an offer's id (re-creating rows made "See my offer" answer
    // 404 "Offer not found"). A lender that is no longer in the answers loses its unapplied offer.
    const existing = await tx.offer.findMany({
      where: { applicationId, offerType: REVASURE_OFFER_TYPE },
      select: { id: true, externalPartnerId: true, applied: true, rawOffer: true, _count: { select: { lenderApplications: true } } },
    });
    const byLender = new Map(existing.map((e) => [e.externalPartnerId, e]));
    const answered = new Set(offers.map((o) => o.bppId));
    const gone = existing.filter((e) => !answered.has(e.externalPartnerId ?? '') && !e.applied && e._count.lenderApplications === 0).map((e) => e.id);
    if (gone.length) await tx.offer.deleteMany({ where: { id: { in: gone } } });
    // Offers from anyone else (an empty type counts: a plain NOT would skip those rows).
    const others = await tx.offer.count({ where: { applicationId, OR: [{ offerType: null }, { offerType: { not: REVASURE_OFFER_TYPE } }] } });
    let first = existing.length === 0;
    for (const o of offers) {
      const rate = o.interestRatePa ?? o.apr ?? 0;
      const row = byLender.get(o.bppId);
      const prevRaw = (row?.rawOffer && typeof row.rawOffer === 'object' ? row.rawOffer : {}) as { approvedAmount?: number };
      const fields = {
        amount: o.amount,
        apr: rate,
        emi: o.emi,
        tenureMonths: o.tenureMonths,
        processingFee: o.processingFee,
        processingFeeAmount: o.processingFee,
        gstOnProcessingFee: 0,
        netDisbursalAmount: o.netDisbursal,
        roi: rate,
        lenderName: o.lenderName,
        lenderLogoUrl: o.logoUrl,
        offerCode: o.transactionId,
        redirectionUrl: revasureApplyUrl(offerUrl, o, mobile),
        // approvedAmount: what the lender first approved = the most the customer may choose (lib/revasureAmount.ts).
        rawOffer: { ...o, approvedAmount: Math.max(prevRaw.approvedAmount ?? 0, o.amount) } as unknown as Prisma.InputJsonValue,
      };
      const emi = { tenureMonths: o.tenureMonths, monthlyEmi: o.emi, totalInterestPayable: o.totalInterest, totalRepaymentAmount: o.totalRepayment, recommended: true };
      if (row) {
        // An offer the customer already applied to keeps the terms they applied with.
        if (row.applied || row._count.lenderApplications > 0) continue;
        await tx.offerEmiOption.deleteMany({ where: { offerId: row.id } });
        await tx.offer.update({ where: { id: row.id }, data: { ...fields, emiOptions: { create: [emi] } } });
      } else {
        await tx.offer.create({
          data: { ...fields, applicationId, partnerId: pid, recommended: others === 0 && first, offerType: REVASURE_OFFER_TYPE, externalPartnerId: o.bppId, emiOptions: { create: [emi] } },
        });
        first = false;
      }
    }
    const count = await tx.offer.count({ where: { applicationId, offerType: REVASURE_OFFER_TYPE } });
    // Offers now exist: an application Aurix said no to (or that failed) has offers after all.
    if (count > 0 && ['prequalifying', 'rejected', 'failed'].includes(app.status)) {
      await tx.loanApplication.update({ where: { id: applicationId }, data: { status: 'offers_ready', prequalifyReason: null } });
    }
    return count;
  });
}
