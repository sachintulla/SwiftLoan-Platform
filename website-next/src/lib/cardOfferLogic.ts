// Pure rules for the novio credit card offer on the website (no React, no network): link building,
// what the server's answers mean, and remembering that an advertisement was closed.
// Network + hooks: lib/cardOffer.ts. Product rules: the card contract (server /api/card/*).

/** Where a tap came from. The server stores it with the click. */
export const CARD_PLACEMENTS = ['web_strip', 'web_banner', 'web_card_page', 'web_account'] as const;
export type CardPlacement = (typeof CARD_PLACEMENTS)[number];

/** Tells the server this is the website (authFetch sends it by itself; the signed-out call adds it). */
export const SURFACE_HEADER = { 'X-SwiftLoan-Surface': 'website' } as const;

const trimBase = (base: string) => base.replace(/\/+$/, '');

export function cardClickUrl(base: string): string {
  return `${trimBase(base)}/api/card/click`;
}

export function cardOfferUrl(base: string): string {
  return `${trimBase(base)}/api/card/offer`;
}

/** The install link for "refer friends": the server sends the phone to the Play Store / App Store. */
export function appInstallUrl(base: string): string {
  return `${trimBase(base)}/dl?campaign=card_referral`;
}

/** The card page, remembering which advertisement sent the visitor (`?from=`). */
export function cardPageHref(from?: CardPlacement): string {
  return from && from !== 'web_card_page' ? `/card?from=${from}` : '/card';
}

/** The placement to report for an Apply tap on the card page: the advertisement they came from, else the page itself. */
export function placementFromSearch(search: string | null | undefined): CardPlacement {
  let from: string | null = null;
  try {
    from = new URLSearchParams(search || '').get('from');
  } catch {
    from = null;
  }
  return (CARD_PLACEMENTS as readonly string[]).includes(from || '') ? (from as CardPlacement) : 'web_card_page';
}

/** The partner's address from POST /api/card/click, only if it is a real web address (never javascript: or data:). */
export function partnerUrlFrom(body: unknown): string | null {
  const url = (body as { data?: { url?: unknown } } | null)?.data?.url;
  if (typeof url !== 'string' || !url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface CardRewards {
  /** Whole rupees for each friend who gets the card. */
  rewardPerFriend: number;
  /** How many friends make one payout. */
  friendsPerPayout: number;
  /** Whole rupees paid each time that many friends get the card. */
  payoutAmount: number;
}

const positiveInt = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/** GET /api/card/offer → the three numbers, or null when any is missing (then the referral section is not shown: never a made-up number). */
export function parseCardRewards(data: unknown): CardRewards | null {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const rewardPerFriend = positiveInt(d.rewardPerFriend);
  const friendsPerPayout = positiveInt(d.friendsPerPayout);
  const payoutAmount = positiveInt(d.payoutAmount);
  return rewardPerFriend && friendsPerPayout && payoutAmount ? { rewardPerFriend, friendsPerPayout, payoutAmount } : null;
}

/** Whole rupees with Indian grouping: 23000 → "23,000". No ₹ sign (the copy carries it). */
export function rupees(n: number): string {
  return Math.round(n).toLocaleString('en-IN');
}

/** The count-up on the rewards heading: eased value at `elapsedMs` of `durationMs`. */
export function countUpValue(target: number, elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return target;
  const p = Math.min(1, Math.max(0, elapsedMs / durationMs));
  return Math.round(target * (1 - Math.pow(1 - p, 3)));
}

// ── Remembering a closed advertisement ───────────────────────────────────────────────────────────

/** The top strip: closed for this browser session (sessionStorage). */
export const STRIP_DISMISS_KEY = 'sl_card_strip_closed';
/** The home page banner: closed for 24 hours (localStorage). */
export const BANNER_DISMISS_KEY = 'sl_card_banner_closed';
export const BANNER_DISMISS_MS = 24 * 60 * 60 * 1000;

type StoreLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Remember the close. Never throws (private mode, storage full, storage blocked). */
export function rememberDismissed(store: StoreLike | null | undefined, key: string, now: number): void {
  try {
    store?.setItem(key, String(now));
  } catch {
    /* closed for this page view only */
  }
}

/**
 * Was it closed, and does that still count? `ttlMs` omitted = for as long as the storage keeps it
 * (a session). A stored value that is unreadable, in the future, or older than `ttlMs` does not count.
 */
export function isDismissed(store: StoreLike | null | undefined, key: string, now: number, ttlMs?: number): boolean {
  try {
    const raw = store?.getItem(key);
    if (raw == null) return false;
    const at = Number(raw);
    if (!Number.isFinite(at) || at <= 0 || at > now) return false;
    if (ttlMs == null) return true;
    if (now - at < ttlMs) return true;
    store?.removeItem(key);
    return false;
  } catch {
    return false;
  }
}
