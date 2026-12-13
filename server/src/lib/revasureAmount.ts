/**
 * Revasure (AryseFin ONDC) "choose your loan amount" step, done natively in our app instead of on
 * AryseFin's page. STAGING ONLY for now: it replays the calls AryseFin's own page makes (found on
 * their staging site, Dec 2026), and `/select` needs the Basic-auth value their page carries
 * (env ARYSEFIN_BASIC_AUTH, server/.env only). Unset = the step is not offered and the customer
 * chooses the amount on AryseFin's page as before.
 *
 *  1. POST {api}/setFrontendContext (transactionId, bppId) → the lender's latest on_select. When its
 *     current step heading is "Set Loan Amount", it carries the lender's amount form (xinput.form).
 *  2. POST the form URL (/get/ → /post/) with requestAmount + formId → { submission_id }.
 *  3. POST {api}/select (Basic auth) with stage 2 and the submission → ACK.
 *  4. The lender answers with a new on_select for that amount (≈10 s); its next step is KYC.
 * After that, AryseFin's one-lender page (Offer.redirectionUrl) carries on from the KYC step.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import { recordApiLog } from './apiLog.js';
import { revasureOffersConfig } from './revasureOfferSearch.js';
import { parseRevasureOffers, selectStep, AMOUNT_STEP_HEADING, AUTO_AMOUNT_LENDERS, REVASURE_OFFER_TYPE, type RevasureOffer } from './revasureOffers.js';

const log = scoped('revasure-amount');

export { AMOUNT_STEP_HEADING, AUTO_AMOUNT_LENDERS };

type Json = Record<string, any>;

export interface LenderStep {
  /** True when the lender is waiting for the customer to choose an amount. */
  needsAmount: boolean;
  heading: string | null;
  formUrl: string | null;
  formId: string | null;
  timestamp: string | null;
  message: Json;
}

/** Read the lender's current step from an on_select message (pure). */
export function lenderStepOf(message: Json, bppId: string): LenderStep {
  const step = selectStep(message, bppId);
  return { ...step, timestamp: message?.context?.timestamp ?? null, message };
}

/** The amounts the customer may choose: from the lender's catalogue minimum up to what it approved (pure). */
export function amountBounds(raw: Partial<RevasureOffer> & { approvedAmount?: number }, step = 1000): { min: number; max: number; step: number } {
  const max = Math.round(raw.approvedAmount ?? raw.amount ?? 0);
  const minRaw = Math.round(raw.minAmount && raw.minAmount > 0 ? raw.minAmount : Math.min(10_000, max));
  return { min: Math.min(minRaw, max), max, step };
}

/** Whether a chosen amount is allowed (pure). */
export function validAmount(amount: unknown, bounds: { min: number; max: number }): amount is number {
  return typeof amount === 'number' && Number.isInteger(amount) && amount >= bounds.min && amount <= bounds.max;
}

function basicAuth(): string | null {
  const v = (process.env.ARYSEFIN_BASIC_AUTH || '').trim();
  return v || null;
}

export function amountStepEnabled(): boolean {
  return revasureOffersConfig().enabled && !!basicAuth();
}

async function call(url: string, init: RequestInit, timeoutMs = 20_000): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) recordApiLog({ direction: 'outbound', source: 'swiftloan-api', target: 'revasure_amount', method: String(init.method || 'GET'), url: url.split('?')[0], status: res.status, durationMs: Date.now() - startedAt, error: `HTTP ${res.status}` });
    return { status: res.status, text };
  } catch (e: any) {
    const error = e?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : (e?.message || 'network error');
    recordApiLog({ direction: 'outbound', source: 'swiftloan-api', target: 'revasure_amount', method: String(init.method || 'GET'), url: url.split('?')[0], status: null, durationMs: Date.now() - startedAt, error });
    throw new Error(error);
  } finally {
    clearTimeout(timer);
  }
}

/** The lender's latest on_select for this search, or null. */
export async function fetchLenderStep(transactionId: string, bppId: string): Promise<LenderStep | null> {
  const { apiBase } = revasureOffersConfig();
  const r = await call(`${apiBase}/setFrontendContext`, { method: 'POST', body: new URLSearchParams({ transactionId, bppId }) });
  if (r.status !== 200) return null;
  try {
    const row = JSON.parse(r.text);
    const message = typeof row?.content === 'string' ? JSON.parse(row.content) : row?.content;
    return message ? lenderStepOf(message, bppId) : null;
  } catch {
    return null;
  }
}

type OfferRow = { id: string; applicationId: string; offerType: string | null; externalPartnerId: string | null; offerCode: string | null; rawOffer: Prisma.JsonValue; applied: boolean };

function rawOf(offer: OfferRow): RevasureOffer & { approvedAmount?: number } {
  return (offer.rawOffer && typeof offer.rawOffer === 'object' ? offer.rawOffer : {}) as unknown as RevasureOffer & { approvedAmount?: number };
}

export interface AmountStepInfo {
  needsAmount: boolean;
  min?: number;
  max?: number;
  step?: number;
}

/** Whether this Revasure offer is waiting for the customer to choose an amount, and the allowed range. */
export async function amountStepInfo(offer: OfferRow): Promise<AmountStepInfo> {
  if (offer.offerType !== REVASURE_OFFER_TYPE || !amountStepEnabled() || !offer.externalPartnerId || !offer.offerCode) return { needsAmount: false };
  const raw = rawOf(offer) as RevasureOffer & { approvedAmount?: number; needsAmount?: boolean };
  // The step was recorded when the offer was saved, so the tap is answered at once (AryseFin's
  // staging server can take 10-15 s). Offers saved before that was recorded are asked for live.
  let needs: boolean;
  if (typeof raw.needsAmount === 'boolean') needs = raw.needsAmount;
  else needs = !!(await fetchLenderStep(offer.offerCode, offer.externalPartnerId).catch(() => null))?.needsAmount;
  if (!needs) return { needsAmount: false };
  return { needsAmount: true, ...amountBounds(raw) };
}

