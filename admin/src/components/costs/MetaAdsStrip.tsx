'use client';
// Dashboard: Meta ads in three numbers, all since the ads started (owner, 2026-12-04: no today / yesterday here).
// Everything else is on Cost analysis → Meta ads.
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { StatCard } from '@/components/ui';
import { count, ourCountFoot, rupees, rupeesWhole, type MetaDashboard } from '@/lib/metaCosts';
import './metaCosts.css';

export default function MetaAdsStrip() {
  const { data, isLoading } = useSWR('/api/admin/costs/meta/dashboard', swrFetcher, { refreshInterval: 60_000 });
  const d = data?.data as MetaDashboard | undefined;
  return (
    <section aria-label="Meta ads">
      <div className="adm-mc-strip-head">
        <h2>Meta ads</h2>
        <span>Without GST · <Link href="/costs/meta">Details →</Link></span>
      </div>
      {d && !d.configured ? (
        <p className="page-sub" style={{ marginTop: 8 }}>Meta is not connected yet.</p>
      ) : (
        <div className="dash-cards-wrap" style={{ marginTop: 10 }}><div className="dash-cards adm-mc-three">
          {isLoading || !d ? (
            Array.from({ length: 3 }).map((_, i) => <div key={i} className="stat"><div className="skeleton" style={{ height: 46 }} /></div>)
          ) : (
            <>
              <StatCard label="Total spent" value={rupeesWhole(d.allTime.spend)} icon="₹" tone="teal" foot="Since the ads started" />
              <StatCard label="Installs (Meta's count)" value={count(d.allTime.installs)} icon="⭳" tone="green" foot={d.ourInstalls ? ourCountFoot(d.ourInstalls) : 'As in Ads Manager'} />
              <StatCard label="Average cost per install" value={rupees(d.allTime.cpi)} icon="÷" tone="blue" foot="Total spent ÷ Meta's count" />
            </>
          )}
        </div></div>
      )}
    </section>
  );
}
