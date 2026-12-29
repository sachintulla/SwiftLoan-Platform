/**
 * Credit card offer + card referral programme: the rules (pure, no database). Tested in cardReferral.test.ts.
 *
 * The offer: SwiftLoan shows a partner's FD-backed credit card (novio / DCB Bank) and sends the person to the
 * partner's page. The referral: a person shares their code; the friend joins SwiftLoan with it; the referral is
 * APPROVED only when the partner says the friend's card is ISSUED. Each approved friend is worth a fixed reward
 * (whole rupees) and the reward is paid each time a set number of friends are approved.
 */

export const CARD_STATUSES = ['clicked', 'applied', 'issued', 'cancelled', 'declined'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const REFERRAL_STATUSES = ['joined', 'applied', 'approved', 'expired', 'not_approved'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const PAYOUT_STATUSES = ['requested', 'checking', 'paid', 'rejected'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** Plain words for the admin and for clients that have no wording of their own. */
export const CARD_STATUS_LABELS: Record<CardStatus, string> = {
  clicked: 'Opened the card page',
  applied: 'Applied for the card',
  issued: 'Card issued',
  cancelled: 'Card cancelled',
  declined: 'Not given the card',
};
export const REFERRAL_STATUS_LABELS: Record<ReferralStatus, string> = {
  joined: 'Not applied yet',
  applied: 'Waiting for card',
  approved: 'Approved',
  expired: 'Expired',
  not_approved: 'Not approved',
};
export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  requested: 'Requested',
  checking: 'Checking',
  paid: 'Paid',
  rejected: 'Rejected',
};

/** Why a referral was closed without a reward. The app shows its own sentence for each. */
export const REFERRAL_REASONS = ['card_cancelled', 'card_declined', 'had_card_before', 'rule_broken', 'admin'] as const;
export type ReferralReason = (typeof REFERRAL_REASONS)[number];

export interface ReferralRules {
  rewardPerFriend: number;
  friendsPerPayout: number;
  friendDays: number;
  codeEntryDays: number;
}

/** A code as typed or pasted: upper case, only letters and digits. Null when it cannot be a code. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length >= 6 && c.length <= 12 ? c : null;
}

/** How a friend is shown to the person who referred them: first name + initial, never a phone number. */
export function friendLabel(u: { firstName?: string | null; lastName?: string | null; fullName?: string | null }): string {
  const words = (u.fullName ?? [u.firstName, u.lastName].filter(Boolean).join(' ')).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'Your friend';
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const first = cap(words[0]);
  return words.length > 1 ? `${first} ${words[words.length - 1].charAt(0).toUpperCase()}.` : first;
}

export type CodeRefusal =
  | 'programme_off' | 'invalid_code' | 'own_code' | 'already_referred' | 'referrer_blocked'
  | 'account_too_old' | 'already_has_card' | 'mutual';

/** May this person join with this code? `null` = yes. Checked again on the server at the moment of saving. */
export function codeRefusal(i: {
  programmeOn: boolean;
  codeOwnerId: string | null;
  userId: string;
  alreadyReferred: boolean;
  ownerBlocked: boolean;
  accountAgeDays: number;
  codeEntryDays: number;
  cardStatus: CardStatus | null;
  /** The code's owner was themself brought in by this person. */
  ownerReferredByUser: boolean;
}): CodeRefusal | null {
  if (!i.programmeOn) return 'programme_off';
  if (!i.codeOwnerId) return 'invalid_code';
  if (i.codeOwnerId === i.userId) return 'own_code';
  if (i.alreadyReferred) return 'already_referred';
  if (i.ownerBlocked) return 'referrer_blocked';
  if (i.ownerReferredByUser) return 'mutual';
  if (i.cardStatus === 'applied' || i.cardStatus === 'issued' || i.cardStatus === 'cancelled') return 'already_has_card';
  if (i.accountAgeDays > i.codeEntryDays) return 'account_too_old';
  return null;
}

export const CODE_REFUSAL_TEXT: Record<CodeRefusal, string> = {
  programme_off: 'Referrals are not open right now.',
  invalid_code: 'That code is not valid. Please check it and try again.',
  own_code: 'You cannot use your own code.',
  already_referred: 'A referral code is already saved on your account.',
  referrer_blocked: 'That code is not valid. Please check it and try again.',
  account_too_old: 'A referral code can only be added soon after you join SwiftLoan.',
  already_has_card: 'You have already applied for the card, so a code cannot be added now.',
  mutual: 'You cannot use the code of a friend you referred.',
};

/**
 * What a change in the friend's CARD status does to their referral. Returns the patch, or null for no change.
 * Only `issued` approves; a later `cancelled` takes an unpaid reward back.
 */
export function referralAfterCard(
  r: { status: ReferralStatus; paid: boolean; expiresAt: Date },
  card: CardStatus,
  rules: Pick<ReferralRules, 'rewardPerFriend'>,
  now: Date,
): { status: ReferralStatus; reason?: ReferralReason | null; rewardAmount?: number; stamp?: 'appliedAt' | 'approvedAt' | 'closedAt' } | null {
  const open = r.status === 'joined' || r.status === 'applied';
  if (card === 'issued') {
    if (!open) return null;
    if (r.expiresAt.getTime() < now.getTime()) return { status: 'expired', stamp: 'closedAt' };
    return { status: 'approved', reason: null, rewardAmount: rules.rewardPerFriend, stamp: 'approvedAt' };
  }
  if (card === 'applied') return r.status === 'joined' ? { status: 'applied', stamp: 'appliedAt' } : null;
  if (card === 'declined') return open ? { status: 'not_approved', reason: 'card_declined', stamp: 'closedAt' } : null;
  if (card === 'cancelled') {
    if (open) return { status: 'not_approved', reason: 'card_cancelled', stamp: 'closedAt' };
    if (r.status === 'approved' && !r.paid) return { status: 'not_approved', reason: 'card_cancelled', rewardAmount: 0, stamp: 'closedAt' };
    return null;
  }
  return null;
}

export interface Progress {
  /** Friends approved and not yet part of a payout. */
  approvedUnpaid: number;
  friendsPerPayout: number;
  /** Friends counted toward the NEXT payout (0 … friendsPerPayout). */
  towardNext: number;
  friendsToGo: number;
  /** Whole rupees earned and not yet in a payout. */
  earned: number;
  /** Whole rupees the next payout would be. */
  nextPayout: number;
  ready: boolean;
}

export function progress(approvedUnpaidRewards: number[], rules: Pick<ReferralRules, 'friendsPerPayout'>): Progress {
  const n = approvedUnpaidRewards.length;
  const per = Math.max(1, rules.friendsPerPayout);
  const ready = n >= per;
  const towardNext = ready ? per : n;
  const batch = approvedUnpaidRewards.slice(0, per);
  return {
    approvedUnpaid: n,
    friendsPerPayout: per,
    towardNext,
    friendsToGo: Math.max(0, per - n),
    earned: approvedUnpaidRewards.reduce((a, b) => a + b, 0),
    nextPayout: ready ? batch.reduce((a, b) => a + b, 0) : 0,
    ready,
  };
}

export type PayoutRefusal = 'blocked' | 'paused' | 'not_enough_friends' | 'open_request' | 'bad_upi';

export function payoutRefusal(i: { blocked: boolean; paused: boolean; ready: boolean; hasOpenRequest: boolean; upiId: string }): PayoutRefusal | null {
  if (i.blocked) return 'blocked';
  if (i.paused) return 'paused';
  if (i.hasOpenRequest) return 'open_request';
  if (!i.ready) return 'not_enough_friends';
  if (!validUpi(i.upiId)) return 'bad_upi';
  return null;
}

export const PAYOUT_REFUSAL_TEXT: Record<PayoutRefusal, string> = {
  blocked: 'Rewards are on hold for your account. Please contact support.',
  paused: 'Reward payouts are paused for now. Your rewards are safe; please try again later.',
  not_enough_friends: 'You can ask for your reward once enough friends have got the card.',
  open_request: 'Your last reward request is still being checked.',
  bad_upi: 'Enter a valid UPI ID, for example name@bank.',
};

/** name@handle: 2-256 chars before the @, a bank handle after. */
export function validUpi(raw: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(raw.trim());
}

/** What an admin may do to a payout in each state. */
export function payoutNext(status: PayoutStatus): PayoutStatus[] {
  if (status === 'requested') return ['checking', 'paid', 'rejected'];
  if (status === 'checking') return ['paid', 'rejected'];
  return [];
}

// ── The partner's status sheet ───────────────────────────────────────────────

/** A status word from the partner's sheet → our card status. Unknown words → null (the row is listed, not applied). */
export function cardStatusFromText(raw: string): CardStatus | null {
  const t = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!t) return null;
  if (/(cancel|closed|close |surrender|terminated|blocked)/.test(t)) return 'cancelled';
  if (/(reject|declin|not eligible|failed|vkyc rejected)/.test(t)) return 'declined';
  if (/(issued|activated|active|approved|card generated|delivered|dispatched|completed|success)/.test(t)) return 'issued';
  if (/(applied|application|in progress|pending|initiated|started|kyc|fd |fd$|lead|submitted|login)/.test(t)) return 'applied';
  return null;
}

export function tenDigits(raw: string): string | null {
  const d = raw.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

export interface SheetRow { line: number; phone: string | null; statusText: string; status: CardStatus | null; clickId: string | null }

/** The longest line and sheet we read: anything past these is cut, so a huge upload cannot keep the server busy. */
const MAX_LINE_CHARS = 20_000;
const MAX_SHEET_CHARS = 2_000_000;

function splitCsvLine(raw: string): string[] {
  const line = typeof raw === 'string' ? raw.slice(0, MAX_LINE_CHARS) : '';
  const end = Math.min(line.length, MAX_LINE_CHARS);
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < end; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t' || ch === ';') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/**
 * Reads the partner's sheet pasted or uploaded as text (comma, tab or semicolon separated, heading row required).
 * It needs a status column and a mobile column (or our click ID column).
 */
export function parseStatusSheet(input: string): { rows: SheetRow[]; error: string | null } {
  if (typeof input !== 'string') return { rows: [], error: 'The sheet needs a heading row and at least one row.' };
  const text = input.slice(0, MAX_SHEET_CHARS);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], error: 'The sheet needs a heading row and at least one row.' };
  const head = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const phoneCol = find(/(mobile|phone|msisdn|contact)/);
  const statusCol = find(/status|stage/);
  const clickCol = find(/(click|sub ?id|reference|ref ?id|utm_content)/);
  if (statusCol < 0) return { rows: [], error: 'No "status" column was found in the heading row.' };
  if (phoneCol < 0 && clickCol < 0) return { rows: [], error: 'No "mobile" column was found in the heading row.' };
  const rows: SheetRow[] = [];
  for (let i = 1; i < lines.length && rows.length < 5000; i++) {
    const c = splitCsvLine(lines[i]);
    const statusText = c[statusCol] ?? '';
    rows.push({
      line: i + 1,
      phone: phoneCol >= 0 ? tenDigits(c[phoneCol] ?? '') : null,
      statusText,
      status: cardStatusFromText(statusText),
      clickId: clickCol >= 0 && c[clickCol] ? c[clickCol] : null,
    });
  }
  return { rows, error: null };
}

/** A card status only moves forward, except that an issued card may later be cancelled. */
export function cardStatusMoves(from: CardStatus, to: CardStatus): boolean {
  if (from === to) return false;
  const rank: Record<CardStatus, number> = { clicked: 0, applied: 1, declined: 2, issued: 3, cancelled: 4 };
  if (from === 'declined') return to === 'applied' || to === 'issued'; // they tried again
  return rank[to] > rank[from];
}

/** The partner link the person is sent to, with our click ID added when a parameter name is configured. */
export function cardLink(base: string, clickId: string | null, param: string | null): string {
  if (!clickId || !param) return base;
  try {
    const u = new URL(base);
    u.searchParams.set(param, clickId);
    return u.toString();
  } catch {
    return base;
  }
}

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000);
}
