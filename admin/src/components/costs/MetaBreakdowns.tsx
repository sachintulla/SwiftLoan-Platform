'use client';
// Cost analysis → Meta ads: who saw the ads. One labelled bar per value (amount spent), with installs and cost per install
// beside it. One colour: the bar length is the only thing it encodes.
import React, { useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Select } from '@/components/ui';
import { BREAKDOWNS, barPct, count, rupees, type BreakdownKind, type BreakdownRow, type CampaignRow } from '@/lib/metaCosts';

export default function MetaBreakdowns({ query, campaigns }: { query: string; campaigns: CampaignRow[] }) {
  const [kind, setKind] = useState<BreakdownKind>('age_gender');
  const [campaign, setCampaign] = useState('');
  const [all, setAll] = useState(false);
  const { data, error, isLoading } = useSWR(`/api/admin/costs/meta/breakdowns?${query}&kind=${kind}${campaign ? `&campaignId=${campaign}` : ''}`, swrFetcher, { keepPreviousData: true });
  const d = data?.data as { rows: BreakdownRow[]; totalSpend: number } | undefined;
  const rows = d?.rows ?? [];
  const shown = all ? rows : rows.slice(0, 10);
  const max = Math.max(0, ...rows.map((r) => r.spend));
  const best = rows.filter((r) => r.installs >= 5 && r.cpi != null).sort((a, b) => (a.cpi ?? 0) - (b.cpi ?? 0))[0];
  const spent = campaigns.filter((c) => c.spend > 0);

  return (
    <div className="adm-mc-bd">
      <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
        <div className="adm-mc-seg" role="group" aria-label="Split by">
          {BREAKDOWNS.map((b) => <button key={b.key} type="button" aria-pressed={kind === b.key} onClick={() => setKind(b.key)}>{b.label}</button>)}
        </div>
        {spent.length > 1 && (
          <div style={{ minWidth: 220 }}>
            <Select value={campaign} onChange={setCampaign} options={[{ value: '', label: 'All campaigns' }, ...spent.map((c) => ({ value: c.id, label: c.name }))]} />
          </div>
        )}
      </div>
      <p className="adm-mc-note" style={{ margin: 0 }}>
        {BREAKDOWNS.find((b) => b.key === kind)!.help} Bars show the amount spent; beside it, the installs Meta credited and the cost of each.
        {best ? <> Cheapest installs: <b>{best.label}</b> at {rupees(best.cpi)} each.</> : null}
      </p>
      {error && !d ? <div className="adm-mc-empty" style={{ color: 'var(--red)' }}>Could not load this split.</div>
        : isLoading && !d ? <div className="adm-mc-empty">Loading…</div>
        : rows.length === 0 ? <div className="adm-mc-empty">No ad spend in this period.</div>
        : (
          <>
            {shown.map((r) => (
              <div key={`${r.key1}|${r.key2}`} className="adm-mc-bd-row" title={`${r.label}: ${rupees(r.spend)} (${r.shareOfSpend}% of the spend), ${count(r.installs)} installs`}>
                <span className="adm-mc-bd-label">{r.label}</span>
                <div className="adm-mc-bd-track"><div className="adm-mc-bd-bar" style={{ width: `${barPct(r.spend, max)}%` }} /></div>
                <span className="adm-mc-bd-val">{rupees(r.spend)}<small>{r.shareOfSpend}%</small><small>{count(r.installs)} installs · {r.cpi == null ? 'no installs' : `${rupees(r.cpi)} each`}</small></span>
              </div>
            ))}
            {rows.length > 10 && (
              <button type="button" className="adm-mc-btn" style={{ justifySelf: 'start' }} onClick={() => setAll(!all)}>{all ? 'Show the top 10' : `Show all ${rows.length}`}</button>
            )}
          </>
        )}
    </div>
  );
}
