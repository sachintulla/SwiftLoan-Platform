/**
 * Revasure (AryseFin) ONDC offers — pure rules, no I/O (tested in revasureOffers.test.ts).
 *
 * Revasure's Create Lead answers with an `offer_url`. Behind it, AryseFin's ONDC buyer app
 * sends the customer's details to each ONDC lender and stores every lender's answer. One call,
 * `POST {api}/getFirstPageData` (form field `mobileNumber`), returns those answers as raw ONDC
 * messages: `on_search` (a lender's catalogue) and `on_select` (a priced offer for this customer).
 * This file turns the `on_select` messages into the offer shape our Offer rows hold.
 */

export interface RevasureOffer {
  /** The lender's ONDC id (bpp_id): one offer per lender. */
  bppId: string;
  transactionId: string;
  itemId: string | null;
  lenderName: string;
  logoUrl: string | null;
  /** Rupees (whole). */
  amount: number;
  /** Annual interest rate in %, converted from a per-day / per-month rate when the lender quotes one. */
  interestRatePa: number | null;
  /** The lender's own wording, e.g. "13.0%" or "1% per day". */
  interestRateText: string | null;
  apr: number | null;
  tenureMonths: number;
  tenureText: string | null;
  installments: number | null;
  emi: number;
  processingFee: number;
  netDisbursal: number;
  totalInterest: number;
  totalRepayment: number;
  kfsUrl: string | null;
  termsUrl: string | null;
  /** The lender's own wording, e.g. "2" or "2% (p.m.)". */
  foreclosureFee: string | null;
  latePaymentFee: string | null;
  /** The lender's current step heading ("Set Loan Amount", "Know your Customer", "JOURNEY_OFFLINE"…). */
  stepHeading: string | null;
  /** True when the lender is waiting for the customer to choose an amount (our own amount screen). */
  needsAmount: boolean;
  /** The lender's minimum loan amount from its catalogue (AryseFin's next page needs it). */
  minAmount: number;
}

type Json = Record<string, any>;

export const AMOUNT_STEP_HEADING = 'Set Loan Amount';
/** Lenders the AryseFin page sends the full amount for by itself (no amount screen). */
export const AUTO_AMOUNT_LENDERS = [
  'go-app-gateway.qa1.paywithr.io',
  'preprod.credit.ondc.creditsea.aarthiklabs.com',
  'preprod.credit.ondc.truefund.aarthiklabs.com',
  'preprod.credit.ondc.mpokket.aarthiklabs.com',
];

/** The lender's current step in an on_select message: its heading, form, and whether it wants an amount. */
export function selectStep(message: Json, bppId: string): { heading: string | null; formUrl: string | null; formId: string | null; needsAmount: boolean } {
  const it = message?.message?.order?.items?.[0];
  const headings: unknown[] = Array.isArray(it?.xinput?.head?.headings) ? it.xinput.head.headings : [];
  const cur = Number(it?.xinput?.head?.index?.cur ?? -1);
  const heading = cur >= 0 && typeof headings[cur] === 'string' ? (headings[cur] as string) : null;
  const formUrl = typeof it?.xinput?.form?.url === 'string' ? it.xinput.form.url : null;
  const formId = typeof it?.xinput?.form?.id === 'string' ? it.xinput.form.id : null;
  const needsAmount = message?.context?.action === 'on_select'
    && heading === AMOUNT_STEP_HEADING
    && !!formUrl && !!formId
    && !it?.xinput?.form_response
    && !AUTO_AMOUNT_LENDERS.includes(bppId);
  return { heading, formUrl, formId, needsAmount };
}

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /-?\d+(?:\.\d+)?/.exec(v.replace(/,/g, ''));
  return m ? Number(m[0]) : null;
}

function tagValue(tags: unknown, group: string, code: string): string | null {
  if (!Array.isArray(tags)) return null;
  const g = tags.find((t: Json) => t?.descriptor?.code === group);
  const item = Array.isArray(g?.list) ? g.list.find((l: Json) => l?.descriptor?.code === code) : null;
  const v = item?.value;
  return v === undefined || v === null || v === '' ? null : String(v);
}

/** "13.0%" → 13, "2% (p.m.)" → 24, "1% per day" → 365. */
export function annualRate(text: string | null): number | null {
  const n = num(text);
  if (n === null || !text) return null;
  const t = text.toLowerCase();
  if (/day|daily|p\.?d\.?/.test(t)) return Math.round(n * 365 * 100) / 100;
  if (/month|p\.?m\.?/.test(t)) return Math.round(n * 12 * 100) / 100;
  return n;
}

/** "6 Months" → 6, "12 months" → 12, "30 days" → 1, "2 years" → 24. */
export function tenureInMonths(text: string | null, installments: number | null): number {
  const n = num(text);
  const t = (text || '').toLowerCase();
  if (n !== null && n > 0) {
    if (/day/.test(t)) return Math.max(1, Math.ceil(n / 30));
    if (/year/.test(t)) return Math.round(n * 12);
    if (/week/.test(t)) return Math.max(1, Math.ceil((n * 7) / 30));
    return Math.round(n);
  }
  return installments && installments > 0 ? installments : 1;
}

function httpsOrHttp(v: unknown): string | null {
  return typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : null;
}

/** The catalogue's minimum loan amount per lender, from the `on_search` messages. */
function minAmountsByLender(messages: Json[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of messages) {
    if (m?.context?.action !== 'on_search') continue;
    const item = m?.message?.catalog?.providers?.[0]?.items?.[0];
    const min = num(tagValue(item?.tags, 'GENERAL_INFO', 'MIN_LOAN_AMOUNT'));
    if (m?.context?.bpp_id && min !== null) out.set(String(m.context.bpp_id), min);
  }
  return out;
}

