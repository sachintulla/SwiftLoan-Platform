// Card referrals page (app/(dash)/card-referrals) and the customer page's "Card & referrals" tab: the words, colours and
// small rules. Pure (no React, no network). The numbers and lists all come from the server (/api/admin/card/*); the four
// switches and the rules are ordinary Timings settings saved through /api/admin/timings.
import type { StatusTone } from '@/lib/format';

// ── what the server sends ────────────────────────────────────────────────────────────────────────────────────────
export type StatusKind = 'card' | 'referral' | 'payout';
export type Labels = Partial<Record<StatusKind, Record<string, string>>>;

export interface Switches {
  offerEnabled: boolean; popupEnabled: boolean; referralEnabled: boolean; payoutsPaused: boolean; linkConfigured: boolean;
  live: { cardOffer: boolean; cardPopup: boolean; cardPopupEveryDays: number; cardReferral: boolean };
}
export interface Rules { rewardPerFriend: number; friendsPerPayout: number; friendDays: number; codeEntryDays: number }
export interface Summary {
  switches: Switches;
  rules: Rules;
  referrals: { people: number; linkOpens: number; joined: number; applied: number; approved: number; expired: number; notApproved: number; total: number };
  cards: { clicked: number; applied: number; issued: number; cancelled: number; declined: number; total: number };
  payouts: { waiting: number; paidCount: number; paidAmount: number; owedAmount: number };
  blocked: number;
  labels?: Labels;
}

export interface ReferralRow {
  id: string; code: string; status: string; reason: string | null; via: string | null; rewardAmount: number;
  joinedAt: string | null; appliedAt: string | null; approvedAt: string | null; closedAt: string | null; expiresAt: string | null; decidedBy: string | null;
  referrer: { id: string; phone: string | null; name: string; blocked: boolean };
  friend: { id: string | null; phone: string | null; name: string | null; cardStatus: string | null };
  payout: { id: string; status: string } | null;
}
export interface ApplicationRow {
  userId: string; phone: string | null; name: string | null; status: string; statusSource: string | null; surface: string | null; placement: string | null;
  clicks: number; firstClickAt: string | null; lastClickAt: string | null; issuedAt: string | null; cancelledAt: string | null; clickId: string | null;
  referral: { code: string; status: string } | null;
}
export interface PayoutRow {
  id: string; amount: number; friends: number; upiId: string | null; status: string; reason: string | null; reference: string | null; decidedBy: string | null;
  requestedAt: string | null; decidedAt: string | null; paidAt: string | null;
  user: { id: string; phone: string | null; name: string; blocked: boolean; paidThisYear: number };
  taxCheck: boolean;
  referrals: { id: string; name: string | null; status: string; approvedAt: string | null; reward: number }[];
  next: string[];
}
export interface BlockRow { userId: string; phone: string | null; name: string; reason: string | null; blockedBy: string | null; createdAt: string }

export interface SheetRow { line: number; phone: string | null; name: string | null; statusText: string | null; status: string | null; result: string; referral: unknown }
export interface SheetCounts { rows: number; change: number; noChange: number; unknownPerson: number; unknownStatus: number; noNumber: number; referralsApproved: number }
export interface SheetResult { applied: boolean; counts: SheetCounts; rows: SheetRow[] }

/** GET /api/admin/card/people/:userId (the friends and payouts are the same shapes the app shows the person). */
export interface PersonFriend {
  id: string; name: string | null; status: string; reason: string | null; joinedAt: string | null; appliedAt: string | null; approvedAt: string | null;
  closedAt: string | null; expiresAt: string | null; daysLeft: number | null; reward: number; paid: boolean;
}
export interface PersonPayout { id: string; amount: number; friends: number; status: string; reason: string | null; upi: string | null; requestedAt: string | null; paidAt: string | null }
export interface Person {
  card: { status: string; clicks: number; firstClickAt: string | null; issuedAt: string | null; cancelledAt: string | null; statusHistory: unknown } | null;
  code: string | null; linkOpens: number;
  block: { reason: string | null; blockedBy: string | null; createdAt: string } | null;
  referredBy: { name: string } | null;
  progress: { approvedUnpaid: number; friendsPerPayout: number; towardNext: number; friendsToGo: number; earned: number; nextPayout: number; ready: boolean } | null;
  totals: { friends: number; approved: number; paid: number; inRequest: number } | null;
  friends: PersonFriend[];
  payouts: PersonPayout[];
}

