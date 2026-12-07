/**
 * Asks Yubi for the latest status of people we sent in the BACKGROUND (at the eligibility check) and who never opened
 * Yubi's pages (owner, 2026-12-07). Yubi works on those leads too (it calls them) and normally reports by webhook, but
 * a missed webhook leaves a disbursed loan showing as "new lead". People who opened Yubi are checked by statusPoller.
 *
 * Pace (owner): at most 20 calls a minute, one at a time, about 2.5 seconds apart. Every referral is stamped when it is
 * asked about, so a run can stop at any point and the next one carries on where it stopped; nothing is asked twice
 * within `yubi.backgroundEveryHours`. Finished referrals (disbursed, rejected, no offers) are never asked about.
 * Off unless Admin → Timings → `yubi.backgroundCheckEnabled` (the script passes `force` for a first, small run).
 */
import { prisma } from './prisma.js';
import { timing } from './timings.js';
import { scoped } from './log.js';
import { yubiEnabled, refreshReferral } from './yubiReferral.js';
import { YUBI_FINISHED_CODES } from './yubiPeople.js';

const log = scoped('yubi-background');
const GAP_MS = 2_500;
const MAX_PER_RUN = 20;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface YubiBackgroundResult {
  /** Why nothing ran, when nothing ran. */
  skipped?: 'yubi_off' | 'switched_off' | 'already_running';
  asked: number;
  changed: { id: string; from: string | null; to: string | null }[];
  failed: number;
  /** How many are still waiting for their turn after this run. */
  remaining: number;
}

let running = false;

function dueWhere(now: Date) {
  const recheckBefore = new Date(now.getTime() - timing.num('yubi.backgroundEveryHours') * 3_600_000);
  const notOlderThan = new Date(now.getTime() - timing.num('yubi.backgroundMaxAgeDays') * 86_400_000);
  return {
    provider: 'ympl',
    appliedAt: null,
    ymplReferralId: { not: null },
    createdAt: { gte: notOlderThan },
    AND: [
      { OR: [{ lastStatus: null }, { lastStatus: { notIn: [...YUBI_FINISHED_CODES] } }] },
      { OR: [{ lastStatusCheckedAt: null }, { lastStatusCheckedAt: { lt: recheckBefore } }] },
    ],
  };
}

export async function yubiBackgroundTick(opts: { force?: boolean; limit?: number; gapMs?: number; now?: Date } = {}): Promise<YubiBackgroundResult> {
  const none = { asked: 0, changed: [], failed: 0, remaining: 0 };
  if (!yubiEnabled()) return { ...none, skipped: 'yubi_off' };
  if (!opts.force && !timing.bool('yubi.backgroundCheckEnabled')) return { ...none, skipped: 'switched_off' };
  if (running) return { ...none, skipped: 'already_running' };
  running = true;
  try {
    const now = opts.now ?? new Date();
    const limit = Math.max(1, Math.min(MAX_PER_RUN, opts.limit ?? timing.num('yubi.backgroundPerMinute')));
    const where = dueWhere(now);
    const due = await prisma.partnerReferral.findMany({
      where,
      // Never asked first, then the ones asked longest ago; newest people first among those never asked.
      orderBy: [{ lastStatusCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: limit,
    });
    const out: YubiBackgroundResult = { ...none, changed: [] };
    for (let i = 0; i < due.length; i += 1) {
      const ref = due[i];
      if (i > 0) await sleep(opts.gapMs ?? GAP_MS);
      try {
        const r = await refreshReferral(ref);
        if (r.asked) out.asked += 1;
        if (r.asked && r.journeyStatus == null) out.failed += 1;
        else if ((r.journeyStatus ?? null) !== (ref.lastStatus ?? null)) out.changed.push({ id: ref.id, from: ref.lastStatus ?? null, to: r.journeyStatus ?? null });
      } catch (e) {
        out.failed += 1;
        log.warn('yubi background check failed', { referralId: ref.id, error: (e as Error).message });
      }
      // Stamped whatever the answer, so a failing referral is not asked about again on the next run.
      await prisma.partnerReferral.update({ where: { id: ref.id }, data: { lastStatusCheckedAt: new Date() } }).catch(() => {});
    }
    out.remaining = await prisma.partnerReferral.count({ where: dueWhere(now) });
    if (out.asked) log.info('yubi background check', { asked: out.asked, changed: out.changed.length, failed: out.failed, remaining: out.remaining });
    return out;
  } finally {
    running = false;
  }
}
