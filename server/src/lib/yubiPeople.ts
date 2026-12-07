/**
 * ONE Yubi record per person (owner, 2026-12-07). Pure (no database); tested in yubiPeople.test.ts. Database side:
 * yubiPeopleDb.ts.
 *
 * Until now a `PartnerReferral` was made for every APPLICATION, so a person with five applications was five leads at
 * Yubi (1,498 people on prod), and the admin showed only the referrals whose owner had opened Yubi's pages (100 of
 * 6,582). Yubi works on every lead we send (it calls them, and reports by webhook), so every person sent counts.
 *
 * Nothing is merged or deleted: Yubi keeps sending webhooks for each old referral id, and each must still find its
 * row. A person's record is READ as their PRIMARY referral; the rest stay as history. Which one (owner, 2026-12-07):
 *   - a referral that reached a lender APPLICATION or beyond (application started, rejected, approved, disbursed)
 *     always speaks, the furthest first: a disbursed loan is never hidden behind a newer "new lead";
 *   - otherwise Yubi's LATEST answer wins: the newest referral Yubi has said something about. An offer from four days
 *     ago does not outrank today's "lead rejected" (a person sent six times got both).
 */
import { yubiOutcome, YUBI_CODES, type YubiOutcome } from './yubiStatus.js';

/** How far a Yubi status is. 0 = no word from Yubi yet, or a code we have never seen. */
const OUTCOME_RANK: Record<YubiOutcome, number> = { lead: 1, no_offers: 2, offer: 3, in_progress: 4, rejected: 5, approved: 6, disbursed: 7 };

export function yubiRank(status: string | null | undefined): number {
  const o = yubiOutcome(status);
  return o ? OUTCOME_RANK[o] : 0;
}

/** Statuses after which Yubi will say nothing more about a referral: not asked about again. */
export function yubiFinished(status: string | null | undefined): boolean {
  const o = yubiOutcome(status);
  return o === 'disbursed' || o === 'rejected' || o === 'no_offers';
}

/** The finished status codes, for a database filter ("not one of these" = still worth asking about). */
export const YUBI_FINISHED_CODES: readonly string[] = YUBI_CODES.filter((c) => yubiFinished(c));

export interface ReferralLike {
  id: string;
  userId: string;
  lastStatus: string | null;
  appliedAt: Date | null;
  createdAt: Date;
}

const time = (d: Date | null | undefined) => (d ? d.getTime() : 0);

/** From here on a referral is real progress with a lender, and outranks anything newer that is only a lead answer. */
const PROGRESS_RANK = OUTCOME_RANK.in_progress;

/**
 * The referral that speaks for the person. With lender progress on any referral: the furthest (then the one the person
 * opened Yubi with, then the newest). Without: the newest referral Yubi has answered; if Yubi has answered none, the
 * newest. Null for an empty list.
 */
export function pickPrimary<T extends ReferralLike>(list: T[]): T | null {
  let best: T | null = null;
  const progress = list.filter((r) => yubiRank(r.lastStatus) >= PROGRESS_RANK);
  if (progress.length) {
    for (const r of progress) {
      if (!best) { best = r; continue; }
      const d = yubiRank(r.lastStatus) - yubiRank(best.lastStatus);
      if (d > 0) { best = r; continue; }
      if (d < 0) continue;
      const opened = Number(!!r.appliedAt) - Number(!!best.appliedAt);
      if (opened > 0) { best = r; continue; }
      if (opened < 0) continue;
      if (time(r.createdAt) > time(best.createdAt)) best = r;
    }
    return best;
  }
  const answered = list.filter((r) => (r.lastStatus ?? '').trim());
  for (const r of answered.length ? answered : list) {
    if (!best || time(r.createdAt) > time(best.createdAt)) best = r;
  }
  return best;
}

