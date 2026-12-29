/**
 * Credit card offer + card referral programme: the database side. Rules are in cardReferral.ts (pure, tested).
 *
 * - The offer is ON only when the admin switch `card.offerEnabled` is on AND the partner link (env CARD_OFFER_URL) is set.
 * - A friend's referral is approved ONLY by setCardStatus(…, 'issued'), which an admin's status sheet or a manual change
 *   calls. Nothing a customer does in the app can approve a referral.
 * - Switching the programme off stops NEW friends only: open referrals still count and earned rewards are still paid.
 */
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { timing } from './timings.js';
import { downloads } from '../config/downloads.js';
import { newReferralCode } from './attribution.js';
import {
  cardLink, cardStatusMoves, codeRefusal, daysBetween, friendLabel, normalizeCode, parseStatusSheet, payoutNext, payoutRefusal,
  progress, referralAfterCard, tenDigits, validUpi,
  type CardStatus, type CodeRefusal, type PayoutRefusal, type PayoutStatus, type ReferralReason, type ReferralRules, type ReferralStatus,
} from './cardReferral.js';

export const cardOfferUrl = () => (process.env.CARD_OFFER_URL ?? '').trim() || null;
const clickParam = () => (process.env.CARD_OFFER_CLICK_PARAM ?? '').trim() || null;

export function cardRules(): ReferralRules {
  return {
    rewardPerFriend: timing.num('card.rewardPerFriend'),
    friendsPerPayout: timing.num('card.friendsPerPayout'),
    friendDays: timing.num('card.friendDays'),
    codeEntryDays: timing.num('card.codeEntryDays'),
  };
}

/** What every client may know (GET /api/config/features and GET /api/card/offer). */
export function cardFeatures() {
  const offer = timing.bool('card.offerEnabled') && !!cardOfferUrl();
  return {
    cardOffer: offer,
    cardPopup: offer && timing.bool('card.popupEnabled'),
    cardPopupEveryDays: timing.num('card.popupEveryDays'),
    // The referral needs the offer: there is nothing to refer a friend to without it.
    cardReferral: offer && timing.bool('card.referralEnabled'),
  };
}

export const referralShareLink = (code: string) => `${downloads.publicBase}/dl?ref=${code}`;

/** Referrals past their deadline are closed lazily, before any read or decision that depends on the status. */
export async function expireOldReferrals(now = new Date()) {
  await prisma.cardReferral.updateMany({
    where: { status: { in: ['joined', 'applied'] }, expiresAt: { lt: now } },
    data: { status: 'expired', closedAt: now },
  });
}

export async function ensureCode(userId: string) {
  const have = await prisma.cardReferralCode.findUnique({ where: { userId } });
  if (have) return have;
  for (let i = 0; i < 6; i++) {
    try {
      return await prisma.cardReferralCode.create({ data: { userId, code: newReferralCode() } });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      const again = await prisma.cardReferralCode.findUnique({ where: { userId } });
      if (again) return again; // two requests at once: the other one made it
    }
  }
  throw new Error('could not create a referral code');
}

/** A tap on someone's /dl?ref=<code> link. Never throws: the redirect must not depend on it. */
export async function countLinkOpen(ref: string | null | undefined) {
  const code = normalizeCode(ref);
  if (!code) return;
  await prisma.cardReferralCode.updateMany({ where: { code }, data: { linkOpens: { increment: 1 } } }).catch(() => undefined);
}

/** Is this install-link reference one of our referral codes? Used by the install claim to hand the code to the app. */
export async function referralCodeForRef(ref: string | null | undefined): Promise<string | null> {
  const code = normalizeCode(ref);
  if (!code) return null;
  const row = await prisma.cardReferralCode.findUnique({ where: { code }, select: { code: true } });
  return row?.code ?? null;
}

export async function isBlocked(userId: string) {
  return !!(await prisma.cardReferralBlock.findUnique({ where: { userId }, select: { id: true } }));
}

// ── The friend: joining with a code ──────────────────────────────────────────

