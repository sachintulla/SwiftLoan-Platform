/**
 * "Keep the first real offers" for a test number (Admin → Test numbers).
 *
 * A number used for app-store review or a demo should show REAL lender offers, but every eligibility check is a
 * real credit enquiry on the person whose PAN its review profile carries. With this switch on, the lender is asked
 * once: the offers it returns are saved on the test-number row, and every later check for that number shows those
 * same offers without asking the lender again (and without sending anything to the other lender partners).
 *
 * They are saved on the test-number row, not the account, so clearing the account's data does not lose them.
 * Applying is unchanged: the saved offer carries the lender's own link, so Apply opens the lender's real page.
 * A lender's link does not last for ever: "Forget saved offers" in the admin makes the next check ask again.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { scoped } from './log.js';
import type { RawLenderOffer } from './lenderOffers.js';

const log = scoped('keptOffers');

export interface KeptOffer {
  /** Our lender-partner name the offer came through, to attach it to the same partner again. */
  partnerName: string;
  raw: RawLenderOffer;
}

/** How long a check that reuses kept offers waits before answering, so the app's "finding offers" step is seen. */
export const keptOffersDelayMs = (): number => {
  const n = Number(process.env.KEPT_OFFERS_DELAY_MS ?? 3000);
  return Number.isFinite(n) && n >= 0 && n <= 15_000 ? n : 3000;
};

/** A stored value read back as a list of offers; anything malformed is dropped (pure). */
export function readKept(value: unknown): KeptOffer[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is KeptOffer =>
    !!x && typeof x === 'object' && typeof (x as KeptOffer).partnerName === 'string'
    && !!(x as KeptOffer).raw && typeof (x as KeptOffer).raw === 'object'
    && typeof (x as KeptOffer).raw.amount === 'number' && Array.isArray((x as KeptOffer).raw.emiOptions));
}

/** What to save from a fresh lender answer (pure). Offers with no amount are not worth keeping. */
export function toKept(pending: Array<{ partner: { name: string }; raw: RawLenderOffer }>): KeptOffer[] {
  return pending.filter((p) => p.raw && p.raw.amount > 0).map((p) => ({ partnerName: p.partner.name, raw: p.raw }));
}

/**
 * This number's kept-offers state: null = the switch is off for it (the normal flow applies);
 * otherwise the row id and the saved offers (empty until the first real answer is saved).
 */
export async function keptOffersFor(phone: string): Promise<{ id: string; offers: KeptOffer[] } | null> {
  if (!phone) return null;
  const row = await prisma.testLoginNumber.findUnique({
    where: { phone },
    select: { id: true, active: true, keepOffers: true, savedOffers: true },
  });
  if (!row?.active || !row.keepOffers) return null;
  return { id: row.id, offers: readKept(row.savedOffers) };
}

/** Save the first real answer. Never throws: a failed save only means the lender is asked again next time. */
export async function saveKeptOffers(id: string, pending: Array<{ partner: { name: string }; raw: RawLenderOffer }>): Promise<void> {
  try {
    const kept = toKept(pending);
    if (!kept.length) return;
    await prisma.testLoginNumber.update({
      where: { id },
      data: { savedOffers: kept as unknown as Prisma.InputJsonValue, savedOffersCount: kept.length, savedOffersAt: new Date() },
    });
    log.info('first real offers saved for a test number', { id, count: kept.length });
  } catch (e: any) {
    log.warn('kept offers not saved', { id, error: String(e?.message ?? e) });
  }
}

export async function forgetKeptOffers(id: string): Promise<void> {
  await prisma.testLoginNumber.update({ where: { id }, data: { savedOffers: Prisma.JsonNull, savedOffersCount: null, savedOffersAt: null } });
}


// ── Copying another customer's real offers onto a test number ────────────────────────────────────────────────
// For a number the lender will not make offers to (e.g. it answers "already registered"), an admin can copy the
// offers a real customer was shown. A lender's link and offer code belong to the person they were made for, so
// they are REMOVED from the copy: the test number sees the real lender names, amounts and rates, and Apply stays
// inside the app instead of opening somebody else's offer on the lender's page.

/** One stored offer row (with its EMI options and partner) as a kept offer, without anything tied to its owner (pure). */
export function offerRowToKept(o: {
  amount: number; apr: number; processingFeeAmount: number | null; processingFee: number; gstOnProcessingFee: number | null;
  netDisbursalAmount: number | null; badgeText: string | null; offerType: string | null; roi: number | null; offerLikelihood: string | null;
  lenderName: string | null; lenderLogoUrl: string | null;
  emiOptions: Array<{ tenureMonths: number; monthlyEmi: number; totalInterestPayable: number; totalRepaymentAmount: number; recommended: boolean }>;
  partner: { name: string };
}): KeptOffer {
  const fee = o.processingFeeAmount ?? o.processingFee ?? 0;
  const gst = o.gstOnProcessingFee ?? 0;
  return {
    partnerName: o.partner.name,
    raw: {
      amount: o.amount, apr: o.apr, processingFeeAmount: fee, gstOnProcessingFee: gst,
      netDisbursalAmount: o.netDisbursalAmount ?? o.amount - fee - gst,
      badgeText: o.badgeText,
      emiOptions: o.emiOptions.map((e) => ({ tenureMonths: e.tenureMonths, monthlyEmi: e.monthlyEmi, totalInterestPayable: e.totalInterestPayable, totalRepaymentAmount: e.totalRepaymentAmount, recommended: e.recommended })),
      offerType: o.offerType, roi: o.roi, offerLikelihood: o.offerLikelihood,
      lenderName: o.lenderName, lenderLogoUrl: o.lenderLogoUrl,
      // Owner-specific, never copied: the lender's link, its offer code and the lender's own id for the offer.
      redirectionUrl: null, offerCode: null, externalPartnerId: null,
    },
  };
}

export type CopyOffersResult = { ok: true; count: number; lenders: string[] } | { ok: false; error: string };

/**
 * Copy the offers of that customer's most recent application that has real lender offers (not sample offers, not
 * Revasure's) onto the test number, and switch "keep offers" on for it.
 */
export async function copyKeptOffersFrom(id: string, fromPhone: string): Promise<CopyOffersResult> {
  const user = await prisma.user.findUnique({ where: { phone: fromPhone }, select: { id: true } });
  if (!user) return { ok: false, error: 'No customer account has that mobile number.' };
  const app = await prisma.loanApplication.findFirst({
    where: { userId: user.id, offers: { some: { offerType: { notIn: ['sample', 'revasure_ondc'] }, amount: { gt: 0 } } } },
    orderBy: { createdAt: 'desc' },
    select: {
      offers: {
        where: { OR: [{ offerType: null }, { offerType: { notIn: ['sample', 'revasure_ondc'] } }], amount: { gt: 0 } },
        orderBy: { createdAt: 'asc' },
        include: { emiOptions: true, partner: { select: { name: true } } },
      },
    },
  });
  const kept = (app?.offers ?? []).map(offerRowToKept);
  if (!kept.length) return { ok: false, error: 'That customer has no real lender offers to copy.' };
  await prisma.testLoginNumber.update({
    where: { id },
    data: { keepOffers: true, savedOffers: kept as unknown as Prisma.InputJsonValue, savedOffersCount: kept.length, savedOffersAt: new Date() },
  });
  log.info('offers copied onto a test number (links removed)', { id, count: kept.length });
  return { ok: true, count: kept.length, lenders: kept.map((k) => k.raw.lenderName ?? k.partnerName) };
}