export interface YubiPerson<T extends ReferralLike = ReferralLike> {
  userId: string;
  /** The referral shown for this person. */
  primary: T;
  /** True when the person opened Yubi's pages from our app or website on ANY of their referrals. */
  opened: boolean;
  /** How many referrals we sent Yubi for this person (more than 1 = sent again before one-per-person shipped). */
  referrals: number;
  /** When we first sent the person to Yubi. */
  firstSentAt: Date;
  /** The latest thing the person or we did: they opened Yubi, or we sent a referral. Used to sort and to filter by date. */
  activityAt: Date;
}

/** Every person once, newest activity first. */
export function groupYubiPeople<T extends ReferralLike>(rows: T[]): YubiPerson<T>[] {
  const byUser = new Map<string, T[]>();
  for (const r of rows) {
    const list = byUser.get(r.userId);
    if (list) list.push(r); else byUser.set(r.userId, [r]);
  }
  const out: YubiPerson<T>[] = [];
  for (const [userId, list] of byUser) {
    const primary = pickPrimary(list)!;
    let first = list[0].createdAt;
    let activity = 0;
    let opened = false;
    for (const r of list) {
      if (time(r.createdAt) < time(first)) first = r.createdAt;
      activity = Math.max(activity, time(r.createdAt), time(r.appliedAt));
      if (r.appliedAt) opened = true;
    }
    out.push({ userId, primary, opened, referrals: list.length, firstSentAt: first, activityAt: new Date(activity) });
  }
  return out.sort((a, b) => time(b.activityAt) - time(a.activityAt) || (a.userId < b.userId ? -1 : 1));
}

/** The status chip a person sits under: Yubi's own latest word, or "waiting" when Yubi has said nothing yet. */
export function yubiChipOf(p: { primary: { lastStatus: string | null } }): string {
  return (p.primary.lastStatus ?? '').trim() || 'waiting';
}

export interface YubiPeopleFilter {
  /** A Yubi status code, or "waiting". Empty = every status. */
  status?: string | null;
  /** "1" = only people who opened Yubi's pages; "0" = only people sent in the background; anything else = everyone. */
  opened?: string | null;
  /** Only these people (the page's search matched them). Undefined = no search. */
  userIds?: string[] | null;
  from?: Date | null;
  to?: Date | null;
}

/** The people matching the page's filters. `status` is applied last, so the chips can be counted without it. */
export function filterYubiPeople<T extends ReferralLike>(people: YubiPerson<T>[], f: YubiPeopleFilter, opts: { ignoreStatus?: boolean } = {}): YubiPerson<T>[] {
  const ids = f.userIds ? new Set(f.userIds) : null;
  const status = (f.status ?? '').trim();
  const from = f.from ? f.from.getTime() : null;
  const to = f.to ? f.to.getTime() : null;
  return people.filter((p) => {
    if (ids && !ids.has(p.userId)) return false;
    if (f.opened === '1' && !p.opened) return false;
    if (f.opened === '0' && p.opened) return false;
    const at = p.activityAt.getTime();
    if (from !== null && at < from) return false;
    if (to !== null && at > to) return false;
    if (!opts.ignoreStatus && status && yubiChipOf(p) !== status) return false;
    return true;
  });
}

/** How many people sit under each chip, and how the slice splits between opened and background. */
export function countYubiPeople(people: YubiPerson[]): { total: number; opened: number; background: number; byStatus: Record<string, number> } {
  const byStatus: Record<string, number> = {};
  let opened = 0;
  for (const p of people) {
    const k = yubiChipOf(p);
    byStatus[k] = (byStatus[k] ?? 0) + 1;
    if (p.opened) opened += 1;
  }
  return { total: people.length, opened, background: people.length - opened, byStatus };
}

/**
 * What Yubi says about a person across all their referrals, in the words of lib/yubiStatus.ts: the status of their
 * primary referral (pickPrimary: lender progress first, otherwise Yubi's latest answer).
 */
export function bestYubiOutcome(rows: { lastStatus: string | null; createdAt: Date; appliedAt?: Date | null }[]): YubiOutcome | null {
  const primary = pickPrimary(rows.map((r, i) => ({ id: String(i), userId: '', lastStatus: r.lastStatus, createdAt: r.createdAt, appliedAt: r.appliedAt ?? null })));
  return yubiOutcome(primary?.lastStatus);
}