export async function applyCode(userId: string, rawCode: unknown, via: 'code' | 'link' = 'code', now = new Date()): Promise<{ ok: true; referrerName: string } | { ok: false; refusal: CodeRefusal }> {
  const code = normalizeCode(rawCode);
  const [user, owner, mine, lead] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, createdAt: true, firstName: true, lastName: true, fullName: true } }),
    code ? prisma.cardReferralCode.findUnique({ where: { code }, include: { user: { select: { firstName: true, lastName: true, fullName: true } } } }) : null,
    prisma.cardReferral.findUnique({ where: { refereeId: userId }, select: { id: true } }),
    prisma.cardLead.findUnique({ where: { userId }, select: { status: true } }),
  ]);
  if (!user) return { ok: false, refusal: 'invalid_code' };
  const [ownerBlocked, mutual] = owner
    ? await Promise.all([
        isBlocked(owner.userId),
        prisma.cardReferral.findFirst({ where: { referrerId: userId, refereeId: owner.userId }, select: { id: true } }),
      ])
    : [false, null];
  const rules = cardRules();
  const refusal = codeRefusal({
    programmeOn: cardFeatures().cardReferral,
    codeOwnerId: owner?.userId ?? null,
    userId,
    alreadyReferred: !!mine,
    ownerBlocked,
    accountAgeDays: daysBetween(user.createdAt, now),
    codeEntryDays: rules.codeEntryDays,
    cardStatus: (lead?.status as CardStatus | undefined) ?? null,
    ownerReferredByUser: !!mutual,
  });
  if (refusal || !owner) return { ok: false, refusal: refusal ?? 'invalid_code' };
  try {
    await prisma.cardReferral.create({
      data: {
        referrerId: owner.userId,
        refereeId: userId,
        code: owner.code,
        friendName: friendLabel(user),
        via,
        // Someone who already opened the card page before adding the code starts one step in.
        status: lead ? 'applied' : 'joined',
        appliedAt: lead ? now : null,
        expiresAt: new Date(now.getTime() + rules.friendDays * 86_400_000),
      },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { ok: false, refusal: 'already_referred' };
    throw e;
  }
  return { ok: true, referrerName: friendLabel(owner.user) };
}

// ── The card: a tap on Apply, and the partner's status ───────────────────────

export async function recordCardClick(i: { userId: string | null; surface: 'app' | 'website'; placement?: string | null }, now = new Date()) {
  const base = cardOfferUrl();
  if (!cardFeatures().cardOffer || !base) return null;
  if (!i.userId) return { url: base, clickId: null };
  const placement = i.placement?.slice(0, 40) ?? null;
  const lead = await prisma.cardLead.upsert({
    where: { userId: i.userId },
    create: { userId: i.userId, clickId: randomBytes(9).toString('base64url'), surface: i.surface, placement, statusSource: 'click', statusHistory: [{ status: 'clicked', at: now.toISOString(), source: 'click' }] },
    update: { clicks: { increment: 1 }, lastClickAt: now },
  });
  // The friend's tracker moves from "joined" to "applied" the first time they open the partner's page.
  await prisma.cardReferral.updateMany({
    where: { refereeId: i.userId, status: 'joined', expiresAt: { gte: now } },
    data: { status: 'applied', appliedAt: now },
  });
  return { url: cardLink(base, lead.clickId, clickParam()), clickId: lead.clickId };
}

/**
 * The card's status as the partner reports it (an admin's sheet or a manual change). This is the ONLY place a
 * referral is approved. Returns what changed, for the admin's result line.
 */
export async function setCardStatus(userId: string, status: CardStatus, source: 'sheet' | 'admin', by: string | null, now = new Date()) {
  await expireOldReferrals(now);
  const existing = await prisma.cardLead.findUnique({ where: { userId } });
  if (existing && !cardStatusMoves(existing.status as CardStatus, status)) return { changed: false as const, referral: null };
  const history = [...(Array.isArray(existing?.statusHistory) ? (existing!.statusHistory as Prisma.JsonArray) : []), { status, at: now.toISOString(), source, by }];
  const stamps = { ...(status === 'issued' ? { issuedAt: now } : {}), ...(status === 'cancelled' ? { cancelledAt: now } : {}) };
  if (existing) {
    await prisma.cardLead.update({ where: { userId }, data: { status, statusSource: source, statusHistory: history as Prisma.InputJsonValue, ...stamps } });
  } else {
    // The partner reported someone who never tapped our button (they went to novio another way): still recorded.
    await prisma.cardLead.create({ data: { userId, clickId: randomBytes(9).toString('base64url'), surface: 'app', clicks: 0, status, statusSource: source, statusHistory: history as Prisma.InputJsonValue, ...stamps } });
  }

  const ref = await prisma.cardReferral.findUnique({ where: { refereeId: userId }, include: { payout: { select: { id: true, status: true } } } });
  if (!ref) return { changed: true as const, referral: null };
  const paid = ref.payout?.status === 'paid';
  const patch = referralAfterCard({ status: ref.status as ReferralStatus, paid, expiresAt: ref.expiresAt }, status, cardRules(), now);
  if (!patch) return { changed: true as const, referral: null };
  await prisma.$transaction(async (tx) => {
    await tx.cardReferral.update({
      where: { id: ref.id },
      data: {
        status: patch.status,
        ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
        ...(patch.rewardAmount !== undefined ? { rewardAmount: patch.rewardAmount } : {}),
        ...(patch.stamp ? { [patch.stamp]: now } : {}),
        // A reward taken back leaves the payout it was waiting in.
        ...(patch.status === 'not_approved' ? { payoutId: null } : {}),
      },
    });
    // The reward was inside a payout that is not paid yet: that request no longer adds up, so it is closed and the
    // other friends in it go back to "earned, not requested".
    if (patch.status === 'not_approved' && ref.payout && ref.payout.status !== 'paid' && ref.payout.status !== 'rejected') {
      await tx.cardReferral.updateMany({ where: { payoutId: ref.payout.id }, data: { payoutId: null } });
      await tx.cardReferralPayout.update({ where: { id: ref.payout.id }, data: { status: 'rejected', reason: 'A friend\'s card was cancelled before this reward was paid. Your other friends still count.', decidedAt: now, decidedBy: by ?? 'system' } });
    }
  });
  return { changed: true as const, referral: { id: ref.id, status: patch.status } };
}

// ── The referrer: their screen ───────────────────────────────────────────────

const maskUpi = (u: string) => {
  const [name, handle] = u.split('@');
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(2, Math.min(6, name.length - 2)))}@${handle ?? ''}`;
};

export async function referralSummary(userId: string, now = new Date()) {
  await expireOldReferrals(now);
  const f = cardFeatures();
  const rules = cardRules();
  const [codeRow, blocked, friends, payouts, from, user, lead] = await Promise.all([
    f.cardReferral ? ensureCode(userId) : prisma.cardReferralCode.findUnique({ where: { userId } }),
    prisma.cardReferralBlock.findUnique({ where: { userId }, select: { id: true } }),
    prisma.cardReferral.findMany({ where: { referrerId: userId }, orderBy: { joinedAt: 'desc' }, include: { payout: { select: { status: true } } } }),
    prisma.cardReferralPayout.findMany({ where: { userId }, orderBy: { requestedAt: 'desc' } }),
    prisma.cardReferral.findUnique({ where: { refereeId: userId }, select: { referrer: { select: { firstName: true, lastName: true, fullName: true } }, status: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } }),
    prisma.cardLead.findUnique({ where: { userId }, select: { status: true } }),
  ]);
  const isBlockedNow = !!blocked;
  const unpaid = friends.filter((r) => r.status === 'approved' && !r.payoutId).sort((a, b) => (a.approvedAt?.getTime() ?? 0) - (b.approvedAt?.getTime() ?? 0));
  const prog = progress(unpaid.map((r) => r.rewardAmount), rules);
  const hasOpen = payouts.some((p) => p.status === 'requested' || p.status === 'checking');
  const paused = timing.bool('card.payoutsPaused');
  const cannot: PayoutRefusal | null = payoutRefusal({ blocked: isBlockedNow, paused, ready: prog.ready, hasOpenRequest: hasOpen, upiId: 'ok@upi' });
  const canEnterCode = f.cardReferral && !from && !!user
    && daysBetween(user.createdAt, now) <= rules.codeEntryDays
    && !['applied', 'issued', 'cancelled'].includes(lead?.status ?? '');
  return {
    programmeOn: f.cardReferral && !isBlockedNow,
    blocked: isBlockedNow,
    payoutsPaused: paused,
    code: f.cardReferral && !isBlockedNow ? codeRow?.code ?? null : null,
    link: f.cardReferral && !isBlockedNow && codeRow ? referralShareLink(codeRow.code) : null,
    linkOpens: codeRow?.linkOpens ?? 0,
    rules: { rewardPerFriend: rules.rewardPerFriend, friendsPerPayout: rules.friendsPerPayout, friendDays: rules.friendDays, payoutAmount: rules.rewardPerFriend * rules.friendsPerPayout },
    progress: prog,
    totals: {
      friends: friends.length,
      approved: friends.filter((r) => r.status === 'approved').length,
      paid: payouts.filter((p) => p.status === 'paid').reduce((a, p) => a + p.amount, 0),
      inRequest: payouts.filter((p) => p.status === 'requested' || p.status === 'checking').reduce((a, p) => a + p.amount, 0),
    },
    friends: friends.map((r) => ({
      id: r.id,
      name: r.friendName,
      status: r.status as ReferralStatus,
      reason: (r.reason as ReferralReason | null) ?? null,
      joinedAt: r.joinedAt,
      appliedAt: r.appliedAt,
      approvedAt: r.approvedAt,
      closedAt: r.closedAt,
      expiresAt: r.expiresAt,
      daysLeft: r.status === 'joined' || r.status === 'applied' ? Math.max(0, Math.ceil((r.expiresAt.getTime() - now.getTime()) / 86_400_000)) : null,
      reward: r.status === 'approved' ? r.rewardAmount : 0,
      paid: r.payout?.status === 'paid',
    })),
    payouts: payouts.map((p) => ({ id: p.id, amount: p.amount, friends: p.friends, status: p.status as PayoutStatus, reason: p.reason, upi: maskUpi(p.upiId), requestedAt: p.requestedAt, paidAt: p.paidAt })),
    canRequest: cannot === null,
    cannotReason: cannot,
    referredBy: from ? { name: friendLabel(from.referrer) } : null,
    canEnterCode,
  };
}

export async function requestPayout(userId: string, upiRaw: string, now = new Date()): Promise<{ ok: true; id: string; amount: number } | { ok: false; refusal: PayoutRefusal }> {
  await expireOldReferrals(now);
  const upiId = upiRaw.trim();
  const rules = cardRules();
  try {
    return await prisma.$transaction(async (tx) => {
      const [blocked, open, unpaid] = await Promise.all([
        tx.cardReferralBlock.findUnique({ where: { userId }, select: { id: true } }),
        tx.cardReferralPayout.findFirst({ where: { userId, status: { in: ['requested', 'checking'] } }, select: { id: true } }),
        tx.cardReferral.findMany({ where: { referrerId: userId, status: 'approved', payoutId: null }, orderBy: { approvedAt: 'asc' }, take: rules.friendsPerPayout }),
      ]);
      const refusal = payoutRefusal({ blocked: !!blocked, paused: timing.bool('card.payoutsPaused'), ready: unpaid.length >= rules.friendsPerPayout, hasOpenRequest: !!open, upiId });
      if (refusal) return { ok: false as const, refusal };
      const amount = unpaid.reduce((a, r) => a + r.rewardAmount, 0);
      const payout = await tx.cardReferralPayout.create({ data: { userId, amount, friends: unpaid.length, upiId, requestedAt: now } });
      const taken = await tx.cardReferral.updateMany({ where: { id: { in: unpaid.map((r) => r.id) }, payoutId: null, status: 'approved' }, data: { payoutId: payout.id } });
      if (taken.count !== unpaid.length) throw new Error('RACE'); // another request took one of these friends: roll back
      return { ok: true as const, id: payout.id, amount };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    if ((e instanceof Error && e.message === 'RACE') || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034')) return { ok: false, refusal: 'open_request' };
    throw e;
  }
}

// ── Admin ────────────────────────────────────────────────────────────────────

export async function adminSummary(now = new Date()) {
  await expireOldReferrals(now);
  const [byStatus, codes, leads, payouts, blocks, opens] = await Promise.all([
    prisma.cardReferral.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.cardReferral.findMany({ distinct: ['referrerId'], select: { referrerId: true } }),
    prisma.cardLead.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.cardReferralPayout.groupBy({ by: ['status'], _count: { _all: true }, _sum: { amount: true } }),
    prisma.cardReferralBlock.count(),
    prisma.cardReferralCode.aggregate({ _sum: { linkOpens: true } }),
  ]);
  const owed = await prisma.cardReferral.aggregate({ where: { status: 'approved', OR: [{ payoutId: null }, { payout: { status: { in: ['requested', 'checking'] } } }] }, _sum: { rewardAmount: true } });
  const n = (rows: { status: string; _count: { _all: number } }[], s: string) => rows.find((r) => r.status === s)?._count._all ?? 0;
  const f = cardFeatures();
  return {
    switches: {
      offerEnabled: timing.bool('card.offerEnabled'),
      popupEnabled: timing.bool('card.popupEnabled'),
      referralEnabled: timing.bool('card.referralEnabled'),
      payoutsPaused: timing.bool('card.payoutsPaused'),
      linkConfigured: !!cardOfferUrl(),
      live: f,
    },
    rules: cardRules(),
    referrals: { people: codes.length, linkOpens: opens._sum.linkOpens ?? 0, joined: n(byStatus, 'joined'), applied: n(byStatus, 'applied'), approved: n(byStatus, 'approved'), expired: n(byStatus, 'expired'), notApproved: n(byStatus, 'not_approved'), total: byStatus.reduce((a, r) => a + r._count._all, 0) },
    cards: { clicked: n(leads, 'clicked'), applied: n(leads, 'applied'), issued: n(leads, 'issued'), cancelled: n(leads, 'cancelled'), declined: n(leads, 'declined'), total: leads.reduce((a, r) => a + r._count._all, 0) },
    payouts: {
      waiting: n(payouts, 'requested') + n(payouts, 'checking'),
      paidCount: n(payouts, 'paid'),
      paidAmount: payouts.find((p) => p.status === 'paid')?._sum.amount ?? 0,
      owedAmount: owed._sum.rewardAmount ?? 0,
    },
    blocked: blocks,
  };
}

const PERSON = { select: { id: true, phone: true, fullName: true, firstName: true, lastName: true } } as const;
export const personName = (u: { fullName?: string | null; firstName?: string | null; lastName?: string | null } | null | undefined) =>
  (u?.fullName ?? [u?.firstName, u?.lastName].filter(Boolean).join(' ')).trim() || null;

function searchUsers(q: string): Prisma.UserWhereInput {
  const digits = q.replace(/\D/g, '');
  return { OR: [
    ...(digits.length >= 4 ? [{ phone: { contains: digits.slice(-10) } }] : []),
    { fullName: { contains: q, mode: 'insensitive' as const } },
    { firstName: { contains: q, mode: 'insensitive' as const } },
  ] };
}

export async function adminReferrals(o: { status?: string; search?: string; referrerId?: string; skip: number; take: number }) {
  await expireOldReferrals();
  const q = o.search?.trim();
  const where: Prisma.CardReferralWhereInput = {
    ...(o.status ? { status: o.status } : {}),
    ...(o.referrerId ? { referrerId: o.referrerId } : {}),
    ...(q ? { OR: [{ code: { contains: q.toUpperCase() } }, { referrer: searchUsers(q) }, { referee: searchUsers(q) }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.cardReferral.findMany({ where, orderBy: { joinedAt: 'desc' }, skip: o.skip, take: o.take, include: { referrer: PERSON, referee: PERSON, payout: { select: { id: true, status: true } } } }),
    prisma.cardReferral.count({ where }),
  ]);
  const blockedIds = new Set((await prisma.cardReferralBlock.findMany({ where: { userId: { in: rows.map((r) => r.referrerId) } }, select: { userId: true } })).map((b) => b.userId));
  const leads = new Map((await prisma.cardLead.findMany({ where: { userId: { in: rows.map((r) => r.refereeId).filter((x): x is string => !!x) } }, select: { userId: true, status: true } })).map((l) => [l.userId, l.status]));
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id, code: r.code, status: r.status, reason: r.reason, via: r.via, rewardAmount: r.rewardAmount,
      joinedAt: r.joinedAt, appliedAt: r.appliedAt, approvedAt: r.approvedAt, closedAt: r.closedAt, expiresAt: r.expiresAt, decidedBy: r.decidedBy,
      referrer: { id: r.referrer.id, phone: r.referrer.phone, name: personName(r.referrer), blocked: blockedIds.has(r.referrerId) },
      friend: r.referee ? { id: r.referee.id, phone: r.referee.phone, name: personName(r.referee) ?? r.friendName, cardStatus: leads.get(r.referee.id) ?? null } : { id: null, phone: null, name: `${r.friendName} (account deleted)`, cardStatus: null },
      payout: r.payout,
      // Same phone on both sides cannot happen (one account per number); the same person referring many in a day is worth a look.
    })),
  };
}

/** An admin's own decision on one referral (a correction). Approving by hand is allowed only while it is still open or expired. */
export async function adminDecideReferral(id: string, to: 'approved' | 'not_approved', reason: string, by: string, now = new Date()) {
  const r = await prisma.cardReferral.findUnique({ where: { id }, include: { payout: { select: { id: true, status: true } } } });
  if (!r) return { ok: false as const, error: 'Referral not found' };
  if (to === 'approved') {
    if (!['joined', 'applied', 'expired', 'not_approved'].includes(r.status)) return { ok: false as const, error: 'This referral is already approved' };
    await prisma.cardReferral.update({ where: { id }, data: { status: 'approved', reason: null, rewardAmount: cardRules().rewardPerFriend, approvedAt: now, closedAt: null, decidedBy: by } });
    return { ok: true as const };
  }
  if (r.payout?.status === 'paid') return { ok: false as const, error: 'This reward was already paid, so it cannot be taken back here' };
  await prisma.$transaction(async (tx) => {
    await tx.cardReferral.update({ where: { id }, data: { status: 'not_approved', reason: 'admin', rewardAmount: 0, closedAt: now, payoutId: null, decidedBy: `${by}: ${reason}`.slice(0, 200) } });
    if (r.payout && r.payout.status !== 'rejected') {
      await tx.cardReferral.updateMany({ where: { payoutId: r.payout.id }, data: { payoutId: null } });
      await tx.cardReferralPayout.update({ where: { id: r.payout.id }, data: { status: 'rejected', reason: 'One of the friends in this request was not approved. Your other friends still count.', decidedAt: now, decidedBy: by } });
    }
  });
  return { ok: true as const };
}

export async function adminCardLeads(o: { status?: string; search?: string; skip: number; take: number }) {
  const q = o.search?.trim();
  const where: Prisma.CardLeadWhereInput = { ...(o.status ? { status: o.status } : {}), ...(q ? { user: searchUsers(q) } : {}) };
  const [rows, total] = await Promise.all([
    prisma.cardLead.findMany({ where, orderBy: { lastClickAt: 'desc' }, skip: o.skip, take: o.take, include: { user: PERSON } }),
    prisma.cardLead.count({ where }),
  ]);
  const refs = new Map((await prisma.cardReferral.findMany({ where: { refereeId: { in: rows.map((r) => r.userId) } }, select: { refereeId: true, code: true, status: true } })).map((r) => [r.refereeId, r]));
  return {
    total,
    rows: rows.map((l) => ({
      userId: l.userId, phone: l.user.phone, name: personName(l.user), status: l.status, statusSource: l.statusSource, surface: l.surface, placement: l.placement,
      clicks: l.clicks, firstClickAt: l.firstClickAt, lastClickAt: l.lastClickAt, issuedAt: l.issuedAt, cancelledAt: l.cancelledAt, clickId: l.clickId,
      referral: refs.get(l.userId) ? { code: refs.get(l.userId)!.code, status: refs.get(l.userId)!.status } : null,
    })),
  };
}

/** The partner's sheet: `apply=false` only says what would happen. */
export async function applyStatusSheet(text: string, apply: boolean, by: string) {
  const parsed = parseStatusSheet(text);
  if (parsed.error) return { error: parsed.error, rows: [], counts: null };
  const phones = [...new Set(parsed.rows.map((r) => r.phone).filter((p): p is string => !!p))];
  const clickIds = [...new Set(parsed.rows.map((r) => r.clickId).filter((p): p is string => !!p))];
  const [users, byClick] = await Promise.all([
    prisma.user.findMany({ where: { phone: { in: phones } }, select: { id: true, phone: true, fullName: true, firstName: true, lastName: true } }),
    clickIds.length ? prisma.cardLead.findMany({ where: { clickId: { in: clickIds } }, select: { userId: true, clickId: true, user: PERSON } }) : [],
  ]);
  const userByPhone = new Map(users.map((u) => [u.phone, u]));
  const userByClick = new Map(byClick.map((l) => [l.clickId, l.user]));
  const leads = new Map((await prisma.cardLead.findMany({ where: { userId: { in: [...users.map((u) => u.id), ...byClick.map((l) => l.userId)] } }, select: { userId: true, status: true } })).map((l) => [l.userId, l.status as CardStatus]));
  const out: { line: number; phone: string | null; name: string | null; statusText: string; status: CardStatus | null; result: 'will_change' | 'changed' | 'no_change' | 'unknown_person' | 'unknown_status' | 'no_number'; referral: string | null }[] = [];
  const seen = new Set<string>();
  for (const row of parsed.rows) {
    const user = (row.clickId && userByClick.get(row.clickId)) || (row.phone && userByPhone.get(row.phone)) || null;
    const base = { line: row.line, phone: row.phone ?? user?.phone ?? null, name: personName(user), statusText: row.statusText, status: row.status, referral: null as string | null };
    if (!row.phone && !row.clickId) { out.push({ ...base, result: 'no_number' }); continue; }
    if (!user) { out.push({ ...base, result: 'unknown_person' }); continue; }
    if (!row.status) { out.push({ ...base, result: 'unknown_status' }); continue; }
    const current = leads.get(user.id);
    if ((current && !cardStatusMoves(current, row.status)) || seen.has(`${user.id}:${row.status}`)) { out.push({ ...base, result: 'no_change' }); continue; }
    seen.add(`${user.id}:${row.status}`);
    if (!apply) { out.push({ ...base, result: 'will_change' }); continue; }
    const done = await setCardStatus(user.id, row.status, 'sheet', by);
    leads.set(user.id, row.status);
    out.push({ ...base, result: done.changed ? 'changed' : 'no_change', referral: done.referral?.status ?? null });
  }
  const count = (r: string) => out.filter((o) => o.result === r).length;
  return { error: null, rows: out, counts: { rows: out.length, change: count(apply ? 'changed' : 'will_change'), noChange: count('no_change'), unknownPerson: count('unknown_person'), unknownStatus: count('unknown_status'), noNumber: count('no_number'), referralsApproved: out.filter((o) => o.referral === 'approved').length } };
}

export async function adminPayouts(o: { status?: string; search?: string; skip: number; take: number }) {
  const q = o.search?.trim();
  const where: Prisma.CardReferralPayoutWhereInput = {
    ...(o.status === 'waiting' ? { status: { in: ['requested', 'checking'] } } : o.status ? { status: o.status } : {}),
    ...(q ? { user: searchUsers(q) } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.cardReferralPayout.findMany({ where, orderBy: { requestedAt: 'desc' }, skip: o.skip, take: o.take, include: { user: PERSON, referrals: { select: { id: true, friendName: true, status: true, approvedAt: true, rewardAmount: true, refereeId: true } } } }),
    prisma.cardReferralPayout.count({ where }),
  ]);
  const ids = rows.map((r) => r.userId);
  const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const [paidYear, blocks] = await Promise.all([
    prisma.cardReferralPayout.groupBy({ by: ['userId'], where: { userId: { in: ids }, status: 'paid', paidAt: { gte: yearStart } }, _sum: { amount: true } }),
    prisma.cardReferralBlock.findMany({ where: { userId: { in: ids } }, select: { userId: true } }),
  ]);
  const paidBy = new Map(paidYear.map((p) => [p.userId, p._sum.amount ?? 0]));
  const blocked = new Set(blocks.map((b) => b.userId));
  return {
    total,
    rows: rows.map((p) => ({
      id: p.id, amount: p.amount, friends: p.friends, upiId: p.upiId, status: p.status, reason: p.reason, reference: p.reference, decidedBy: p.decidedBy,
      requestedAt: p.requestedAt, decidedAt: p.decidedAt, paidAt: p.paidAt,
      user: { id: p.user.id, phone: p.user.phone, name: personName(p.user), blocked: blocked.has(p.userId), paidThisYear: paidBy.get(p.userId) ?? 0 },
      // Above this in a year a tax check may be needed (the team's CA decides): shown as a warning, never a block.
      taxCheck: (paidBy.get(p.userId) ?? 0) + p.amount > 20_000,
      referrals: p.referrals.map((r) => ({ id: r.id, name: r.friendName, status: r.status, approvedAt: r.approvedAt, reward: r.rewardAmount })),
      next: payoutNext(p.status as PayoutStatus),
    })),
  };
}

export async function adminDecidePayout(id: string, to: 'checking' | 'paid' | 'rejected', i: { reference?: string; reason?: string }, by: string, now = new Date()) {
  const p = await prisma.cardReferralPayout.findUnique({ where: { id } });
  if (!p) return { ok: false as const, status: 404, error: 'Payout not found' };
  if (!payoutNext(p.status as PayoutStatus).includes(to)) return { ok: false as const, status: 409, error: `A payout that is ${p.status} cannot be marked ${to}` };
  if (to === 'paid' && !i.reference?.trim()) return { ok: false as const, status: 400, error: 'Enter the bank reference number of the payment' };
  if (to === 'rejected' && !i.reason?.trim()) return { ok: false as const, status: 400, error: 'Enter the reason the customer will see' };
  if (to === 'paid' && (await isBlocked(p.userId))) return { ok: false as const, status: 409, error: 'Referrals are switched off for this person. Switch them back on before paying.' };
  await prisma.$transaction(async (tx) => {
    // Guarded on the status we read, so two admins cannot both pay the same request.
    const done = await tx.cardReferralPayout.updateMany({
      where: { id, status: p.status },
      data: { status: to, decidedBy: by, decidedAt: now, ...(to === 'paid' ? { paidAt: now, reference: i.reference!.trim().slice(0, 80) } : {}), ...(to === 'rejected' ? { reason: i.reason!.trim().slice(0, 300) } : {}) },
    });
    if (done.count !== 1) throw new Error('CHANGED');
    // A refused request gives the friends back, so the person can ask again (for example with the right UPI ID).
    if (to === 'rejected') await tx.cardReferral.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
  }).catch((e) => { if (!(e instanceof Error && e.message === 'CHANGED')) throw e; });
  const after = await prisma.cardReferralPayout.findUnique({ where: { id }, select: { status: true } });
  if (after?.status !== to) return { ok: false as const, status: 409, error: 'Someone else changed this payout just now. Reload and look again.' };
  return { ok: true as const };
}

export async function adminBlocks() {
  const rows = await prisma.cardReferralBlock.findMany({ orderBy: { createdAt: 'desc' }, include: { user: PERSON } });
  return rows.map((b) => ({ userId: b.userId, phone: b.user.phone, name: personName(b.user), reason: b.reason, blockedBy: b.blockedBy, createdAt: b.createdAt }));
}

export async function findUserForAdmin(i: { userId?: string; phone?: string }) {
  if (i.userId) return prisma.user.findUnique({ where: { id: i.userId }, ...PERSON });
  const phone = i.phone ? tenDigits(i.phone) : null;
  return phone ? prisma.user.findUnique({ where: { phone }, ...PERSON }) : null;
}

export async function setBlocked(userId: string, blocked: boolean, reason: string, by: string) {
  if (!blocked) { await prisma.cardReferralBlock.deleteMany({ where: { userId } }); return; }
  await prisma.cardReferralBlock.upsert({ where: { userId }, create: { userId, reason: reason.slice(0, 300), blockedBy: by }, update: { reason: reason.slice(0, 300), blockedBy: by } });
}

/** One person, for the customer page: their card, who referred them, who they referred, their payouts. */
export async function adminPerson(userId: string) {
  const [summary, lead, block] = await Promise.all([
    referralSummary(userId),
    prisma.cardLead.findUnique({ where: { userId } }),
    prisma.cardReferralBlock.findUnique({ where: { userId } }),
  ]);
  const code = await prisma.cardReferralCode.findUnique({ where: { userId } });
  return { card: lead ? { status: lead.status, clicks: lead.clicks, firstClickAt: lead.firstClickAt, issuedAt: lead.issuedAt, cancelledAt: lead.cancelledAt, statusHistory: lead.statusHistory } : null, code: code?.code ?? null, linkOpens: code?.linkOpens ?? 0, block: block ? { reason: block.reason, blockedBy: block.blockedBy, createdAt: block.createdAt } : null, referredBy: summary.referredBy, progress: summary.progress, totals: summary.totals, friends: summary.friends, payouts: summary.payouts };
}

export { validUpi };
