'use client';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import PeopleCards, { type PeopleCardNumbers } from '@/components/PeopleCards';
import PeopleDailyChart from '@/components/PeopleDailyChart';
import LenderBars from '@/components/LenderBars';
import OutcomePie from '@/components/OutcomePie';
import DashboardTables from '@/components/DashboardTables';
import MetaAdsStrip from '@/components/costs/MetaAdsStrip';

/** People counted once, by the shared rules (server lib/peopleMetrics.ts). The Customers page shows the same numbers. */
interface People {
  total: number; checked: number; gotOffers: number; gotOffersPct: number; noOffers: number; noOffersPct: number;
  tappedApply: number; appliedLender: number; appliedLenderPct: number; rejected: number; rejectedPct: number;
  approved: number; disbursed: number;
  /** Who said no to the Rejected people (server lib/peopleMetrics.ts rejectedSourceOf). Revasure is never part of it. */
  rejectedBy?: { aurix_and_yubi: number; aurix: number; yubi: number };
  /** Loans disbursed, by the lender that paid out (server lib/peopleMetrics.ts disbursedLenderOf). */
  disbursedBy?: Record<string, number>;
  /** The header cards (groups that add up; server lib/peopleMetrics.ts CARD_GROUPS). */
  cards: PeopleCardNumbers;
}
interface Overview {
  stats: { totalUsers: number; totalApplications: number; requestedAmountPeople: number; totalDisbursed: number; people: People };
}

export default function OverviewPage() {
  const { data, isLoading } = useSWR('/api/admin/dashboard/overview', swrFetcher, { refreshInterval: 15000 });
  const o = data?.data as Overview | undefined;

  return (
    <div className="page">
      <h1 className="page-title">Dashboard</h1>

      {/* Six cards that add up (owner, 2026-12-09): Offer received + In progress + Disbursed + Rejected = Applied. Shared with Customers. */}
      <div className="dash-cards-wrap"><div className="dash-cards">
        {isLoading || !o ? (
          Array.from({ length: 6 }).map((_, i) => <div key={i} className="stat"><div className="skeleton" style={{ height: 46 }} /></div>)
        ) : (
          <PeopleCards c={o.stats.people.cards} disbursedBy={o.stats.people.disbursedBy} totalDisbursed={o.stats.totalDisbursed} />
        )}
      </div></div>

      {/* What Meta ads cost (owner, 2026-12-04): today, yesterday, all time, cost per install and per new customer. */}
      <MetaAdsStrip />

      <div style={{ marginTop: 16 }}>
        <PeopleDailyChart />
      </div>

      {/* Right under the Daily activity graph. Two tables: who was active today (left) and the share of users at each stage (right, narrow). */}
      <div style={{ marginTop: 16 }}>
        <DashboardTables />
      </div>

      {/* The lender chart, with the overall outcome pie on its right (under it on a narrow screen). */}
      <div className="dash-lenders" style={{ marginTop: 16 }}>
        <LenderBars />
        <OutcomePie />
      </div>
    </div>
  );
}