/**
 * Every priced offer in a getFirstPageData reply, one per lender (the latest `on_select` wins,
 * since AryseFin repeats a lender's answer). Messages with an error, no price or a zero amount
 * are left out. Sorted by annual rate, lowest first.
 */
export function parseRevasureOffers(data: unknown): RevasureOffer[] {
  const messages: Json[] = Array.isArray(data) ? data.filter((m) => m && typeof m === 'object' && !m.error) : [];
  const mins = minAmountsByLender(messages);
  const byLender = new Map<string, RevasureOffer>();
  for (const m of messages) {
    if (m?.context?.action !== 'on_select') continue;
    const bppId = m?.context?.bpp_id ? String(m.context.bpp_id) : '';
    const order = m?.message?.order;
    const item = order?.items?.[0];
    if (!bppId || !order || !item) continue;
    const quote: Record<string, number | null> = {};
    for (const b of Array.isArray(order.quote?.breakup) ? order.quote.breakup : []) {
      if (b?.title) quote[String(b.title).toUpperCase()] = num(b?.price?.value);
    }
    const amount = Math.round(quote.PRINCIPAL ?? num(item?.price?.value) ?? 0);
    if (!(amount > 0)) continue;
    const tags = item.tags;
    const rateText = tagValue(tags, 'LOAN_INFO', 'INTEREST_RATE');
    const tenureText = tagValue(tags, 'LOAN_INFO', 'TERM');
    const installments = num(tagValue(tags, 'LOAN_INFO', 'NUMBER_OF_INSTALLMENTS_OF_REPAYMENT'));
    const totalRepayment = Math.round(num(order.quote?.price?.value) ?? amount);
    const totalInterest = Math.round(quote.INTEREST ?? Math.max(0, totalRepayment - amount));
    const processingFee = Math.round(quote.PROCESSING_FEE ?? num(tagValue(tags, 'LOAN_INFO', 'APPLICATION_FEE')) ?? 0);
    const emiRaw = num(tagValue(tags, 'LOAN_INFO', 'INSTALLMENT_AMOUNT'));
    const tenureMonths = tenureInMonths(tenureText, installments);
    const provider = order.provider?.descriptor ?? {};
    byLender.set(bppId, {
      bppId,
      transactionId: String(m.context.transaction_id ?? ''),
      itemId: item.id ? String(item.id) : null,
      lenderName: String(provider.name || bppId).trim(),
      logoUrl: httpsOrHttp(provider.images?.[0]?.url),
      amount,
      interestRatePa: annualRate(rateText),
      interestRateText: rateText,
      apr: num(tagValue(tags, 'LOAN_INFO', 'ANNUAL_PERCENTAGE_RATE')),
      tenureMonths,
      tenureText,
      installments,
      emi: Math.round(emiRaw ?? totalRepayment / Math.max(1, installments ?? tenureMonths)),
      processingFee,
      netDisbursal: Math.round(quote.NET_DISBURSED_AMOUNT ?? Math.max(0, amount - processingFee)),
      totalInterest,
      totalRepayment,
      kfsUrl: httpsOrHttp(tagValue(tags, 'LOAN_INFO', 'KFS_LINK')),
      termsUrl: httpsOrHttp(tagValue(tags, 'LOAN_INFO', 'TNC_LINK')),
      foreclosureFee: tagValue(tags, 'LOAN_INFO', 'FORECLOSURE_FEE'),
      latePaymentFee: tagValue(tags, 'LOAN_INFO', 'DELAY_PENALTY_FEE'),
      stepHeading: selectStep(m, bppId).heading,
      needsAmount: selectStep(m, bppId).needsAmount,
      minAmount: mins.get(bppId) ?? 0,
    });
  }
  const rate = (o: RevasureOffer) => o.interestRatePa ?? o.apr ?? Infinity;
  return [...byLender.values()].sort((a, b) => rate(a) - rate(b));
}

/** How many lenders answered the search (on_search), whether or not they made an offer. */
export function lendersSearched(data: unknown): number {
  if (!Array.isArray(data)) return 0;
  return new Set(data.filter((m) => m?.context?.action === 'on_search' && !m.error).map((m) => m.context.bpp_id)).size;
}

/**
 * AryseFin's page where the customer continues with ONE lender (the page their own "Get loan"
 * button opens), built on the origin of the `offer_url` Revasure gave us.
 */
export function revasureApplyUrl(offerUrl: string, offer: Pick<RevasureOffer, 'bppId' | 'transactionId' | 'minAmount'>, mobile: string): string | null {
  let origin: string;
  try { origin = new URL(offerUrl).origin; } catch { return null; }
  const q = new URLSearchParams({
    minAmt: String(offer.minAmount || 0),
    bppId: offer.bppId,
    transactionId: offer.transactionId,
    mobileNumber: mobile,
  });
  return `${origin}/ondc/loanapprovefetch?${q.toString()}`;
}

/** Offer.offerType value that marks a Revasure offer. */
export const REVASURE_OFFER_TYPE = 'revasure_ondc';

/**
 * Revasure offers are listed FIRST (owner, Dec 2026), whenever they arrive; each group keeps its own
 * order (lowest rate first). Stable: offers of the same group keep the order they came in.
 */
export function revasureFirst<T extends { offerType?: string | null }>(offers: T[]): T[] {
  const isRev = (o: T) => (o.offerType === REVASURE_OFFER_TYPE ? 0 : 1);
  return offers.map((o, i) => ({ o, i })).sort((a, b) => isRev(a.o) - isRev(b.o) || a.i - b.i).map((x) => x.o);
}
