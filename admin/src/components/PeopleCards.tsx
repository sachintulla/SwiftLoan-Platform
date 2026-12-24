'use client';
import { StatCard } from '@/components/ui';
import { inrCompact, num } from '@/lib/format';

/** The header cards' numbers, from the server (lib/peopleMetrics.ts CARD_GROUPS). Offer received = EVERYONE who got an offer
 *  (`gotOffer`, owner 2026-12-11); In progress and Disbursed are parts of it. Offer received + Rejected = Applied. */
export interface PeopleCardNumbers {
  total: number; applied: number; appliedPct: number; notApplied: number;
  offerReceived: number; offerReceivedPct: number;
  gotOffer?: number; gotOfferPct?: number;
  inProgress: number; inProgressPct: number; readyToDisburse: number;
  disbursed: number; disbursedPct: number;
  rejected: number; rejectedPct: number;
}

/** "By Yubi" for one loan; "CREDIT SEA 2 · Yubi 1" when there are several, biggest first. */
export function disbursedLenders(by?: Record<string, number> | null): string {
  const rows = Object.entries(by ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (rows.length === 1 && rows[0][1] === 1) return `By ${rows[0][0]}`;
  return rows.map(([name, n]) => `${name} ${num(n)}`).join(' · ');
}

/** Six cards, the same on the Dashboard and the Customers page (owner, 2026-12-09). */
export default function PeopleCards({ c, disbursedBy, totalDisbursed = 0, totalFoot }: {
  c: PeopleCardNumbers; disbursedBy?: Record<string, number> | null; totalDisbursed?: number; totalFoot?: string;
}) {
  const of = (pct: number) => `${pct}% of ${num(c.applied)}`;
  const got = c.gotOffer ?? c.offerReceived + c.inProgress + c.disbursed;
  const gotPct = c.gotOfferPct ?? (c.applied > 0 ? Math.min(100, Math.round((got / c.applied) * 1000) / 10) : 0);
  const paidOut = totalDisbursed > 0 ? `${inrCompact(totalDisbursed)} paid out` : '';
  return (
    <>
      <StatCard label="Total customers" value={num(c.total)} icon="◉" tone="teal"
        foot={totalFoot ?? `${num(c.notApplied)} not applied yet`} />
      <StatCard label="Applied" value={num(c.applied)} icon="▤" tone="blue" foot={`${c.appliedPct}% of ${num(c.total)}`} />
      {/* Everyone who got an offer; the next two cards are parts of it (an older server sends no gotOffer: add the parts). */}
      <StatCard label="Offer received" value={<span className="stat-value-hi">{num(got)}</span>} icon="★" tone="green"
        foot={`${of(gotPct)} · ${num(c.offerReceived)} yet to apply`} />
      <StatCard label="In progress" value={num(c.inProgress)} icon="➜" tone="blue"
        foot={`of ${num(got)} with offers${c.readyToDisburse > 0 ? ` · ${num(c.readyToDisburse)} ready to disburse` : ''}`} />
      <StatCard label="Disbursed" value={num(c.disbursed)} icon="✓" tone="green"
        foot={c.disbursed > 0 ? [disbursedLenders(disbursedBy), paidOut].filter(Boolean).join(' · ') || `of ${num(got)} with offers` : 'None yet'} />
      <StatCard label="Rejected" value={num(c.rejected)} icon="✕" tone="red" foot={of(c.rejectedPct)} />
    </>
  );
}
