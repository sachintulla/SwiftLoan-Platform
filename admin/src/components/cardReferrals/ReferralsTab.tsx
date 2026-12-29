'use client';
// Referrals: one row per friend who joined with someone's code. A row opens a side panel with the dates, who decided,
// the payout it is in and (super admins) the two corrections by hand and the referrer's on/off control.
import React, { useCallback, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { Card } from '@/components/ui';
import { inr } from '@/lib/format';
import {
  daysLeftText, daysLeftUrgent, isSuperAdmin, istDate, istDateTime, reasonText, statusLabel, statusOptions,
  type Labels, type ReferralRow,
} from '@/lib/cardReferrals';
import { Drawer, InputDialog, Line, NoticeLine, Pill, Tag, Who, reasonProblem, useAction } from './parts';
import { ListBar, ListBody, useCardList } from './list';
import BlockControl from './BlockControl';

export default function ReferralsTab({ labels, role, onChanged }: { labels?: Labels | null; role: string | null | undefined; onChanged: () => Promise<unknown> }) {
  const list = useCardList<ReferralRow>('referrals');
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState<'approved' | 'not_approved' | null>(null);
  const { mutate } = list;
  const after = useCallback(async () => { await Promise.all([mutate(), onChanged()]); }, [mutate, onChanged]);
  const { busy, notice, run } = useAction(after);
  const superAdmin = isSuperAdmin(role);
  // Always the fresh row, so the panel shows the new status after an action.
  const open = openId ? list.rows.find((r) => r.id === openId) ?? null : null;

  const decide = async (status: 'approved' | 'not_approved', reason: string) => {
    if (!open) return;
    await run(() => apiFetch(`/api/admin/card/referrals/${encodeURIComponent(open.id)}`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }),
      status === 'approved' ? 'Referral approved' : 'Referral marked not approved');
    setAsking(null);
  };

  return (
    <Card className="cr-card">
      <ListBar list={list} options={statusOptions('referral', labels)} />
      {!open ? <NoticeLine notice={notice} /> : null}
      <ListBody list={list} what="referrals" noneBody="A friend appears here when they join SwiftLoan with someone's code." cols={8}>
        <table className="data cr-table">
          <thead><tr><th>Referrer</th><th>Friend</th><th>Code</th><th>Status</th><th>Friend&apos;s card</th><th>Joined</th><th>Days left</th><th className="r">Reward</th></tr></thead>
          <tbody>
            {list.rows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(r.id); }}>
                <td><Who name={r.referrer.name} phone={r.referrer.phone}>{r.referrer.blocked ? <Tag>Switched off</Tag> : null}</Who></td>
                <td><Who name={r.friend.name} phone={r.friend.phone} missing="(account deleted)" /></td>
                <td className="mono">{r.code}</td>
                <td>
                  <Pill kind="referral" status={r.status} labels={labels} />
                  {r.status === 'not_approved' && reasonText(r.reason) ? <div className="cr-sub">{reasonText(r.reason)}</div> : null}
                </td>
                <td>{r.friend.cardStatus ? <Pill kind="card" status={r.friend.cardStatus} labels={labels} /> : <span className="muted">No card page opened</span>}</td>
                <td className="cr-date">{istDate(r.joinedAt)}</td>
                <td className={daysLeftUrgent(r.status, r.expiresAt) ? 'cr-urgent' : 'cr-date'}>{daysLeftText(r.status, r.expiresAt)}</td>
                <td className="r mono">{r.status === 'approved' ? inr(r.rewardAmount) : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ListBody>

      {open ? (
        <Drawer title={open.friend.name || '(account deleted)'} sub={<>Referred by {open.referrer.name} · code <span className="mono">{open.code}</span></>} onClose={() => { setOpenId(null); setAsking(null); }}>
          <NoticeLine notice={notice} />
          <div className="cr-panel-status">
            <Pill kind="referral" status={open.status} labels={labels} />
            {open.status === 'not_approved' && reasonText(open.reason) ? <span className="cr-sub" style={{ margin: 0 }}>{reasonText(open.reason)}</span> : null}
          </div>

          <h4 className="cr-h4">Timeline</h4>
          <ol className="cr-timeline">
            <li className="done"><b>Joined with the code</b><span>{istDateTime(open.joinedAt)}{open.via ? ` · by ${open.via === 'link' ? 'link' : 'typing the code'}` : ''}</span></li>
            <li className={open.appliedAt ? 'done' : ''}><b>Opened the card application</b><span>{open.appliedAt ? istDateTime(open.appliedAt) : 'Not yet'}</span></li>
            {open.status === 'approved'
              ? <li className="done"><b>Approved: card issued</b><span>{istDateTime(open.approvedAt)}</span></li>
              : open.status === 'expired' || open.status === 'not_approved'
                ? <li className="closed"><b>{statusLabel('referral', open.status, labels)}</b><span>{istDateTime(open.closedAt)}</span></li>
                : <li><b>Card issued</b><span>{open.expiresAt ? `Has until ${istDate(open.expiresAt)} (${daysLeftText(open.status, open.expiresAt).toLowerCase()})` : 'Not yet'}</span></li>}
          </ol>

          <h4 className="cr-h4">Details</h4>
          <Line label="Referrer"><span>{open.referrer.name}{open.referrer.phone ? <> · <span className="mono">{open.referrer.phone}</span></> : null}{open.referrer.blocked ? <Tag>Switched off</Tag> : null}</span></Line>
          <Line label="Friend"><span>{open.friend.name || '(account deleted)'}{open.friend.phone ? <> · <span className="mono">{open.friend.phone}</span></> : null}</span></Line>
          <Line label="Friend's card">{open.friend.cardStatus ? <Pill kind="card" status={open.friend.cardStatus} labels={labels} /> : 'No card page opened'}</Line>
          <Line label="Reward">{open.status === 'approved' ? inr(open.rewardAmount) : 'None yet'}</Line>
          <Line label="Decided by">{open.decidedBy || (open.status === 'approved' || open.status === 'not_approved' ? 'The card status' : '—')}</Line>
          <Line label="Payout">{open.payout ? <span className="row" style={{ gap: 8 }}>In a payout request <Pill kind="payout" status={open.payout.status} labels={labels} /></span> : 'Not in a payout request'}</Line>

          {role !== undefined ? (
            <>
              <h4 className="cr-h4">Change by hand</h4>
              {superAdmin ? (
                <>
                  <p className="cr-note" style={{ marginTop: 0 }}>Normally a referral is approved when the friend&apos;s card is marked as issued. Use these only to correct a mistake.</p>
                  <div className="row wrap" style={{ gap: 10 }}>
                    <button type="button" className="btn btn-primary" disabled={busy || open.status === 'approved'} onClick={() => setAsking('approved')}>Approve by hand</button>
                    <button type="button" className="btn cr-btn-danger" disabled={busy || open.status === 'not_approved'} onClick={() => setAsking('not_approved')}>Mark not approved</button>
                  </div>
                  <div style={{ marginTop: 14 }}>
                    <BlockControl userId={open.referrer.id} name={open.referrer.name} blocked={open.referrer.blocked} whom="this referrer" busy={busy} run={run} />
                  </div>
                </>
              ) : <p className="cr-note" style={{ marginTop: 0 }}>Only a super admin can approve a referral by hand or switch a referrer off.</p>}
            </>
          ) : null}
        </Drawer>
      ) : null}

      {open && asking ? (
        <InputDialog
          title={asking === 'approved' ? 'Approve this referral by hand?' : 'Mark this referral as not approved?'}
          message={asking === 'approved'
            ? `The reward is added to ${open.referrer.name} without waiting for the card to be marked as issued.`
            : `${open.referrer.name} gets no reward for this friend. If the reward is in a payout request that is not paid yet, that request is closed and the other friends in it go back to earned, not requested. A reward that was already paid cannot be taken back here.`}
          label="Reason" placeholder="Why is this being changed by hand?" confirmLabel={asking === 'approved' ? 'Approve' : 'Mark not approved'}
          tone={asking === 'approved' ? 'brand' : 'red'} busy={busy} problem={reasonProblem}
          onCancel={() => { if (!busy) setAsking(null); }} onConfirm={(reason) => void decide(asking, reason)}
        />
      ) : null}
    </Card>
  );
}
