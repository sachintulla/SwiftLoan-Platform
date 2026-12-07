'use client';
// Cost analysis → Meta ads: every campaign with its status, budget and results for the period. Click a campaign to see its
// ad sets, and an ad set to see its ads (loaded when opened: GET /api/admin/costs/meta/campaigns/:id).
import React, { useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { barPct, budgetText, count, rate, rupees, type AdRow, type AdsetRow, type Block, type CampaignRow, type StatusWords } from '@/lib/metaCosts';

const Status = ({ s }: { s: StatusWords }) => <span className={`badge tone-${s.tone}`}>{s.label}</span>;

function Cells({ b, extra }: { b: Block; extra?: React.ReactNode }) {
  return (
    <>
      <td className="num"><b>{rupees(b.spend)}</b></td>
      {extra}
      <td className="num">{count(b.installs)}</td>
      <td className="num">{rupees(b.cpi)}</td>
      <td className="num">{count(b.impressions)}</td>
      <td className="num">{count(b.clicks)}</td>
      <td className="num">{rate(b.ctr)}</td>
      <td className="num">{rupees(b.cpc)}</td>
    </>
  );
}

function CampaignChildren({ id, query, colSpan }: { id: string; query: string; colSpan: number }) {
  const { data, error, isLoading } = useSWR(`/api/admin/costs/meta/campaigns/${id}?${query}`, swrFetcher, { keepPreviousData: true });
  const [openSet, setOpenSet] = useState<string | null>(null);
  const sets = (data?.data as { adsets?: AdsetRow[] } | undefined)?.adsets;
  if (isLoading && !sets) return <tr className="adm-mc-child"><td colSpan={colSpan} style={{ color: 'var(--text-faint)' }}>Loading ad sets…</td></tr>;
  if (error) return <tr className="adm-mc-child"><td colSpan={colSpan} style={{ color: 'var(--red)' }}>Could not load the ad sets.</td></tr>;
  if (!sets?.length) return <tr className="adm-mc-child"><td colSpan={colSpan} style={{ color: 'var(--text-faint)' }}>No ad sets.</td></tr>;
  return (
    <>
      {sets.map((s) => (
        <React.Fragment key={s.id}>
          <tr className="adm-mc-child adm-mc-click" onClick={() => setOpenSet(openSet === s.id ? null : s.id)} aria-expanded={openSet === s.id}>
            <td><div className="adm-mc-name"><span className={`adm-mc-caret ${openSet === s.id ? 'open' : ''}`} aria-hidden="true">▸</span><span>{s.name}<small>Ad set · {s.ads.length} {s.ads.length === 1 ? 'ad' : 'ads'}</small></span></div></td>
            <td><Status s={s.status} /></td>
            <td className="num">{budgetText(s.dailyBudget, s.lifetimeBudget)}</td>
            <Cells b={s} extra={<td />} />
          </tr>
          {openSet === s.id && s.ads.map((a: AdRow) => (
            <tr key={a.id} className="adm-mc-child adm-mc-grand">
              <td><div className="adm-mc-name"><span>{a.name}<small>Ad</small></span></div></td>
              <td><Status s={a.status} /></td>
              <td className="num">—</td>
              <Cells b={a} extra={<td />} />
            </tr>
          ))}
        </React.Fragment>
      ))}
    </>
  );
}

export default function MetaCampaigns({ campaigns, query, total }: { campaigns: CampaignRow[]; query: string; total: Block }) {
  const [open, setOpen] = useState<string | null>(null);
  const max = Math.max(0, ...campaigns.map((c) => c.spend));
  const showOurs = campaigns.some((c) => c.ourInstalls != null);
  const cols = 11;
  if (!campaigns.length) return <div className="adm-mc-empty">No campaigns in this ad account yet.</div>;
  return (
    <div className="table-wrap">
      <table className="data adm-mc-table">
        <thead>
          <tr>
            <th>Campaign</th>
            <th>Status now</th>
            <th className="num">Budget</th>
            <th className="num">Amount spent</th>
            <th>Share of spend</th>
            <th className="num">Installs{showOurs ? ' (Meta / ours)' : ''}</th>
            <th className="num">Cost per install</th>
            <th className="num">Impressions</th>
            <th className="num">Clicks</th>
            <th className="num">Click rate</th>
            <th className="num">Cost per click</th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => (
            <React.Fragment key={c.id}>
              <tr className="adm-mc-click" onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>
                <td>
                  <div className="adm-mc-name">
                    <span className={`adm-mc-caret ${open === c.id ? 'open' : ''}`} aria-hidden="true">▸</span>
                    <span>{c.name}<small>{c.adsets ? `${c.adsets} ad ${c.adsets === 1 ? 'set' : 'sets'} · ${c.ads} ${c.ads === 1 ? 'ad' : 'ads'} with spend` : 'No spend in this period'}{c.reach != null ? ` · reached ${count(c.reach)} people` : ''}</small></span>
                  </div>
                </td>
                <td><Status s={c.status} /></td>
                <td className="num">{budgetText(c.dailyBudget, c.lifetimeBudget)}</td>
                <td className="num"><b>{rupees(c.spend)}</b></td>
                <td><div className="adm-mc-share"><div className="adm-mc-share-track"><div className="adm-mc-share-bar" style={{ width: `${barPct(c.spend, max)}%` }} /></div><span>{c.shareOfSpend}%</span></div></td>
                <td className="num">{count(c.installs)}{showOurs ? ` / ${count(c.ourInstalls)}` : ''}</td>
                <td className="num">{rupees(c.cpi)}</td>
                <td className="num">{count(c.impressions)}</td>
                <td className="num">{count(c.clicks)}</td>
                <td className="num">{rate(c.ctr)}</td>
                <td className="num">{rupees(c.cpc)}</td>
              </tr>
              {open === c.id && <CampaignChildren id={c.id} query={query} colSpan={cols} />}
            </React.Fragment>
          ))}
          <tr className="adm-mc-total">
            <td colSpan={3}>All campaigns</td>
            <Cells b={total} extra={<td />} />
          </tr>
        </tbody>
      </table>
    </div>
  );
}
