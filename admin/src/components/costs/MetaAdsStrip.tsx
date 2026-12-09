'use client';
// Dashboard: Meta ads, Meta's own numbers since the ads started (owner, 2026-12-09). One panel read left to right:
// what we spent → installs → sign-ups → Apply taps (each with what one cost, and the share that reached the next step), then today.
// The numbers are the same as Cost analysis → Meta ads with "All time" (same API rows); the panel opens that page.
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { count, rupees, rupeesWhole, type MetaDashboard } from '@/lib/metaCosts';
import './metaCosts.css';

const share = (a: number, b: number) => (b > 0 ? `${Math.min(100, Math.round((a / b) * 1000) / 10)}%` : '—');

function Step({ label, value, cost }: { label: string; value: string; cost: string }) {
  return (
    <div className="ms-step">
      <span className="ms-label">{label}</span>
      <span className="ms-value">{value}</span>
      <span className="ms-cost">{cost}</span>
    </div>
  );
}

function Arrow({ rate }: { rate: string }) {
  return (
    <div className="ms-arrow" aria-hidden>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
      <span>{rate}</span>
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
    <section aria-label="Meta ads" className="ms">
      <div className="ms-head">
        <h2>Meta ads</h2>
        <span>Meta&apos;s numbers · since the ads started</span>
        <Link href="/costs/meta" className="ms-link">Open Meta ads →</Link>
      </div>
      {d && !d.configured ? (
        <p className="page-sub" style={{ marginTop: 8 }}>Meta is not connected yet.</p>
      ) : isLoading || !d ? (
        <div className="ms-panel"><div className="skeleton" style={{ height: 74, width: '100%' }} /></div>
      ) : (
        <div className="ms-panel">
          <div className="ms-spend">
            <span className="ms-label">Spent</span>
            <span className="ms-value">{rupeesWhole(spend)}</span>
            <span className="ms-cost">{d.allTimeWithGst != null ? `${rupeesWhole(d.allTimeWithGst)} with ${d.gstPercent ?? 18}% GST` : 'Without GST'}</span>
          </div>
          <div className="ms-flow">
            <Step label="Installs" value={count(installs)} cost={each(installs)} />
            <Arrow rate={share(signUps, installs)} />
            <Step label="Sign-ups" value={count(signUps)} cost={each(signUps)} />
            <Arrow rate={share(applyTaps, signUps)} />
            <Step label="Apply taps" value={count(applyTaps)} cost={each(applyTaps)} />
          </div>
          <div className="ms-today">
            <span className="ms-label">Today</span>
            <span className="ms-value">{rupeesWhole(d.today.spend)}</span>
            <span className="ms-cost">{count(d.today.installs)} installs · {d.today.installs ? `${rupees(d.today.spend / d.today.installs)} each` : '—'}</span>
          </div>
        </div>
      )}
    </section>
  );
}
