'use client';
// Pieces shared by the campaign screens.
import React from 'react';
import type { Counts } from '@/lib/campaigns';

/** One bar: sent (green), failed (red), left out (amber); what is still waiting is the grey track. */
export function ProgressBar({ counts, big }: { counts: Counts; big?: boolean }) {
  const total = counts.pending + counts.sending + counts.sent + counts.failed + counts.skipped;
  const w = (n: number) => `${total ? Math.min(100, (n / total) * 100) : 0}%`;
  return (
    <div className={`wc-bar${big ? ' big' : ''}`} role="img" aria-label={`${counts.sent} sent, ${counts.failed} failed, ${counts.skipped} left out, of ${total}`}>
      <span className="sent" style={{ width: w(counts.sent) }} />
      <span className="failed" style={{ width: w(counts.failed) }} />
      <span className="skipped" style={{ width: w(counts.skipped) }} />
    </div>
  );
}

/** The message as it will look on the phone. */
export function PhonePreview({ to, text, note }: { to?: string | null; text: string | null; note?: React.ReactNode }) {
  return (
    <div>
      <div className="wc-phone">
        <div className="wc-phone-to">{to ? `To ${to}` : 'Preview'}</div>
        <div className={`wc-bubble${text ? '' : ' empty'}`}>{text || 'Choose a template to see the message here.'}</div>
      </div>
      {note && <div className="wc-preview-note">{note}</div>}
    </div>
  );
}
