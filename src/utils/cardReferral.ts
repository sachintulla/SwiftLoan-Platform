/**
 * Small rules behind the card offer and card referrals, kept out of the screens so they are unit-tested
 * (__tests__/cardReferralUtils.test.ts): the referral code that arrives with an install link, when the
 * banner and the pop-up may show, the UPI ID check, and the texts a person shares.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const CARD_KEYS = {
  /** A friend's code that came with the install link, waiting for the person to sign in. */
  pendingCode: 'swiftloan.card.pendingCode',
  /** When the Home banner's X was tapped (hidden for 24 hours). */
  bannerClosedAt: 'swiftloan.card.bannerClosedAt',
  /** When the pop-up was last shown on this install. */
  popupAt: 'swiftloan.card.popupAt',
} as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const BANNER_HIDE_MS = 24 * HOUR_MS;
/** The pop-up never appears in the first moments of Home being on screen. */
export const POPUP_DELAY_MS = 2000;

// ── The code that comes with an install link ──────────────────────────────────────────────

/** A referral code as the server makes them ("SWIFT7K4Q"); anything else is not kept. */
export function cleanReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length >= 4 && code.length <= 16 ? code : null;
}

export async function savePendingReferralCode(raw: unknown): Promise<boolean> {
  const code = cleanReferralCode(raw);
  if (!code) return false;
  await AsyncStorage.setItem(CARD_KEYS.pendingCode, code).catch(() => {});
  return true;
}

export async function loadPendingReferralCode(): Promise<string | null> {
  return cleanReferralCode(await AsyncStorage.getItem(CARD_KEYS.pendingCode).catch(() => null));
}

export async function clearPendingReferralCode(): Promise<void> {
  await AsyncStorage.removeItem(CARD_KEYS.pendingCode).catch(() => {});
}

/** An error that came back from the server (it has an HTTP status); anything else never reached it. */
const isServerAnswer = (e: unknown): boolean =>
  !!e && typeof e === 'object' && typeof (e as { status?: unknown }).status === 'number' && (e as { status: number }).status > 0;

export type PendingCodeResult =
  | { outcome: 'none' }
  | { outcome: 'applied'; referrerName: string }
  | { outcome: 'refused' }
  | { outcome: 'kept' };

/**
 * Right after login (and at app start when already signed in): send the code that came with the install link.
 *  - saved        → forget the code, tell the caller the friend's name (a short toast);
 *  - refused      → forget it without a word (own code, too old an account, already referred …);
 *  - never reached the server, or the server itself failed (5xx) → keep it for the next login.
 * One attempt at a time, so a login and a restored session cannot send it twice.
 */
let applying = false;
export async function applyPendingReferralCode(
  apply: (code: string, via: 'link') => Promise<{ referrerName?: string | null }>,
): Promise<PendingCodeResult> {
  if (applying) return { outcome: 'none' };
  applying = true;
  try {
    const code = await loadPendingReferralCode();
    if (!code) return { outcome: 'none' };
    try {
      const r = await apply(code, 'link');
      await clearPendingReferralCode();
      return { outcome: 'applied', referrerName: String(r?.referrerName ?? '').trim() };
    } catch (e) {
      const status = isServerAnswer(e) ? (e as { status: number }).status : 0;
      // 401 = the session was not ready yet; 5xx = the server's own trouble. Neither is a refusal of the code.
      if (status === 0 || status === 401 || status >= 500) return { outcome: 'kept' };
      await clearPendingReferralCode();
      return { outcome: 'refused' };
    }
  } finally {
    applying = false;
  }
}

// ── When the banner and the pop-up may show ────────────────────────────────────────────────

/** The banner stays hidden for 24 hours after its X was tapped. */
export function bannerHidden(closedAt: number | null, now: number): boolean {
  return closedAt != null && closedAt > 0 && now - closedAt < BANNER_HIDE_MS && now >= closedAt;
}

/** The pop-up is due when it was never shown, or last shown at least `everyDays` days ago. */
export function popupDue(lastShownAt: number | null, everyDays: number, now: number): boolean {
  if (lastShownAt == null || !(lastShownAt > 0) || lastShownAt > now) return true;
  const days = Number.isFinite(everyDays) && everyDays >= 0 ? everyDays : 7;
  return now - lastShownAt >= days * DAY_MS;
}

const readTime = async (key: string): Promise<number | null> => {
  const n = Number(await AsyncStorage.getItem(key).catch(() => null));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const writeTime = (key: string, at: number): Promise<void> => AsyncStorage.setItem(key, String(at)).catch(() => {});

export const loadBannerClosedAt = (): Promise<number | null> => readTime(CARD_KEYS.bannerClosedAt);
export const saveBannerClosedAt = (at: number = Date.now()): Promise<void> => writeTime(CARD_KEYS.bannerClosedAt, at);
export const loadPopupShownAt = (): Promise<number | null> => readTime(CARD_KEYS.popupAt);
export const savePopupShownAt = (at: number = Date.now()): Promise<void> => writeTime(CARD_KEYS.popupAt, at);

// ── UPI ID ─────────────────────────────────────────────────────────────────────────────────

/** The same rule as the server's: name@bank. */
const UPI_ID = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
export const isValidUpiId = (v: string): boolean => UPI_ID.test((v || '').trim());

// ── Texts ──────────────────────────────────────────────────────────────────────────────────

/** Fill `{name}` style places in a translated sentence. A value that is missing leaves the place empty. */
export function fillText(template: string, values: Record<string, string | number | null | undefined>): string {
  return String(template ?? '').replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key] ?? '') : whole,
  );
}

/** The message a person sends to a friend (they send it themselves, from WhatsApp or the share sheet). */
export function referralShareText(template: string, code: string, link: string): string {
  return fillText(template, { code, link }).trim();
}

export const whatsappUrl = (text: string): string => `whatsapp://send?text=${encodeURIComponent(text)}`;

/** "Ravi K." → "Ravi": the name used inside a sentence. */
export const firstNameOf = (name: string): string => (name || '').trim().split(/\s+/)[0] || '';

/** "18 Dec" (India style, no year: these are recent dates). Empty for a missing or unreadable date. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// ── What to say when the server refuses ────────────────────────────────────────────────────

/** Refusal code (`data.refusal`, or `cannotReason`) → the key of its sentence in the app's language. */
const REFUSAL_KEYS: Record<string, string> = {
  programme_off: 'rfRefProgrammeOff', invalid_code: 'rfRefInvalid', own_code: 'rfRefOwn', already_referred: 'rfRefAlready',
  referrer_blocked: 'rfRefBlocked', account_too_old: 'rfRefTooOld', already_has_card: 'rfRefHasCard', mutual: 'rfRefMutual',
  bad_upi: 'rfUpiBad', blocked: 'rfBlocked', paused: 'rfStatePaused', not_enough_friends: 'rfRefNotEnough', open_request: 'rfRefOpenRequest',
};

/**
 * The sentence shown when a referral call fails. In English it is the server's own `message` (the most
 * precise one). The server answers in English only, so in Hindi and Telugu the refusal CODE picks the app's
 * own translated sentence. A call that never reached the server gets the screen's own `fallback`.
 */
export function referralErrorText(e: unknown, fallback: string, t: Record<string, string>, lang: string): string {
  if (!isServerAnswer(e)) return fallback;
  const err = e as { status: number; message?: unknown; refusal?: unknown };
  if (lang === 'en' && typeof err.message === 'string' && err.message) return err.message;
  const key = typeof err.refusal === 'string' ? REFUSAL_KEYS[err.refusal] : undefined;
  return (key && t[key]) || fallback;
}
