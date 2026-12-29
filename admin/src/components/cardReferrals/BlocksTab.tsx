'use client';
// Switched off: the people an admin switched referrals off for. A super admin can switch one back on, or switch
// referrals off for a person by mobile number (with a reason). The list is short, so it is searched in the browser.
import React, { useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import { apiFetch, swrFetcher } from '@/lib/api';
import { Card, ConfirmDialog, TableSkeleton } from '@/components/ui';
import { ListEmpty, ListError } from '@/components/ListActions';
import { cleanMobile, isSuperAdmin, istDateTime, type BlockRow } from '@/lib/cardReferrals';
import { NoticeLine, Who, reasonProblem, useAction } from './parts';
import BlockControl from './BlockControl';

export default function BlocksTab({ role, onChanged }: { role: string | null | undefined; onChanged: () => Promise<unknown> }) {
  const { data, error, isLoading, mutate } = useSWR('/api/admin/card/blocks', swrFetcher);
  const rows = useMemo(() => (Array.isArray(data?.data) ? data?.data : []) as BlockRow[], [data]);
  const [search, setSearch] = useState('');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const after = useCallback(async () => { await Promise.all([mutate(), onChanged()]); }, [mutate, onChanged]);
  const { busy, notice, run } = useAction(after);
  const superAdmin = isSuperAdmin(role);

  const q = search.trim().toLowerCase();
  const shown = q ? rows.filter((r) => `${r.name ?? ''} ${r.phone ?? ''}`.toLowerCase().includes(q)) : rows;
  const mobile = cleanMobile(phone);
  const formProblem = !mobile ? 'Enter a 10-digit mobile number.' : reasonProblem(reason);

  const add = async () => {
    if (!mobile) return;
    const ok = await run(() => apiFetch('/api/admin/card/blocks', { method: 'POST', body: JSON.stringify({ phone: mobile, reason: reason.trim() }) }));
    setConfirming(false);
    if (ok) { setPhone(''); setReason(''); }
  };

  return (
    <>
      {superAdmin ? (
        <Card className="cr-card" title="Switch referrals off for a person" sub="They will not be able to share their code or ask for a payout, and no new friends will count for them.">
          <form className="cr-block-form" onSubmit={(e) => { e.preventDefault(); if (!formProblem) setConfirming(true); }}>
            <input className="input" inputMode="numeric" placeholder="10-digit mobile number" aria-label="Mobile number" value={phone} disabled={busy} onChange={(e) => setPhone(e.target.value)} />
            <input className="input cr-block-reason" placeholder="Reason" aria-label="Reason" value={reason} maxLength={300} disabled={busy} onChange={(e) => setReason(e.target.value)} />
            <button type="submit" className="btn cr-btn-danger" disabled={busy || !!formProblem} title={formProblem ?? undefined}>Switch off</button>
          </form>
        </Card>
      ) : role !== undefined ? <p className="cr-note">Only a super admin can switch referrals off or back on for a person.</p> : null}

      <Card className="cr-card">
        <div className="cr-bar">
          <input type="search" className="input cr-search" value={search} placeholder="Search name or mobile number" aria-label="Search name or mobile number" onChange={(e) => setSearch(e.target.value)} />
          {search ? <button type="button" className="adm-link-btn" onClick={() => setSearch('')}>Clear</button> : null}
        </div>
        <NoticeLine notice={notice} />
        {error ? <ListError what="switched-off people" error={error} onRetry={() => mutate()} />
          : isLoading && !data ? <div aria-busy="true" style={{ marginTop: 12 }}><TableSkeleton rows={4} cols={5} /></div>
            : shown.length === 0 ? (
              <ListEmpty filtered={!!q} filteredText="Nobody matches this search." noneTitle="Referrals are not switched off for anyone." onClear={() => setSearch('')} />
            ) : (
              <div className="table-wrap">
                <table className="data cr-table cr-table-plain">
                  <thead><tr><th>Person</th><th>Reason</th><th>Switched off by</th><th>When</th>{superAdmin ? <th /> : null}</tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.userId}>
                        <td><Who name={r.name} phone={r.phone} /></td>
                        <td className="cr-reason">{r.reason || <span className="muted">—</span>}</td>
                        <td>{r.blockedBy || <span className="muted">—</span>}</td>
                        <td className="cr-date">{istDateTime(r.createdAt)}</td>
                        {superAdmin ? <td><BlockControl userId={r.userId} name={r.name} blocked busy={busy} run={run} small /></td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </Card>

      {confirming && mobile ? (
        <ConfirmDialog title={`Switch referrals off for ${mobile}?`} tone="red" confirmLabel="Switch off" busy={busy}
          message={<>They will not be able to share their code or ask for a payout, and no new friends will count for them. A payout cannot be marked paid for them until referrals are switched back on.<br /><b>Reason:</b> {reason.trim()}</>}
          onCancel={() => { if (!busy) setConfirming(false); }} onConfirm={() => void add()} />
      ) : null}
    </>
  );
}
