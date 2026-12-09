'use client';
// Dashboard: "Marketing cost" (owner, 2026-12-09: no ad-network name in the heading), the ad account's own numbers since the ads started (owner, 2026-12-09). One panel read left to right:
// what we spent → installs → sign-ups → Apply taps (each with what one cost, and the share that reached the next step), then today.
// The numbers are the same as Cost analysis → Meta ads with "All time" (same API rows); the panel opens that page.
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Card } from '@/components/ui';
import { count, rupees, rupeesWhole, type MetaDashboard } from '@/lib/metaCosts';
import './metaCosts.css';

const share = (a: number, b: number) => (b > 0 ? `${Math.min(100, Math.round((a / b) * 1000) / 10)}%` : '—');

function Box({ label, value, cost, rate, tone }: { label: string; value: string; cost: string; rate?: string; tone?: 'dark' | 'grey' }) {
  return (
    <div className={`ms-box${tone ? ` ms-${tone}` : ''}`}>
      {rate && (
        <span className="ms-rate" title="Share that reached this step">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h13M13 6l6 6-6 6" /></svg>
          {rate}
        </span>
      )}
      <span className="ms-label">{label}</span>
      <span className="ms-value">{value}</span>
      <span className="ms-cost">{cost}</span>
    </div>
  );
}

export default function MetaAdsStrip() {
  const { data, isLoading } = useSWR('/api/admin/costs/meta/dashboard', swrFetcher, { refreshInterval: 60_000 });
  const d = data?.data as MetaDashboard | undefined;
  const spend = d?.allTime.spend ?? 0;
  const installs = d?.allTime.installs ?? 0;
  const signUps = d?.results?.signUps ?? 0;
  const applyTaps = d?.results?.applyTaps ?? 0;
  const each = (n: number) => (n ? `${rupees(spend / n)} each` : '—');

  return (
    <Card
      className="ms"
      title="Marketing cost"
      sub="What we spent on ads and what it brought in, since the ads started"
      right={<Link href="/costs/meta" className="ms-link">See details →</Link>}
    >
      {d && !d.configured ? (
        <p className="page-sub">The ad account is not connected yet.</p>
      ) : isLoading || !d ? (
        <div className="skeleton" style={{ height: 96, width: '100%' }} />
      ) : (
        <div className="ms-grid">
          <Box tone="dark" label="Total spent" value={rupeesWhole(spend)} cost={d.allTimeWithGst != null ? `${rupeesWhole(d.allTimeWithGst)} with ${d.gstPercent ?? 18}% GST` : 'Without GST'} />
          <Box label="Installs" value={count(installs)} cost={each(installs)} />
          <Box label="Sign-ups" value={count(signUps)} cost={each(signUps)} rate={share(signUps, installs)} />
          <Box label="Apply taps" value={count(applyTaps)} cost={each(applyTaps)} rate={share(applyTaps, signUps)} />
          <Box tone="grey" label="Spent today" value={rupeesWhole(d.today.spend)} cost={`${count(d.today.installs)} installs · ${d.today.installs ? `${rupees(d.today.spend / d.today.installs)} each` : '—'}`} />
        </div>
      )}
    </Card>
  );
}
