'use client';
// "Switch referrals off for this person" (asks for a reason) / "Switch back on" (asks to confirm). Super admins only:
// the caller decides whether to draw it. Requests go through the caller's useAction, so its list and notice update.
import React, { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { ConfirmDialog } from '@/components/ui';
import { InputDialog, reasonProblem } from './parts';

type Run = (fn: () => Promise<{ message?: string } | void>, okText?: string) => Promise<boolean>;

export default function BlockControl({ userId, name, blocked, whom = 'this person', busy, run, small }: {
  userId: string; name?: string | null; blocked: boolean; whom?: string; busy: boolean; run: Run; small?: boolean;
}) {
  const [asking, setAsking] = useState<'off' | 'on' | null>(null);
  const cls = `btn${small ? ' cr-btn-sm' : ''}`;
  return (
    <>
      {blocked
        ? <button type="button" className={cls} disabled={busy} onClick={(e) => { e.stopPropagation(); setAsking('on'); }}>Switch back on</button>
        : <button type="button" className={`${cls} cr-btn-danger`} disabled={busy} onClick={(e) => { e.stopPropagation(); setAsking('off'); }}>Switch referrals off for {whom}</button>}
      {asking === 'off' ? (
        <InputDialog
          title={`Switch referrals off for ${name || whom}?`} tone="red" confirmLabel="Switch off" busy={busy}
          message="They will not be able to share their code or ask for a payout, and no new friends will count for them. A payout cannot be marked paid for them until referrals are switched back on."
          label="Reason (kept in the admin, not shown to the customer)" placeholder="Why are referrals being switched off for them?" problem={reasonProblem}
          onCancel={() => { if (!busy) setAsking(null); }}
          onConfirm={async (reason) => {
            await run(() => apiFetch('/api/admin/card/blocks', { method: 'POST', body: JSON.stringify({ userId, reason }) }), 'Referrals switched off for this person');
            setAsking(null);
          }}
        />
      ) : null}
      {asking === 'on' ? (
        <ConfirmDialog
          title={`Switch referrals back on for ${name || whom}?`} confirmLabel="Switch back on" busy={busy}
          message="They will be able to share their code and ask for payouts again."
          onCancel={() => { if (!busy) setAsking(null); }}
          onConfirm={async () => {
            await run(() => apiFetch(`/api/admin/card/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' }), 'Referrals switched back on for this person');
            setAsking(null);
          }}
        />
      ) : null}
    </>
  );
}
