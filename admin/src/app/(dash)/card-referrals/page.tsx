'use client';
// Card referrals: the novio credit card offer and the refer-and-earn programme, on one page.
//   Top  - the four switches and the rules (Timings settings; super admins change them), then the summary cards.
//   Then - four lists, picked with tabs kept in the address (?tab=applications | payouts | blocks).
// Data: GET /api/admin/card/summary and the lists under /api/admin/card/*. Every count comes from the server.
import React, { useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Card, StatCard, TableSkeleton } from '@/components/ui';
import { useAdminRole } from '@/components/SuperAdminOnly';
import { inr, num } from '@/lib/format';
import { TABS, tabFromSearch, type Summary, type TabKey } from '@/lib/cardReferrals';
import SwitchesPanel from '@/components/cardReferrals/SwitchesPanel';
import ReferralsTab from '@/components/cardReferrals/ReferralsTab';
import ApplicationsTab from '@/components/cardReferrals/ApplicationsTab';
import PayoutsTab from '@/components/cardReferrals/PayoutsTab';
import BlocksTab from '@/components/cardReferrals/BlocksTab';
import '@/components/listActions.css';
import './card-referrals.css';

export default function CardReferralsPage() {
  const role = useAdminRole();
  const { data, error, isLoading, mutate } = useSWR('/api/admin/card/summary', swrFetcher, { refreshInterval: 60_000 });
  const summary = data?.data as Summary | undefined;
  const reload = useCallback(async () => { await mutate(); }, [mutate]);

  const [tab, setTab] = useState<TabKey>('referrals');
  // Read the address after the first render (the server render has no address bar).
  useEffect(() => { setTab(tabFromSearch(window.location.search)); }, []);
  const pick = (t: TabKey) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === 'referrals') url.searchParams.delete('tab'); else url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.pathname + url.search);
  };

  const counts: Record<TabKey, number | undefined> = {
    referrals: summary?.referrals.total, applications: summary?.cards.total, payouts: summary?.payouts.waiting, blocks: summary?.blocked,
  };
  const labels = summary?.labels;

  return (
    <div className="page">
      <h1 className="page-title">Card referrals</h1>
      <p className="page-sub">novio credit card offer and the refer-and-earn programme.</p>

      {error && !summary ? (
        <Card className="mt-16"><div className="empty">Could not load the summary - {(error as Error).message}<div><button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => mutate()}>Retry</button></div></div></Card>
      ) : isLoading || !summary ? (
        <Card className="mt-16"><div aria-busy="true"><TableSkeleton rows={4} cols={4} /></div></Card>
      ) : (
        <>
          <SwitchesPanel summary={summary} role={role} reload={reload} />
          <div className="cr-cards">
            <StatCard label="People referring" value={num(summary.referrals.people)} foot="shared a code that a friend used" />
            <StatCard label="Link opens" value={num(summary.referrals.linkOpens)} foot="times a referral link was opened" />
            <StatCard label="Friends joined" value={num(summary.referrals.total)} foot={`${num(summary.referrals.approved)} approved · ${num(summary.referrals.joined + summary.referrals.applied)} in progress`} />
            <StatCard label="Cards issued" value={num(summary.cards.issued)} foot={`of ${num(summary.cards.total)} who opened the card page`} />
            <StatCard label="Rewards owed" value={inr(summary.payouts.owedAmount)} foot="earned and not paid yet" />
            <StatCard label="Rewards paid" value={inr(summary.payouts.paidAmount)} foot={`${num(summary.payouts.paidCount)} payout${summary.payouts.paidCount === 1 ? '' : 's'}`} />
            <div className={summary.payouts.waiting > 0 ? 'cr-hot' : undefined}>
              <StatCard label="Waiting payouts" value={num(summary.payouts.waiting)}
                foot={summary.payouts.waiting > 0 ? <button type="button" className="adm-link-btn" onClick={() => pick('payouts')}>Open the requests</button> : 'no request is waiting'} />
            </div>
            <StatCard label="Switched-off people" value={num(summary.blocked)} foot="referrals switched off by an admin" />
          </div>
        </>
      )}

      <div className="tab-bar cr-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`tab-item ${tab === t.key ? 'active' : ''}`} onClick={() => pick(t.key)}>
            {t.label}
            {counts[t.key] != null ? <span className="tab-count">{t.key === 'payouts' ? `${num(counts[t.key])} waiting` : num(counts[t.key])}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'referrals' ? <ReferralsTab labels={labels} role={role} onChanged={reload} /> : null}
      {tab === 'applications' ? <ApplicationsTab labels={labels} role={role} onChanged={reload} /> : null}
      {tab === 'payouts' ? <PayoutsTab labels={labels} role={role} onChanged={reload} /> : null}
      {tab === 'blocks' ? <BlocksTab role={role} onChanged={reload} /> : null}
    </div>
  );
}
