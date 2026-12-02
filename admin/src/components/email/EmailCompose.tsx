'use client';
// Writing and sending one email to one customer. Shared by the Send Notification page's Email tab (fields and preview
// laid out on the page, then the confirmation) and the Email button on a customer's Alerts tab (everything in one
// small dialog). The server decides who may be emailed and sends it; the limits and words live in lib/notify.ts.
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import useSWR from 'swr';
import '@/components/sendActions.css';
import './email.css';
import { ApiError, apiFetch, swrFetcher } from '@/lib/api';
import {
  BODY_MAX, EMPTY_EMAIL, SUBJECT_MAX, checkEmailDraft, counter, emailConfirmText, emailFailureText, emailPreview,
  emailRequestBody, emailSentText, type EmailDraft, type EmailInfo, typedEmailBody, type TypedTo,
} from '@/lib/notify';

const infoPath = (customerId: string) => `/api/admin/email/customers/${customerId}`;

/** Whether this customer can be emailed, and at which address (the server's answer). */
export function useEmailInfo(customerId: string | null | undefined) {
  const res = useSWR(customerId ? infoPath(customerId) : null, swrFetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const info = (res.data?.data as EmailInfo | undefined) ?? null;
  return { info, failed: !!res.error && !info, loading: res.isLoading, refresh: res.mutate };
}

export interface EmailSendResult { ok: boolean; text: string }

/** Send it. Never throws: the answer is one sentence to show. */
/** Send to an address the admin typed (no customer, no verification needed). */
export async function sendTypedEmail(to: TypedTo, draft: EmailDraft): Promise<EmailSendResult> {
  const body = typedEmailBody(to, draft);
  try {
    const res = await apiFetch<{ sent: boolean; to?: string | null; reason?: string | null }>('/api/admin/email/direct/send', { method: 'POST', body: JSON.stringify(body) });
    const d = res.data;
    if (d && d.sent === false) return { ok: false, text: emailFailureText(undefined, d.reason ?? undefined) };
    return { ok: true, text: emailSentText(d?.to || body.email) };
  } catch (e) {
    const err = e as ApiError;
    return { ok: false, text: emailFailureText(err?.status, err?.message) };
  }
}

export async function sendCustomerEmail(customerId: string, draft: EmailDraft, fallbackAddress: string | null): Promise<EmailSendResult> {
  try {
    const res = await apiFetch<{ sent: boolean; to?: string | null; reason?: string | null }>(`${infoPath(customerId)}/send`, {
      method: 'POST',
      body: JSON.stringify(emailRequestBody(draft)),
    });
    const d = res.data;
    if (d && d.sent === false) return { ok: false, text: emailFailureText(undefined, d.reason ?? undefined) };
    return { ok: true, text: emailSentText(d?.to || fallbackAddress || 'the customer') };
  } catch (e) {
    const err = e as ApiError;
    return { ok: false, text: emailFailureText(err?.status, err?.message) };
  }
}

/* ───────────────────────────── fields ───────────────────────────── */

export function EmailFields({ draft, onChange, disabled, subjectRef }: {
  draft: EmailDraft;
  onChange: (d: EmailDraft) => void;
  disabled?: boolean;
  subjectRef?: React.Ref<HTMLInputElement>;
}) {
  const subjectId = useId();
  const bodyId = useId();
  const check = checkEmailDraft(draft);
  return (
    <div className="em-fields">
      <div>
        <div className="em-label-row">
          <label htmlFor={subjectId} className="em-label">Subject</label>
          <span className="em-count">{counter(draft.subject.length, SUBJECT_MAX)}</span>
        </div>
        <input
          ref={subjectRef}
          id={subjectId}
          className="input"
          value={draft.subject}
          maxLength={SUBJECT_MAX}
          disabled={disabled}
          aria-invalid={!!check.subject}
          aria-describedby={check.subject ? `${subjectId}-err` : undefined}
          onChange={(e) => onChange({ ...draft, subject: e.target.value })}
          placeholder="What the email is about"
        />
        {check.subject && <div id={`${subjectId}-err`} className="em-problem">{check.subject}</div>}
      </div>
      <div>
        <div className="em-label-row">
          <label htmlFor={bodyId} className="em-label">Message</label>
          <span className="em-count">{counter(draft.body.length, BODY_MAX)}</span>
        </div>
        <textarea
          id={bodyId}
          className="input em-body"
          rows={8}
          value={draft.body}
          maxLength={BODY_MAX}
          disabled={disabled}
          aria-invalid={!!check.body}
          aria-describedby={check.body ? `${bodyId}-err` : undefined}
          onChange={(e) => onChange({ ...draft, body: e.target.value })}
          placeholder="Write the message. The greeting and the sign-off are added for you."
        />
        {check.body && <div id={`${bodyId}-err`} className="em-problem">{check.body}</div>}
      </div>
    </div>
  );
}

/* ───────────────────────────── preview ───────────────────────────── */

/** The email as the customer will read it. */
export function EmailPreviewCard({ name, to, draft }: { name: string | null | undefined; to: string | null | undefined; draft: EmailDraft }) {
  const p = emailPreview(name, draft);
  return (
    <div className="em-preview">
      <dl className="em-meta">
        <div><dt>To</dt><dd className="mono">{to || 'No address yet'}</dd></div>
        <div><dt>Subject</dt><dd style={{ fontWeight: 600 }}>{p.subject}</dd></div>
      </dl>
      <div className="em-mail" aria-label="Email preview">
        <div className="em-mail-head"><b>SwiftLoan</b><span>Support</span></div>
        <div className="em-mail-body">
          <p>{p.greeting}</p>
          {p.empty
            ? <p className="em-mail-empty">Your message will show here as you type.</p>
            : p.paragraphs.map((para, i) => <p key={i} style={{ whiteSpace: 'pre-wrap' }}>{para}</p>)}
          <p>{p.signOff[0]}<br />{p.signOff[1]}</p>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── dialog shell ───────────────────────────── */

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]';

/** A small modal: Esc closes, Tab stays inside, focus goes back to whatever opened it. */
function DialogShell({ title, busy, onClose, children, initialFocus }: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** The element to focus first. Without one, the first control in the dialog. */
  initialFocus?: React.RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    (initialFocus?.current ?? ref.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { if (!busyRef.current) { e.stopPropagation(); closeRef.current(); } return; }
      if (e.key !== 'Tab') return;
      const nodes = ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || !nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      else if (!ref.current?.contains(active)) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="adm-send-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={ref} className="adm-send-dialog em-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h3 id={titleId}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/* ───────────────────────────── confirmation ───────────────────────────── */

/** "Send this email to <address>?" Focus starts on Cancel, so pressing Enter by reflex never sends. */
export function EmailConfirmDialog({ address, subject, busy, error, onConfirm, onCancel }: {
  address: string;
  subject: string;
  busy: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <DialogShell title={emailConfirmText(address)} busy={busy} onClose={onCancel} initialFocus={cancelRef}>
      <dl className="adm-send-facts">
        <div><dt>To</dt><dd className="mono" style={{ overflowWrap: 'anywhere' }}>{address}</dd></div>
        <div><dt>Subject</dt><dd style={{ overflowWrap: 'anywhere' }}>{subject}</dd></div>
      </dl>
      <p className="adm-send-consequence">It goes out now from SwiftLoan Support and cannot be taken back.</p>
      {error && <p className="adm-send-error" role="alert">{error}</p>}
      <div className="adm-send-actions">
        <button ref={cancelRef} type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy} aria-busy={busy}>
          {busy ? 'Sending...' : 'Send email'}
        </button>
      </div>
    </DialogShell>
  );
}

/* ───────────────────────────── compose dialog (customer page) ───────────────────────────── */

/** Subject + Message in a dialog, then the same confirmation, then the send. */
export function EmailComposeDialog({ customerId, info, onSent, onClose }: {
  customerId: string;
  info: EmailInfo;
  /** Called once the email went out, with the sentence to show. */
  onSent: (text: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<EmailDraft>(EMPTY_EMAIL);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const address = info.email ?? '';
  const check = checkEmailDraft(draft);

  const send = useCallback(async () => {
    setBusy(true); setError(null);
    const res = await sendCustomerEmail(customerId, draft, address);
    setBusy(false);
    if (res.ok) onSent(res.text); else setError(res.text);
  }, [customerId, draft, address, onSent]);

  if (confirming) {
    return (
      <EmailConfirmDialog
        address={address}
        subject={draft.subject.trim()}
        busy={busy}
        error={error}
        onConfirm={() => { void send(); }}
        onCancel={() => { setConfirming(false); setError(null); }}
      />
    );
  }
  return (
    <DialogShell title="Send an email" busy={false} onClose={onClose} initialFocus={subjectRef}>
      <dl className="adm-send-facts">
        <div><dt>To</dt><dd className="mono" style={{ overflowWrap: 'anywhere' }}>{address}</dd></div>
      </dl>
      <EmailFields draft={draft} onChange={setDraft} subjectRef={subjectRef} />
      <p className="adm-send-muted em-dialog-note">It starts with &ldquo;{emailPreview(info.name, draft).greeting}&rdquo; and ends with &ldquo;Regards, SwiftLoan Support&rdquo;.</p>
      <div className="adm-send-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!check.ok} onClick={() => setConfirming(true)}>Send</button>
      </div>
    </DialogShell>
  );
}