// ── status words and colours ─────────────────────────────────────────────────────────────────────────────────────
/** Used when the summary carries no `labels` (the server's own words win when it does). */
export const DEFAULT_LABELS: Record<StatusKind, Record<string, string>> = {
  referral: { joined: 'Not applied yet', applied: 'Waiting for card', approved: 'Approved', expired: 'Expired', not_approved: 'Not approved' },
  card: { clicked: 'Opened the card page', applied: 'Applied for the card', issued: 'Card issued', cancelled: 'Card cancelled', declined: 'Not given the card' },
  payout: { requested: 'Requested', checking: 'Checking', paid: 'Paid', rejected: 'Rejected' },
};

/** The order the statuses are listed in a filter. */
export const STATUS_ORDER: Record<StatusKind, string[]> = {
  referral: ['joined', 'applied', 'approved', 'expired', 'not_approved'],
  card: ['clicked', 'applied', 'issued', 'cancelled', 'declined'],
  payout: ['requested', 'checking', 'paid', 'rejected'],
};

export function statusLabel(kind: StatusKind, status: string | null | undefined, labels?: Labels | null): string {
  if (!status) return '—';
  const fromServer = labels?.[kind]?.[status];
  if (typeof fromServer === 'string' && fromServer.trim()) return fromServer;
  return DEFAULT_LABELS[kind][status] ?? status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// Project rule: approved / issued / paid green, applied / checking blue, joined / requested / clicked amber or grey,
// expired grey, not approved / cancelled / declined / rejected red.
const TONES: Record<StatusKind, Record<string, StatusTone>> = {
  referral: { joined: 'amber', applied: 'blue', approved: 'green', expired: 'grey', not_approved: 'red' },
  card: { clicked: 'grey', applied: 'blue', issued: 'green', cancelled: 'red', declined: 'red' },
  payout: { requested: 'amber', checking: 'blue', paid: 'green', rejected: 'red' },
};
export function statusTone(kind: StatusKind, status: string | null | undefined): StatusTone {
  return (status && TONES[kind][status]) || 'grey';
}

/** The choices of a list's status drop-down ("All statuses" first). The payouts list also has "Waiting" = requested + checking. */
export function statusOptions(kind: StatusKind, labels?: Labels | null): { value: string; label: string }[] {
  const own = STATUS_ORDER[kind].map((s) => ({ value: s, label: statusLabel(kind, s, labels) }));
  return kind === 'payout'
    ? [{ value: 'waiting', label: 'Waiting' }, { value: '', label: 'All statuses' }, ...own]
    : [{ value: '', label: 'All statuses' }, ...own];
}

const REASONS: Record<string, string> = {
  card_cancelled: "The friend's card was cancelled",
  card_declined: 'The friend was not given the card',
  had_card_before: 'The friend already had the card',
  rule_broken: 'A rule was broken',
  admin: 'Changed by an admin',
};
/** Why a referral was not approved, in plain words. An unknown code is shown as it is (it may be a sentence an admin typed). */
export function reasonText(reason: string | null | undefined): string | null {
  if (!reason || !reason.trim()) return null;
  return REASONS[reason] ?? reason;
}

// ── dates (India time) ───────────────────────────────────────────────────────────────────────────────────────────
const IST = 'Asia/Kolkata';
const valid = (iso: string | Date | null | undefined): Date | null => {
  if (!iso) return null;
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? null : d;
};
/** "22 Oct 2026", India time. */
export function istDate(iso: string | Date | null | undefined): string {
  const d = valid(iso);
  return d ? d.toLocaleDateString('en-IN', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}
/** "22 Oct 2026, 3:07 pm", India time. */
export function istDateTime(iso: string | Date | null | undefined): string {
  const d = valid(iso);
  return d ? d.toLocaleString('en-IN', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) : '—';
}

const DAY_MS = 86_400_000;
/** Whole days until the referral expires (0 = it ends within the day). null when there is no date. */
export function daysLeft(expiresAt: string | null | undefined, now: number = Date.now()): number | null {
  const d = valid(expiresAt);
  if (!d) return null;
  return Math.max(0, Math.ceil((d.getTime() - now) / DAY_MS));
}
/** The "Days left" column. Only a referral that is still open (joined / applied) is counting down. */
export function daysLeftText(status: string, expiresAt: string | null | undefined, now: number = Date.now()): string {
  if (status !== 'joined' && status !== 'applied') return '—';
  const d = valid(expiresAt);
  if (!d) return '—';
  if (d.getTime() <= now) return 'Time is up';
  const n = daysLeft(expiresAt, now) as number;
  return n <= 1 ? 'Last day' : `${n} days left`;
}
/** Colour of the days-left text: red for the last three days. */
export function daysLeftUrgent(status: string, expiresAt: string | null | undefined, now: number = Date.now()): boolean {
  if (status !== 'joined' && status !== 'applied') return false;
  const n = daysLeft(expiresAt, now);
  return n != null && n <= 3;
}

// ── roles ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Switches, rules, referral corrections, payouts and switching a person off: super admins only. */
export const isSuperAdmin = (role: string | null | undefined) => role === 'super_admin';
/** Card status by hand and the status sheet: admins and super admins. */
export const canChangeCards = (role: string | null | undefined) => role === 'super_admin' || role === 'admin';

// ── payouts ──────────────────────────────────────────────────────────────────────────────────────────────────────
export type PayoutAction = 'checking' | 'paid' | 'rejected';
const PAYOUT_ACTIONS: PayoutAction[] = ['checking', 'paid', 'rejected'];
export const PAYOUT_ACTION_LABEL: Record<PayoutAction, string> = { checking: 'Start checking', paid: 'Mark paid', rejected: 'Reject' };

/** What this admin may do with a payout: the steps the server allows next (`next`), and only for a super admin. */
export function payoutActions(role: string | null | undefined, next: readonly string[] | null | undefined): PayoutAction[] {
  if (!isSuperAdmin(role)) return [];
  return PAYOUT_ACTIONS.filter((a) => (next ?? []).includes(a));
}
/** What is missing before a payout step can be sent (null = ready). */
export function payoutProblem(action: PayoutAction, input: { reference?: string; reason?: string }): string | null {
  if (action === 'paid' && !(input.reference ?? '').trim()) return 'Enter the bank reference number.';
  if (action === 'rejected' && (input.reason ?? '').trim().length < 3) return 'Write the reason. The customer will see it.';
  return null;
}
export function payoutBody(action: PayoutAction, input: { reference?: string; reason?: string }): { status: PayoutAction; reference?: string; reason?: string } {
  if (action === 'paid') return { status: 'paid', reference: (input.reference ?? '').trim() };
  if (action === 'rejected') return { status: 'rejected', reason: (input.reason ?? '').trim() };
  return { status: 'checking' };
}
export const TAX_CHECK_TEXT = "This person's rewards pass ₹20,000 this year. Check with accounts before paying.";

// ── card status by hand ──────────────────────────────────────────────────────────────────────────────────────────
export type CardChange = 'applied' | 'issued' | 'cancelled' | 'declined';
export const CARD_CHANGES: CardChange[] = ['applied', 'issued', 'cancelled', 'declined'];
/**
 * The changes offered for a card at `from`: a status only moves forward (clicked → applied → not given → issued →
 * cancelled), and someone who was not given the card may apply again. The server has the same rule and is the authority
 * (it answers 409 with a sentence when a change is not allowed).
 */
export function cardChangesFrom(from: string | null | undefined): CardChange[] {
  const rank: Record<string, number> = { clicked: 0, applied: 1, declined: 2, issued: 3, cancelled: 4 };
  if (from === 'declined') return ['applied', 'issued'];
  const at = from != null && from in rank ? rank[from] : -1;
  return CARD_CHANGES.filter((to) => rank[to] > at);
}
/** What each change does, said before it is made. `referred` = this person joined with someone's code. */
export function cardChangeConfirm(to: CardChange, referred: boolean): string {
  switch (to) {
    case 'applied': return referred
      ? "Marking the card as applied moves this friend's referral to waiting for the card."
      : 'Marking the card as applied records that this person sent the card application.';
    case 'issued': return referred
      ? "Marking the card as issued approves this friend's referral and adds the reward to the referrer."
      : 'Marking the card as issued records that this person has the card. Nobody referred them, so no reward is added.';
    case 'cancelled': return referred
      ? "Marking the card as cancelled closes this friend's referral as not approved, unless its reward was already paid."
      : 'Marking the card as cancelled records that this person no longer has the card.';
    default: return referred
      ? "Marking the card as not given closes this friend's referral as not approved."
      : 'Marking the card as not given records that the partner turned this person down.';
  }
}

const SOURCES: Record<string, string> = { click: 'Tapped Apply', sheet: 'Status sheet', admin: 'Set by an admin' };
/** How we know the card's status. */
export function sourceText(source: string | null | undefined): string {
  if (!source) return '—';
  return SOURCES[source] ?? source;
}
const PLACEMENTS: Record<string, string> = {
  home_banner: 'Home banner', popup: 'Pop-up', card_screen: 'Card screen', profile: 'Profile',
  web_strip: 'Top strip', web_banner: 'Banner', web_card_page: 'Card page', web_account: 'Account',
};
/** Where the person tapped: "App · Home banner". */
export function whereText(surface: string | null | undefined, placement: string | null | undefined): string {
  const s = surface === 'website' ? 'Website' : surface === 'app' ? 'App' : surface || '';
  const p = placement ? PLACEMENTS[placement] ?? placement.replace(/_/g, ' ') : '';
  return [s, p].filter(Boolean).join(' · ') || '—';
}

// ── the partner's status sheet ───────────────────────────────────────────────────────────────────────────────────
const SHEET_RESULTS: Record<string, { text: string; tone: StatusTone }> = {
  will_change: { text: 'Will change', tone: 'blue' },
  changed: { text: 'Changed', tone: 'green' },
  no_change: { text: 'No change', tone: 'grey' },
  unknown_person: { text: 'Person not found', tone: 'amber' },
  unknown_status: { text: 'Status word not understood', tone: 'amber' },
  no_number: { text: 'No mobile number', tone: 'amber' },
};
export function sheetResult(result: string | null | undefined): { text: string; tone: StatusTone } {
  return (result && SHEET_RESULTS[result]) || { text: result || '—', tone: 'grey' };
}
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;
/** The Apply button of a preview. */
export function sheetApplyLabel(counts: SheetCounts | null | undefined): string {
  const n = counts?.change ?? 0;
  return n > 0 ? `Apply ${many(n, 'change', 'changes')}` : 'Nothing to apply';
}
/** One sentence for a preview or a finished upload. */
export function sheetSummary(res: SheetResult): string {
  const c = res.counts;
  const skipped = c.unknownPerson + c.unknownStatus + c.noNumber;
  const tail = `${many(c.noChange, 'row', 'rows')} with no change, ${many(skipped, 'row', 'rows')} skipped`;
  return res.applied
    ? `${many(c.change, 'card status', 'card statuses')} changed, ${many(c.referralsApproved, 'referral', 'referrals')} approved. ${tail}.`
    : `${many(c.rows, 'row', 'rows')} read: ${many(c.change, 'change', 'changes')} to make. ${tail}.`;
}
export const SHEET_FORMAT_TEXT = 'A heading row with a mobile column and a status column.';

// ── switches and rules (Timings settings) ────────────────────────────────────────────────────────────────────────
export type SwitchField = 'offerEnabled' | 'popupEnabled' | 'referralEnabled' | 'payoutsPaused';
export interface SwitchDef { field: SwitchField; key: string; title: string; about: string; on: string; off: string; turnOn: string; turnOff: string }
export const SWITCHES: SwitchDef[] = [
  {
    field: 'offerEnabled', key: 'card.offerEnabled', title: 'Show the credit card offer',
    about: 'The novio credit card banner, pop-up and card page in the app and on the website.',
    on: 'Switch the credit card offer on?', off: 'Switch the credit card offer off?',
    turnOn: 'The card banner, pop-up and card page will be shown in the app and on the website.',
    turnOff: 'Nothing about the card will be shown anywhere, and the refer-and-earn screens are hidden with it. Friends already in progress still count and rewards already earned are still paid.',
  },
  {
    field: 'popupEnabled', key: 'card.popupEnabled', title: 'Show the pop-up in the app',
    about: 'The pop-up advertisement on the app Home screen. Off = only the Home banner is shown.',
    on: 'Switch the pop-up on?', off: 'Switch the pop-up off?',
    turnOn: 'The app will show the card pop-up on Home again.',
    turnOff: 'The app will stop showing the card pop-up. The Home banner stays.',
  },
  {
    field: 'referralEnabled', key: 'card.referralEnabled', title: 'Referral programme',
    about: 'Refer and earn in the app: people share a code and earn when a friend gets the card.',
    on: 'Switch the referral programme on?', off: 'Switch the referral programme off?',
    turnOn: 'People will be able to share their code and new friends will be accepted.',
    turnOff: 'No new friends will be accepted. Friends already in progress still count and rewards already earned are still paid.',
  },
  {
    field: 'payoutsPaused', key: 'card.payoutsPaused', title: 'Pause reward payouts',
    about: 'On = nobody can ask for a reward payout. Rewards keep adding up meanwhile.',
    on: 'Pause reward payouts?', off: 'Allow reward payouts again?',
    turnOn: 'Nobody will be able to ask for a payout until this is switched off. Rewards keep adding up, and requests already made can still be paid.',
    turnOff: 'People with enough approved friends will be able to ask for their payout again.',
  },
];
export function switchConfirm(def: SwitchDef, to: boolean): { title: string; message: string; confirmLabel: string } {
  return { title: to ? def.on : def.off, message: to ? def.turnOn : def.turnOff, confirmLabel: to ? 'Switch on' : 'Switch off' };
}
/** The body of PUT /api/admin/timings for one switch (the same shape the Timings page sends). */
export function switchSaveBody(key: string, value: boolean): { changes: Record<string, boolean> } {
  return { changes: { [key]: value } };
}

/** Notices above the switches: what stops the settings from being live. */
export function switchNotices(s: Switches | null | undefined): { tone: 'red' | 'amber'; text: string }[] {
  if (!s) return [];
  const out: { tone: 'red' | 'amber'; text: string }[] = [];
  if (!s.linkConfigured) out.push({ tone: 'red', text: 'The partner link is not set on the server (CARD_OFFER_URL), so the offer cannot be shown.' });
  if (!s.offerEnabled && s.referralEnabled) out.push({ tone: 'amber', text: 'Referrals need the card offer to be on.' });
  return out;
}
/** What customers actually get right now, in words. */
export function liveLines(s: Switches): { label: string; on: boolean; text: string }[] {
  return [
    { label: 'Card offer', on: s.live.cardOffer, text: s.live.cardOffer ? 'Showing' : 'Not showing' },
    { label: 'App pop-up', on: s.live.cardPopup, text: s.live.cardPopup ? `Showing, again after ${s.live.cardPopupEveryDays} day${s.live.cardPopupEveryDays === 1 ? '' : 's'}` : 'Not showing' },
    { label: 'Referral programme', on: s.live.cardReferral, text: s.live.cardReferral ? 'Open' : 'Closed' },
    { label: 'Reward payouts', on: !s.payoutsPaused, text: s.payoutsPaused ? 'Paused' : 'Open' },
  ];
}

export type RuleField = keyof Rules;
export const RULES: { field: RuleField; key: string; label: string; unit: string; money?: boolean }[] = [
  { field: 'rewardPerFriend', key: 'card.rewardPerFriend', label: 'Reward for each friend who gets the card', unit: 'rupees', money: true },
  { field: 'friendsPerPayout', key: 'card.friendsPerPayout', label: 'Friends needed for one payout', unit: 'friends' },
  { field: 'friendDays', key: 'card.friendDays', label: 'Days for the friend to get the card', unit: 'days' },
  { field: 'codeEntryDays', key: 'card.codeEntryDays', label: 'Days a new user can enter a code', unit: 'days' },
];
/**
 * What to save for the edited rules: only the numbers that changed. `errors` (by field) when a value is not a whole
 * number of 1 or more; the server checks its own limits and answers per setting key (see `ruleErrorsFromServer`).
 */
export function rulesSave(current: Rules, draft: Record<RuleField, string>): { changes: Record<string, number>; errors: Partial<Record<RuleField, string>> } {
  const changes: Record<string, number> = {};
  const errors: Partial<Record<RuleField, string>> = {};
  for (const r of RULES) {
    const raw = (draft[r.field] ?? '').trim();
    const n = Number(raw);
    if (raw === '' || !Number.isInteger(n) || n < 1) { errors[r.field] = 'Enter a whole number of 1 or more'; continue; }
    if (n !== current[r.field]) changes[r.key] = n;
  }
  return { changes, errors };
}
/** The server's per-setting errors ({ 'card.friendDays': '…' }) by rule field. */
export function ruleErrorsFromServer(errors: Record<string, string> | null | undefined): Partial<Record<RuleField, string>> {
  const out: Partial<Record<RuleField, string>> = {};
  for (const r of RULES) if (errors?.[r.key]) out[r.field] = errors[r.key];
  return out;
}

// ── page tabs (kept in the address as ?tab=) ─────────────────────────────────────────────────────────────────────
export type TabKey = 'referrals' | 'applications' | 'payouts' | 'blocks';
export const TABS: { key: TabKey; label: string }[] = [
  { key: 'referrals', label: 'Referrals' },
  { key: 'applications', label: 'Card applications' },
  { key: 'payouts', label: 'Reward payouts' },
  { key: 'blocks', label: 'Switched off' },
];
export function tabFromSearch(search: string | null | undefined): TabKey {
  const t = new URLSearchParams(search ?? '').get('tab');
  return TABS.some((x) => x.key === t) ? (t as TabKey) : 'referrals';
}

/** A 10-digit Indian mobile number out of whatever was typed (+91, spaces, dashes); null when it is not one. */
export function cleanMobile(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** The card's status history as stored ([{ status, at, source, by }]), newest first; anything unreadable is dropped. */
export function cardHistory(raw: unknown): { status: string; at: string | null; source: string | null; by: string | null }[] {
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).status === 'string')
    .map((x) => ({ status: x.status as string, at: str(x.at), source: str(x.source), by: str(x.by) }))
    .reverse();
}
