'use client';
// Small pieces shared by the Card referrals page and the customer page's "Card & referrals" tab: the status pill, the
// side panel, the "give a reason" dialog, the name + mobile cell and the hook every action goes through.
import React, { useCallback, useEffect, useState } from 'react';
import { statusLabel, statusTone, type Labels, type StatusKind } from '@/lib/cardReferrals';

export function Pill({ kind, status, labels }: { kind: StatusKind; status: string | null | undefined; labels?: Labels | null }) {
  if (!status) return <span className="muted">—</span>;
  return <span className={`badge tone-${statusTone(kind, status)}`}>{statusLabel(kind, status, labels)}</span>;
}

/** A small tag beside a name ("Switched off", "Tax check"). */
export function Tag({ tone = 'red', title, children }: { tone?: 'red' | 'amber' | 'grey'; title?: string; children: React.ReactNode }) {
  return <span className={`cr-tag cr-tag-${tone}`} title={title}>{children}</span>;
}

/** Name over mobile number, the way every list on this page shows a person. */
export function Who({ name, phone, missing = '—', children }: { name: string | null | undefined; phone: string | null | undefined; missing?: string; children?: React.ReactNode }) {
  const gone = !name && !phone;
  return (
    <div className="cr-who">
      <div className="cr-who-name">{gone ? <span className="muted">{missing}</span> : (name || '—')}{children}</div>
      {phone ? <div className="cr-who-phone mono">{phone}</div> : null}
    </div>
  );
}

/** A panel that slides in from the right. Esc or a click outside closes it. */
export function Drawer({ title, sub, onClose, children }: { title: React.ReactNode; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="cr-drawer-back" onClick={onClose}>
      <aside className="cr-drawer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header className="cr-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="cr-drawer-title">{title}</div>
            {sub ? <div className="cr-drawer-sub">{sub}</div> : null}
          </div>
          <button type="button" className="btn cr-drawer-x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="cr-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

/** One "label: value" line inside a panel. */
export function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="cr-line"><span className="cr-line-label">{label}</span><span className="cr-line-value">{children}</span></div>;
}

/**
 * A confirmation that needs something typed first (a reason, a bank reference number). The confirm button stays off
 * until `problem(text)` returns null.
 */
export function InputDialog({
  title, message, label, placeholder, confirmLabel, tone = 'brand', multiline = true, busy, problem, onConfirm, onCancel,
}: {
  title: string; message?: React.ReactNode; label: string; placeholder?: string; confirmLabel: string; tone?: 'brand' | 'red';
  multiline?: boolean; busy?: boolean; problem: (text: string) => string | null; onConfirm: (text: string) => void; onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onCancel(); }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const bad = problem(text);
  return (
    <div className="cr-dialog-back" onClick={onCancel}>
      <form
        className="card card-pad cr-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!bad && !busy) onConfirm(text.trim()); }}
      >
        <h3 className="card-title">{title}</h3>
        {message ? <div className="muted cr-dialog-msg">{message}</div> : null}
        <label className="cr-field">
          <span>{label}</span>
          {multiline
            ? <textarea className="input" rows={3} autoFocus value={text} placeholder={placeholder} maxLength={300} onChange={(e) => setText(e.target.value)} />
            : <input className="input" autoFocus value={text} placeholder={placeholder} maxLength={80} onChange={(e) => setText(e.target.value)} />}
        </label>
        {touched && bad ? <p className="cr-err" role="alert">{bad}</p> : null}
        <div className="row" style={{ gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !!bad} style={tone === 'red' ? { background: 'var(--red)', borderColor: 'var(--red)' } : undefined}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export const reasonProblem = (text: string) => (text.trim().length < 3 ? 'Write a reason (at least 3 letters).' : null);

export interface Notice { ok: boolean; text: string }

/**
 * Every write on the page goes through this: one request at a time (buttons are disabled while `busy`), the server's
 * own message on success and its error sentence on failure, and `after` (reload the list and the summary) either way
 * a change may have happened. Returns true when the request worked.
 */
export function useAction(after: () => void | Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const run = useCallback(async (fn: () => Promise<{ message?: string } | void>, okText?: string): Promise<boolean> => {
    setBusy(true); setNotice(null);
    try {
      const res = await fn();
      setNotice({ ok: true, text: (res && res.message) || okText || 'Saved' });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.' });
      return false;
    } finally {
      try { await after(); } catch { /* the list shows its own error */ }
      setBusy(false);
    }
  }, [after]);
  return { busy, notice, setNotice, run };
}

export function NoticeLine({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return <div className={`cr-notice ${notice.ok ? 'cr-notice-ok' : 'cr-notice-bad'}`} role={notice.ok ? 'status' : 'alert'}>{notice.text}</div>;
}