export class AmountStepError extends Error {
  constructor(message: string, public readonly code: 'not_needed' | 'invalid_amount' | 'lender_refused' | 'no_answer') { super(message); }
}

/**
 * Send the chosen amount to the lender and save its updated offer on the Offer row.
 * Throws AmountStepError on a refusal; the offer is left as it was.
 */
export async function submitRevasureAmount(offer: OfferRow, amount: number, mobile: string): Promise<{ offerId: string; updated: RevasureOffer }> {
  const auth = basicAuth();
  if (offer.offerType !== REVASURE_OFFER_TYPE || !auth || !offer.externalPartnerId || !offer.offerCode) {
    throw new AmountStepError('This offer has no amount step', 'not_needed');
  }
  const raw = rawOf(offer);
  const bounds = amountBounds(raw);
  if (!validAmount(amount, bounds)) throw new AmountStepError(`Choose an amount from ${bounds.min} to ${bounds.max}`, 'invalid_amount');

  const txn = offer.offerCode;
  const bpp = offer.externalPartnerId;
  const step = await fetchLenderStep(txn, bpp);
  if (!step) throw new AmountStepError('The lender did not answer; please try again in a moment', 'no_answer');
  if (!step.needsAmount || !step.formUrl || !step.formId) {
    // The lender has moved on (the amount was already chosen): remember it so the app stops asking.
    await prisma.offer.update({ where: { id: offer.id }, data: { rawOffer: { ...raw, needsAmount: false, stepHeading: step.heading } as unknown as Prisma.InputJsonValue } }).catch(() => {});
    throw new AmountStepError('The lender is not waiting for an amount', 'not_needed');
  }
  const msg = step.message;
  const it = msg.message.order.items[0];

  // 2. The lender's amount form.
  const fd = new FormData();
  fd.append('requestAmount', String(amount));
  fd.append('formId', step.formId);
  const form = await call(step.formUrl.replace('/get/', '/post/'), { method: 'POST', body: fd });
  let submissionId: string | null = null;
  try { submissionId = JSON.parse(form.text)?.submission_id ?? null; } catch { /* not JSON */ }
  if (form.status !== 200 || !submissionId) throw new AmountStepError(`Lender did not accept the amount (HTTP ${form.status})`, 'lender_refused');

  // 3. AryseFin select, stage 2.
  const { apiBase } = revasureOffersConfig();
  const payload = {
    bppId: bpp, bppUri: msg.context?.bpp_uri, formId: step.formId, itemId: it.id, providerId: msg.message.order.provider?.id,
    status: 'SUCCESS', submissionId, transactionId: txn, mobileNumber: mobile, stage: 2,
    productName: msg.message.order.provider?.descriptor?.name ?? 'NA', loanAmount: String(amount), version: msg.context?.version,
  };
  const sel = await call(`${apiBase}/select`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` }, body: JSON.stringify(payload) });
  let ack = false;
  try { ack = JSON.parse(sel.text)?.gateway_response?.message?.ack?.status === 'ACK'; } catch { /* not JSON */ }
  if (sel.status !== 200 || !ack) throw new AmountStepError(`Lender select was not acknowledged (HTTP ${sel.status})`, 'lender_refused');

  // 4. Wait for the lender's new on_select (≈10 s on staging).
  let updated: RevasureOffer | null = null;
  for (let i = 0; i < 12 && !updated; i++) {
    await new Promise((r) => setTimeout(r, 2_500));
    const next = await fetchLenderStep(txn, bpp).catch(() => null);
    if (next && next.timestamp && next.timestamp !== step.timestamp) {
      updated = parseRevasureOffers([next.message])[0] ?? null;
    }
  }
  if (!updated) throw new AmountStepError('The lender has not answered yet; please try again in a moment', 'no_answer');

  // Keep what the lender first approved (the slider's maximum) and the catalogue minimum.
  const merged = { ...updated, minAmount: raw.minAmount || updated.minAmount, approvedAmount: raw.approvedAmount ?? raw.amount, chosenAmount: amount };
  const rate = updated.interestRatePa ?? updated.apr ?? 0;
  await prisma.$transaction(async (tx) => {
    await tx.offerEmiOption.deleteMany({ where: { offerId: offer.id } });
    await tx.offer.update({
      where: { id: offer.id },
      data: {
        amount: updated!.amount, apr: rate, roi: rate, emi: updated!.emi, tenureMonths: updated!.tenureMonths,
        processingFee: updated!.processingFee, processingFeeAmount: updated!.processingFee, netDisbursalAmount: updated!.netDisbursal,
        lenderLogoUrl: updated!.logoUrl ?? undefined,
        rawOffer: merged as unknown as Prisma.InputJsonValue,
        emiOptions: { create: [{ tenureMonths: updated!.tenureMonths, monthlyEmi: updated!.emi, totalInterestPayable: updated!.totalInterest, totalRepaymentAmount: updated!.totalRepayment, recommended: true }] },
      },
    });
  });
  log.info('amount chosen; lender updated the offer', { offerId: offer.id, lender: updated.lenderName, amount: updated.amount });
  return { offerId: offer.id, updated };
}
