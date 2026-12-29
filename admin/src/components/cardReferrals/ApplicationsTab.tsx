'use client';
// Card applications: everyone who opened the partner's card page, with the card's status. Admins and super admins can
// set a status by hand (each change is confirmed and says what it does) or upload the partner's status sheet.
import React, { useCallback, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { Card, ConfirmDialog } from '@/components/ui';
import { num } from '@/lib/format';
import {
  canChangeCards, cardChangeConfirm, cardChangesFrom, istDateTime, sourceText, statusLabel, statusOptions, whereText,
  type ApplicationRow, type CardChange, type Labels,
} from '@/lib/cardReferrals';
import { NoticeLine, Pill, Who, useAction } from './parts';
import { ListBar, ListBody, useCardList } from './list';
import SheetUpload from './SheetUpload';

export default function ApplicationsTab({ labels, role, onChanged }: { labels?: Labels | null; role: string | null | undefined; onChanged: () => Promise<unknown> }) {
  const list = useCardList<ApplicationRow>('applications');
  const [showSheet, setShowSheet] = useState(false);
  const [asking, setAsking] = useState<{ row: ApplicationRow; to: CardChange } | null>(null);
  const { mutate } = list;
  const after = useCallback(async () => { await Promise.all([mutate(), onChanged()]); }, [mutate, onChanged]);
  const { busy, notice, run } = useAction(after);
  const canChange = canChangeCards(role);

  const apply = async () => {
    if (!asking) return;
    const { row, to } = asking;
    await run(() => apiFetch(`/api/admin/card/applications/${encodeURIComponent(row.userId)}`, { method: 'PATCH', body: JSON.stringify({ status: to }) }));
    setAsking(null);
  };

  return (
    <>
      {showSheet && canChange ? <SheetUpload labels={labels} onApplied={after} onClose={() => setShowSheet(false)} /> : null}
      <Card className="cr-card">
        <ListBar list={list} options={statusOptions('card', labels)} right={canChange && !showSheet ? (
          <button type="button" className="btn" onClick={() => setShowSheet(true)}>Upload novio status sheet</button>
        ) : null} />
        {role !== undefined && !canChange ? <p className="cr-note">Only an admin or a super admin can change a card&apos;s status.</p> : null}
        <NoticeLine notice={notice} />
        <ListBody list={list} what="card applications" noneBody="A person appears here when they tap Apply on the card offer." cols={8}>
          <table className="data cr-table cr-table-plain">
            <thead><tr>
              <th>Customer</th><th>Card status</th><th>How we know</th><th>Where they tapped</th><th className="r">Taps</th><th>First tap</th><th>Last tap</th><th>Referred with code</th>
              {canChange ? <th /> : null}
            </tr></thead>
            <tbody>
              {list.rows.map((r) => {
                const choices = cardChangesFrom(r.status);
                return (
                  <tr key={r.userId}>
                    <td><Who name={r.name} phone={r.phone} /></td>
                    <td><Pill kind="card" status={r.status} labels={labels} /></td>
                    <td>{sourceText(r.statusSource)}</td>
                    <td>{whereText(r.surface, r.placement)}</td>
                    <td className="r mono">{num(r.clicks)}</td>
                    <td className="cr-date">{istDateTime(r.firstClickAt)}</td>
                    <td className="cr-date">{istDateTime(r.lastClickAt)}</td>
                    <td>{r.referral ? <><span className="mono">{r.referral.code}</span><div className="cr-sub">{statusLabel('referral', r.referral.status, labels)}</div></> : <span className="muted">—</span>}</td>
                    {canChange ? (
                      <td>
                        {choices.length ? (
                          <select className="input cr-change" value="" disabled={busy} aria-label={`Change card status for ${r.name || r.phone || 'this customer'}`}
                            onChange={(e) => { const to = e.target.value as CardChange; if (to) setAsking({ row: r, to }); }}>
                            <option value="">Change status…</option>
                            {choices.map((s) => <option key={s} value={s}>{statusLabel('card', s, labels)}</option>)}
                          </select>
                        ) : <span className="muted" style={{ fontSize: 12 }}>No further change</span>}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ListBody>
      </Card>

      {asking ? (
        <ConfirmDialog
          title={`Mark as “${statusLabel('card', asking.to, labels)}”?`} busy={busy}
          tone={asking.to === 'cancelled' || asking.to === 'declined' ? 'red' : 'brand'} confirmLabel={statusLabel('card', asking.to, labels)}
          message={<>
            <b>{asking.row.name || asking.row.phone || 'This customer'}</b>: {statusLabel('card', asking.row.status, labels)} → {statusLabel('card', asking.to, labels)}.
            <br />{cardChangeConfirm(asking.to, !!asking.row.referral)} A card&apos;s status only moves forward, so this cannot be undone here.
          </>}
          onCancel={() => { if (!busy) setAsking(null); }} onConfirm={() => void apply()}
        />
      ) : null}
    </>
  );
}
