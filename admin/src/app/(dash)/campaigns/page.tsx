'use client';
// WhatsApp Campaigns: every campaign, newest first. A campaign = one approved template sent to an uploaded list at a set pace.
// Make one with "New campaign" (campaigns/new); open one to test, start, pause or follow it (campaigns/[id]).
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import './campaigns.css';
import { getAdmin, swrFetcher } from '@/lib/api';
import { Callout, Card, Empty, FilterChips, PagerBar, TableSkeleton } from '@/components/ui';
import { dateTimeStr, num, timeAgo } from '@/lib/format';
import { STATUS_FILTERS, STATUS_LABEL, STATUS_TONE, paceText, type Campaign, type CampaignStatus } from '@/lib/campaigns';
import { ProgressBar } from './parts';

export default function CampaignsPage() {
  const router = useRouter();
  const [status, setStatus] = useState<'' | CampaignStatus>('');
  const [page, setPage] = useState(1);
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => { const r = getAdmin()?.role; setCanWrite(r === 'admin' || r === 'super_admin'); }, []);

  // Refresh by itself: a list that shows a campaign "Sending" should move.
  const { data, error, isLoading, mutate } = useSWR(`/api/admin/wa-campaigns?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`, swrFetcher, { refreshInterval: 5000 });
  const payload = data?.data as { items?: Campaign[]; sendingReady?: boolean } | undefined;
  const items = payload?.items ?? [];
  const total = data?.pagination?.total ?? 0;

  return (
    <div className="page wc-page">
      <div className="wc-head">
        <div>
          <h1 className="page-title">WhatsApp Campaigns</h1>
          <p className="page-sub">Send one approved WhatsApp template to a list you upload, at the speed you choose. Start it now or set a time.</p>
        </div>
        {canWrite && <Link href="/campaigns/new" className="btn btn-primary">+ New campaign</Link>}
      </div>

      {payload && payload.sendingReady === false && (
        <div style={{ marginTop: 14 }}><Callout tone="amber" icon="⚠">
          WhatsApp sending is not set up on this server, so a campaign cannot start yet. Fill in the Vox project, sender and token in Configs → WhatsApp (Vox) → Connection.
        </Callout></div>
      )}

      <div className="wc-toolbar">
        <FilterChips options={STATUS_FILTERS} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      </div>

      <Card>
        {isLoading ? <TableSkeleton rows={5} cols={6} /> : error ? (
          <div className="empty">Could not load the campaigns. <button className="btn" onClick={() => mutate()}>Try again</button></div>
        ) : items.length === 0 ? (
          <Empty label={status ? 'No campaign in this state.' : 'No campaigns yet. Press “New campaign” to make the first one.'} />
        ) : (
          <>
            <div className="table-wrap"><table className="data">
              <thead><tr><th>Campaign</th><th>Status</th><th>Progress</th><th>Speed</th><th>When</th><th>Made by</th></tr></thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="wc-row-link" tabIndex={0} onClick={() => router.push(`/campaigns/${c.id}`)} onKeyDown={(e) => { if (e.key === 'Enter') router.push(`/campaigns/${c.id}`); }}>
                    <td>
                      <div className="wc-name">{c.name}</div>
                      <div className="wc-sub">Template <span className="mono">{c.templateName}</span> · {num(c.totalCount)} people</div>
                    </td>
                    <td><span className={`badge tone-${STATUS_TONE[c.status]}`}>{STATUS_LABEL[c.status]}</span></td>
                    <td>
                      <div className="wc-mini">
                        <ProgressBar counts={c.counts} />
                        <span className="wc-mini-num">{num(c.counts.sent)} / {num(c.totalCount)}</span>
                      </div>
                      {c.counts.failed > 0 && <div className="wc-sub" style={{ color: 'var(--sl-error)' }}>{num(c.counts.failed)} failed</div>}
                    </td>
                    <td className="wc-sub" style={{ marginTop: 0 }}>{paceText(c.intervalSeconds, c.concurrency)}</td>
                    <td className="wc-sub" style={{ marginTop: 0 }}>
                      {c.status === 'scheduled' && c.scheduledAt ? <>Starts {dateTimeStr(c.scheduledAt)}</>
                        : c.completedAt ? <>Ended {timeAgo(c.completedAt)}</>
                          : c.startedAt ? <>Started {timeAgo(c.startedAt)}</>
                            : <>Made {timeAgo(c.createdAt)}</>}
                    </td>
                    <td className="wc-sub" style={{ marginTop: 0 }}>{c.createdBy || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {total > 20 && <div style={{ marginTop: 14 }}><PagerBar page={page} pageSize={20} total={total} onPage={setPage} /></div>}
          </>
        )}
      </Card>
    </div>
  );
}
