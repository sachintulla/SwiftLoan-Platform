'use client';
// The customer page's "Card & referrals" tab: this person's card status and its history, who referred them, their own
// code, friends and payouts, and (super admins) the control that switches referrals off or back on for them.
// Data: GET /api/admin/card/people/:userId (needs the customer's linked account).
import React, { useCallback } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Card, Stat, TableSkeleton } from '@/components/ui';
import { useAdminRole } from '@/components/SuperAdminOnly';
import { inr, num } from '@/lib/format';
import {
  cardHistory, daysLeftText, isSuperAdmin, istDate, istDateTime, reasonText, sourceText,
  type Labels, type Person,
} from '@/lib/cardReferrals';
import { Line, NoticeLine, Pill, Tag, useAction } from './parts';
import BlockControl from './BlockControl';
import '@/app/(dash)/card-referrals/card-referrals.css';

export default function CustomerCardReferrals({ userId, name }: { userId: string | null | undefined; name?: string | null }) {
  const role = useAdminRole();
  const { data, error, isLoading, mutate } = useSWR(userId ? `/api/admin/card/people/${encodeURIComponent(userId)}` : null, swrFetcher);
  // The status words, as the server says them (shared with the Card referrals page, so usually already loaded).
  const { data: sum } = useSWR(userId ? '/api/admin/card/summary' : null, swrFetcher, { revalidateOnFocus: false });
  const labels = (sum?.data as { labels?: Labels } | undefined)?.labels;
  const after = useCallback(async () => { await mutate(); }, [mutate]);
  const { busy, notice, run } = useAction(after);

  if (!userId) return <Card><div className="empty">No account yet. The card and referrals belong to an account, which is made when this person verifies their mobile number.</div></Card>;
  if (error) return <Card><div className="empty">Could not load the card and referrals - {(error as Error).message}<div><button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => mutate()}>Retry</button></div></div></Card>;
  if (isLoading || !data) return <Card><TableSkeleton rows={5} cols={4} /></Card>;

  const p = data.data as Person;
  const history = cardHistory(p.card?.statusHistory);
  const friends = p.friends ?? [];
  const payouts = p.payouts ?? [];
  const blocked = !!p.block;

  return (
    <div className="cr-person">
      <NoticeLine notice={notice} />
      <div className="cr-person-grid">
        <Card title="Credit card">
          {p.card ? (
            <>
              <div className="cr-panel-status"><Pill kind="card" status={p.card.status} labels={labels} /></div>
              <Line label="Taps on Apply">{num(p.card.clicks)}</Line>
              <Line label="First tap">{istDateTime(p.card.firstClickAt)}</Line>
              {p.card.issuedAt ? <Line label="Card issued">{istDateTime(p.card.issuedAt)}</Line> : null}
              {p.card.cancelledAt ? <Line label="Card cancelled">{istDateTime(p.card.cancelledAt)}</Line> : null}
              {history.length ? (
                <>
                  <h4 className="cr-h4">History</h4>
                  <ol className="cr-timeline">
                    {history.map((h, i) => (
                      <li key={`${h.at}-${i}`} className="done">
                        <b><Pill kind="card" status={h.status} labels={labels} /></b>
                        <span>{istDateTime(h.at)} · {sourceText(h.source)}{h.by ? ` · ${h.by}` : ''}</span>
                      </li>
                    ))}
                  </ol>
                </>
              ) : null}
            </>
          ) : <p className="cr-note" style={{ marginTop: 0 }}>This person has not opened the card offer.</p>}
          <h4 className="cr-h4">Referred by</h4>
          <p className="cr-note" style={{ marginTop: 0 }}>{p.referredBy ? <>Joined with <b>{p.referredBy.name}</b>&apos;s code.</> : 'Nobody. They did not join with a referral code.'}</p>
        </Card>

        <Card title="Their referrals" right={blocked ? <Tag>Switched off</Tag> : undefined}>
          {p.block ? (
            <div className="cr-notice cr-notice-bad" style={{ marginTop: 0 }}>
              Referrals are switched off for this customer{p.block.blockedBy ? ` by ${p.block.blockedBy}` : ''} on {istDate(p.block.createdAt)}.{p.block.reason ? ` Reason: ${p.block.reason}` : ''}
            </div>
          ) : null}
          <Line label="Their code">{p.code ? <span className="mono">{p.code}</span> : 'No code yet'}</Line>
          <Line label="Link opens">{num(p.linkOpens)}</Line>
          {p.progress ? (
            <>
              <Line label="Towards the next payout">{num(p.progress.towardNext)} of {num(p.progress.friendsPerPayout)} friends{p.progress.ready ? <> · <b>can ask for {inr(p.progress.nextPayout)}</b></> : p.progress.friendsToGo ? ` · ${num(p.progress.friendsToGo)} to go` : ''}</Line>
              <Line label="Earned, not asked for yet">{inr(p.progress.earned)}</Line>
            </>
          ) : null}
          {p.totals ? (
            <div className="stat-strip cr-person-stats">
              <Stat label="Friends" value={num(p.totals.friends)} />
              <Stat label="Approved" value={num(p.totals.approved)} />
              <Stat label="Paid" value={inr(p.totals.paid)} />
              <Stat label="In a request" value={inr(p.totals.inRequest)} />
            </div>
          ) : null}
          {role !== undefined ? (
            <div style={{ marginTop: 16 }}>
              {isSuperAdmin(role)
                ? <BlockControl userId={userId} name={name} blocked={blocked} whom="this customer" busy={busy} run={run} />
                : <p className="cr-note" style={{ margin: 0 }}>Only a super admin can switch referrals off or back on for a customer.</p>}
            </div>
          ) : null}
        </Card>
      </div>

      <Card title={`Friends${friends.length ? ` (${friends.length})` : ''}`} className="mt-16">
        {friends.length === 0 ? <p className="cr-note" style={{ marginTop: 0 }}>No friend has joined with this person&apos;s code.</p> : (
          <div className="table-wrap">
            <table className="data cr-table cr-table-plain">
              <thead><tr><th>Friend</th><th>Status</th><th>Joined</th><th>Applied</th><th>Approved / closed</th><th>Days left</th><th className="r">Reward</th></tr></thead>
              <tbody>
                {friends.map((f) => (
                  <tr key={f.id}>
                    <td>{f.name || '—'}</td>
                    <td><Pill kind="referral" status={f.status} labels={labels} />{f.status === 'not_approved' && reasonText(f.reason) ? <div className="cr-sub">{reasonText(f.reason)}</div> : null}</td>
                    <td className="cr-date">{istDate(f.joinedAt)}</td>
                    <td className="cr-date">{istDate(f.appliedAt)}</td>
                    <td className="cr-date">{istDate(f.approvedAt || f.closedAt)}</td>
                    <td className="cr-date">{daysLeftText(f.status, f.expiresAt)}</td>
                    <td className="r mono">{f.status === 'approved' ? <>{inr(f.reward)}{f.paid ? <div className="cr-sub">Paid</div> : null}</> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`Reward payouts${payouts.length ? ` (${payouts.length})` : ''}`} className="mt-16" right={<Link href="/card-referrals?tab=payouts" className="adm-link-btn">All payouts</Link>}>
        {payouts.length === 0 ? <p className="cr-note" style={{ marginTop: 0 }}>This person has not asked for a payout.</p> : (
          <div className="table-wrap">
            <table className="data cr-table cr-table-plain">
              <thead><tr><th className="r">Amount</th><th className="r">Friends</th><th>UPI ID</th><th>Status</th><th>Requested</th><th>Paid on</th></tr></thead>
              <tbody>
                {payouts.map((x) => (
                  <tr key={x.id}>
                    <td className="r mono">{inr(x.amount)}</td>
                    <td className="r mono">{num(x.friends)}</td>
                    <td className="mono">{x.upi || '—'}</td>
                    <td><Pill kind="payout" status={x.status} labels={labels} />{x.status === 'rejected' && x.reason ? <div className="cr-sub">{x.reason}</div> : null}</td>
                    <td className="cr-date">{istDate(x.requestedAt)}</td>
                    <td className="cr-date">{istDate(x.paidAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
