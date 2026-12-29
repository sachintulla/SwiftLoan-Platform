'use client';
// Reward payouts: the requests people made for their reward. Opens on "Waiting" (requested + checking). A row opens a
// side panel with the friends in the request; a super admin can start checking, mark it paid (bank reference number
// required) or reject it (the customer sees the reason). The steps offered are the ones the server allows (`next`).
import React, { useCallback, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { Card, ConfirmDialog } from '@/components/ui';
import { inr, num } from '@/lib/format';
import {
  PAYOUT_ACTION_LABEL, TAX_CHECK_TEXT, istDate, istDateTime, payoutActions, payoutBody, payoutProblem, statusOptions,
  type Labels, type PayoutAction, type PayoutRow,
} from '@/lib/cardReferrals';
import { Drawer, InputDialog, Line, NoticeLine, Pill, Tag, Who, useAction } from './parts';
import { ListBar, ListBody, useCardList } from './list';

export default function PayoutsTab({ labels, role, onChanged }: { labels?: Labels | null; role: string | null | undefined; onChanged: () => Promise<unknown> }) {
  const list = useCardList<PayoutRow>('payouts', 'waiting');
  const [openId, setOpenId] = useState<string | null>(null);
  // Kept when the row leaves the "Waiting" list after it is paid or rejected, so the panel can still show the result.
  const [lastOpen, setLastOpen] = useState<PayoutRow | null>(null);
  const [asking, setAsking] = useState<PayoutAction | null>(null);
  const { mutate } = list;
  const after = useCallback(async () => { await Promise.all([mutate(), onChanged()]); }, [mutate, onChanged]);
  const { busy, notice, setNotice, run } = useAction(after);

  const fresh = openId ? list.rows.find((r) => r.id === openId) ?? null : null;
  const open = openId ? fresh ?? lastOpen : null;
  const gone = !!open && !fresh; // decided, and no longer in this filter
  const actions = open && !gone ? payoutActions(role, open.next) : [];

  const show = (r: PayoutRow) => { setOpenId(r.id); setLastOpen(r); setNotice(null); };
  const close = () => { setOpenId(null); setLastOpen(null); setAsking(null); };

  const decide = async (action: PayoutAction, input: { reference?: string; reason?: string }) => {
    if (!open) return;
    await run(() => apiFetch(`/api/admin/card/payouts/${encodeURIComponent(open.id)}`, { method: 'PATCH', body: JSON.stringify(payoutBody(action, input)) }));
    setAsking(null);
  };

  return (
    <Card className="cr-card">
      <ListBar list={list} options={statusOptions('payout', labels)} />
      {!open ? <NoticeLine notice={notice} /> : null}
      <ListBody list={list} what={list.status === 'waiting' ? 'waiting payouts' : 'payouts'} noneBody="A request appears here when someone with enough approved friends asks for their reward." cols={8}>
        <table className="data cr-table">
          <thead><tr><th>Customer</th><th className="r">Amount</th><th className="r">Friends</th><th>UPI ID</th><th>Status</th><th>Requested</th><th>Decided by / paid on</th><th>Bank reference</th></tr></thead>
          <tbody>
            {list.rows.map((r) => (
              <tr key={r.id} onClick={() => show(r)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') show(r); }}>
                <td>
                  <Who name={r.user.name} phone={r.user.phone}>
                    {r.user.blocked ? <Tag>Switched off</Tag> : null}
                    {r.taxCheck ? <Tag tone="amber" title={TAX_CHECK_TEXT}>Tax check</Tag> : null}
                  </Who>
                </td>
                <td className="r mono cr-amount">{inr(r.amount)}</td>
                <td className="r mono">{num(r.friends)}</td>
                <td className="mono cr-upi">{r.upiId || '—'}</td>
                <td><Pill kind="payout" status={r.status} labels={labels} /></td>
                <td className="cr-date">{istDate(r.requestedAt)}</td>
                <td>
                  {r.decidedBy || r.paidAt ? (
                    <>{r.decidedBy || '—'}{r.paidAt ? <div className="cr-sub">Paid {istDate(r.paidAt)}</div> : r.decidedAt ? <div className="cr-sub">{istDate(r.decidedAt)}</div> : null}</>
                  ) : <span className="muted">—</span>}
                </td>
                <td className="mono">{r.reference || <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ListBody>

      {open ? (
        <Drawer title={<>{inr(open.amount)} to {open.user.name}</>} sub={<>{num(open.friends)} friend{open.friends === 1 ? '' : 's'} · requested {istDateTime(open.requestedAt)}</>} onClose={close}>
          <NoticeLine notice={notice} />
          {gone ? <p className="cr-note" style={{ marginTop: 0 }}>This request has been decided and has left the list you are filtering. Close this panel to carry on.</p> : (
            <div className="cr-panel-status"><Pill kind="payout" status={open.status} labels={labels} /></div>
          )}
          {open.taxCheck ? <div className="cr-notice cr-notice-warn">{TAX_CHECK_TEXT}</div> : null}
          {open.user.blocked ? <div className="cr-notice cr-notice-bad">Referrals are switched off for this person. Switch them back on before paying.</div> : null}

          <h4 className="cr-h4">Payment</h4>
          <Line label="Customer"><span>{open.user.name}{open.user.phone ? <> · <span className="mono">{open.user.phone}</span></> : null}</span></Line>
          <Line label="Amount"><b>{inr(open.amount)}</b></Line>
          <Line label="UPI ID"><span className="mono">{open.upiId || '—'}</span></Line>
          <Line label="Paid this year">{inr(open.user.paidThisYear)}</Line>
          {!gone ? (
            <>
              <Line label="Decided by">{open.decidedBy || '—'}{open.decidedAt ? ` · ${istDateTime(open.decidedAt)}` : ''}</Line>
              {open.paidAt ? <Line label="Paid on">{istDateTime(open.paidAt)}</Line> : null}
              {open.reference ? <Line label="Bank reference"><span className="mono">{open.reference}</span></Line> : null}
              {open.status === 'rejected' && open.reason ? <Line label="Reason shown to the customer">{open.reason}</Line> : null}
            </>
          ) : null}

          <h4 className="cr-h4">Friends in this request</h4>
          {open.referrals.length ? (
            <table className="cr-mini">
              <thead><tr><th>Friend</th><th>Status</th><th>Approved</th><th className="r">Reward</th></tr></thead>
              <tbody>
                {open.referrals.map((f) => (
                  <tr key={f.id}><td>{f.name || '—'}</td><td><Pill kind="referral" status={f.status} labels={labels} /></td><td>{istDate(f.approvedAt)}</td><td className="r mono">{inr(f.reward)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="cr-note" style={{ marginTop: 0 }}>{open.status === 'rejected' ? 'The friends went back to earned when this request was rejected.' : 'No friends are linked to this request.'}</p>}

          {role !== undefined && !gone ? (
            <>
              <h4 className="cr-h4">Decision</h4>
              {role !== 'super_admin' ? <p className="cr-note" style={{ marginTop: 0 }}>Only a super admin can approve payouts.</p>
                : actions.length === 0 ? <p className="cr-note" style={{ marginTop: 0 }}>This request is finished. Nothing more can be done with it.</p> : (
                  <div className="row wrap" style={{ gap: 10 }}>
                    {actions.map((a) => (
                      <button key={a} type="button" disabled={busy} onClick={() => setAsking(a)}
                        className={a === 'paid' ? 'btn btn-primary' : a === 'rejected' ? 'btn cr-btn-danger' : 'btn'}>{PAYOUT_ACTION_LABEL[a]}</button>
                    ))}
                  </div>
                )}
            </>
          ) : null}
        </Drawer>
      ) : null}

      {open && asking === 'checking' ? (
        <ConfirmDialog title="Start checking this payout?" confirmLabel="Start checking" busy={busy}
          message={<>The customer sees that their request for {inr(open.amount)} is being checked. Nothing is paid yet.</>}
          onCancel={() => { if (!busy) setAsking(null); }} onConfirm={() => void decide('checking', {})} />
      ) : null}
      {open && asking === 'paid' ? (
        <InputDialog title={`Mark ${inr(open.amount)} as paid?`} confirmLabel="Mark paid" busy={busy} multiline={false}
          message={<>Do this only after the money has been sent to <span className="mono">{open.upiId || 'the UPI ID'}</span>. The customer is shown the reward as paid. This cannot be undone.{open.taxCheck ? <><br /><b>{TAX_CHECK_TEXT}</b></> : null}</>}
          label="Bank reference number" placeholder="For example the UPI transaction ID or UTR"
          problem={(t) => payoutProblem('paid', { reference: t })}
          onCancel={() => { if (!busy) setAsking(null); }} onConfirm={(reference) => void decide('paid', { reference })} />
      ) : null}
      {open && asking === 'rejected' ? (
        <InputDialog title="Reject this payout request?" confirmLabel="Reject" tone="red" busy={busy}
          message="Nothing is paid. The friends in this request go back to earned, so the customer can ask again (for example with the right UPI ID)."
          label="Reason (the customer will see this)" placeholder="For example: the UPI ID is not valid. Please ask again with the right one."
          problem={(t) => payoutProblem('rejected', { reason: t })}
          onCancel={() => { if (!busy) setAsking(null); }} onConfirm={(reason) => void decide('rejected', { reason })} />
      ) : null}
    </Card>
  );
}
