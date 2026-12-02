'use client';
// Send Notification: one message to one customer.
//   Top  - "Who is it for?": pick a customer (or type a mobile number). Shared by every tab.
//   Then - one tab per kind of message: WhatsApp or SMS, WhatsApp, SMS (all three through POST /api/notify, with the
//          same fields as before) and Email (POST /api/admin/email/customers/:id/send).
// The tab is kept in the address (?tab=email). Limits, wording and request bodies live in lib/notify.ts.
import React, { useEffect, useState } from 'react';
import useSWR from 'swr';
import './notify.css';
import { ApiError, apiFetch, getAdmin, swrFetcher } from '@/lib/api';
import { Callout, Card, SearchBox, StatusBadge } from '@/components/ui';
import { EmailConfirmDialog, EmailFields, EmailPreviewCard, sendCustomerEmail, sendTypedEmail, useEmailInfo } from '@/components/email/EmailCompose';
import { useDebounced } from '@/lib/hooks';
import {
  DEFAULT_NOTIFY_TAB, EMPTY_EMAIL, MESSAGE_MAX, NOTIFY_TABS, ONLY_ADMINS, UNVERIFIED_HELP, canSendRole, checkEmailDraft,
  counter, emailBadge, emailGate, isMessageTab, messagePreview, messageProblem, messageSentText, notifyRequestBody,
  notifyTabSearch, parseNotifyTab, phoneDigits, type EmailDraft, type EmailInfo, type MessageChannel, type NotifyTab,
  EMAIL_MODES, EMPTY_TYPED, TYPED_HELP, TYPED_NAME_MAX, defaultEmailMode, typedToProblem, type EmailMode, type TypedTo,
} from '@/lib/notify';

interface CustomerRow { id: string; name?: string | null; phone?: string | null; currentStage: string }
interface SendResult { messageId: string | null; channel: string; status: string; customerId: string }
interface Outcome { ok: boolean; text: string }

function asArray<T>(v: unknown): T[] { return Array.isArray(v) ? (v as T[]) : []; }

export default function NotifyPage() {
  // The tab and the role are read after the first render (the server render has no address bar and no session).
  const [tab, setTab] = useState<NotifyTab>(DEFAULT_NOTIFY_TAB);
  const [role, setRole] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setTab(parseNotifyTab(window.location.search));
    setRole(getAdmin()?.role ?? null);
  }, []);
  const mayNotSend = role !== undefined && !canSendRole(role);

  /* ── who is it for ── */
  const [search, setSearch] = useState('');
  const dSearch = useDebounced(search, 300);
  const [picked, setPicked] = useState<CustomerRow | null>(null);
  const [phone, setPhone] = useState('');
  const { data, isLoading } = useSWR(
    !picked && dSearch.trim().length >= 2 ? `/api/admin/customers?pageSize=8&search=${encodeURIComponent(dSearch.trim())}` : null,
    swrFetcher,
  );
  const results = asArray<CustomerRow>((data as { data?: unknown } | undefined)?.data);
  const email = useEmailInfo(picked?.id);
  const dnc = picked?.currentStage === 'lost';

  /* ── what is being written ── */
  const [text, setText] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [draft, setDraft] = useState<EmailDraft>(EMPTY_EMAIL);
  // The Email tab can go to the picked customer's verified address, or to an address typed here.
  // null = not chosen by hand yet: it follows whether a customer is picked.
  const [modeChoice, setModeChoice] = useState<EmailMode | null>(null);
  const emailMode: EmailMode = modeChoice ?? defaultEmailMode(!!picked);
  const [typed, setTyped] = useState<TypedTo>(EMPTY_TYPED);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const pickTab = (t: NotifyTab) => {
    setTab(t); setOutcome(null);
    window.history.replaceState(null, '', window.location.pathname + notifyTabSearch(window.location.search, t));
  };
  const pick = (c: CustomerRow) => { setPicked(c); setSearch(''); setPhone(''); setOutcome(null); };
  const clearPick = () => { setPicked(null); setOutcome(null); setConfirming(false); };

  async function sendMessage(channel: MessageChannel) {
    setBusy(true); setOutcome(null);
    try {
      const body = notifyRequestBody(channel, { customerId: picked?.id ?? null, phone, text, templateName });
      const res = await apiFetch<SendResult>('/api/notify', { method: 'POST', body: JSON.stringify(body) });
      setOutcome({ ok: true, text: messageSentText(res.data.channel, res.data.messageId) });
      setText(''); setTemplateName('');
    } catch (e) {
      const said = (e as ApiError)?.message;
      setOutcome({ ok: false, text: said ? `Not sent. ${said}` : 'Not sent. Could not send the message.' });
    } finally {
      setBusy(false);
    }
  }

  async function sendEmail() {
    if (emailMode === 'customer' && !picked) return;
    setBusy(true); setOutcome(null);
    const res = emailMode === 'typed'
      ? await sendTypedEmail(typed, draft)
      : await sendCustomerEmail(picked!.id, draft, email.info?.email ?? null);
    setBusy(false); setConfirming(false);
    setOutcome(res);
    if (res.ok) { setDraft(EMPTY_EMAIL); if (emailMode === 'typed') setTyped(EMPTY_TYPED); }
    void email.refresh(); // what is allowed may have changed (a daily limit, a new do-not-contact)
  }
  /** The address the confirm box names. */
  const confirmAddress = emailMode === 'typed' ? typed.email.trim().toLowerCase() : email.info?.email ?? null;

  const result = outcome && (
    <div className={`nt-done ${outcome.ok ? 'ok' : 'err'}`} role={outcome.ok ? 'status' : 'alert'}>
      <span aria-hidden>{outcome.ok ? '✓' : '⚠'}</span>
      <span>{outcome.text}</span>
    </div>
  );

  return (
    <div className="page nt-page">
      <h1 className="page-title">Send Notification</h1>
      <p className="page-sub">Send one message to one customer. Say who it is for, choose the kind of message, write it and send.</p>

      <Card title="Who is it for?" className="nt-who">
        {picked ? (
          <PickedCustomer customer={picked} info={email.info} emailFailed={email.failed} onChange={clearPick} />
        ) : (
          <>
            <SearchBox value={search} onChange={setSearch} placeholder="Search by name or mobile number" />
            {dSearch.trim().length >= 2 && (
              isLoading ? <p className="nt-help">Searching…</p>
                : results.length === 0 ? <p className="nt-help">No customer found. You can still send a WhatsApp or SMS to a mobile number below.</p>
                  : (
                    <div className="nt-results">
                      {results.map((c) => (
                        <button key={c.id} type="button" className="nt-result-row" onClick={() => pick(c)}>
                          <span>{c.name || 'No name'} <span className="mono muted">· {c.phone}</span></span>
                          <StatusBadge status={c.currentStage} label={c.currentStage} />
                        </button>
                      ))}
                    </div>
                  )
            )}
            <div className="nt-or">
              <label className="nt-label" htmlFor="nt-phone">Or type a mobile number</label>
              <input id="nt-phone" className="input mono" value={phone} inputMode="numeric" maxLength={10}
                onChange={(e) => { setPhone(phoneDigits(e.target.value)); setOutcome(null); }} placeholder="9876543210" />
              <p className="nt-help">For WhatsApp and SMS only. For an email, pick a customer above or type an email address on the Email tab.</p>
            </div>
          </>
        )}
        {dnc && <Callout tone="red" icon="⛔">This customer asked not to be contacted. Nothing can be sent to them.</Callout>}
      </Card>

      <div className="nt-tabs" role="tablist" aria-label="Kind of message">
        {NOTIFY_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" id={`nt-tab-${t.key}`} aria-selected={tab === t.key} className={`nt-tab${tab === t.key ? ' on' : ''}`} onClick={() => pickTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="nt-hint">{NOTIFY_TABS.find((t) => t.key === tab)?.hint}</p>

      <div role="tabpanel" aria-labelledby={`nt-tab-${tab}`}>
        {isMessageTab(tab) ? (
          <MessageTab
            channel={tab}
            to={picked?.phone || phone}
            text={text} onText={(v) => { setText(v); setOutcome(null); }}
            templateName={templateName} onTemplate={(v) => { setTemplateName(v); setOutcome(null); }}
            problem={dnc ? 'This customer asked not to be contacted.' : messageProblem({ customerId: picked?.id ?? null, phone, text, templateName })}
            mayNotSend={mayNotSend}
            busy={busy}
            onSend={() => { void sendMessage(tab); }}
            result={result}
          />
        ) : (
          <EmailTab
            customer={picked}
            info={email.info}
            failed={email.failed}
            draft={draft} onDraft={(d) => { setDraft(d); setOutcome(null); }}
            mayNotSend={mayNotSend}
            busy={busy}
            onSend={() => setConfirming(true)}
            result={result}
            mode={emailMode} onMode={(m) => { setModeChoice(m); setOutcome(null); }}
            typed={typed} onTyped={(t) => { setTyped(t); setOutcome(null); }}
          />
        )}
      </div>

      {confirming && confirmAddress && (
        <EmailConfirmDialog
          address={confirmAddress}
          subject={draft.subject.trim()}
          busy={busy}
          onConfirm={() => { void sendEmail(); }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

/* ───────────────────────────── the picked customer ───────────────────────────── */

function PickedCustomer({ customer, info, emailFailed, onChange }: {
  customer: CustomerRow;
  info: EmailInfo | null;
  emailFailed: boolean;
  onChange: () => void;
}) {
  const badge = emailBadge(info);
  return (
    <div className="nt-picked">
      <div style={{ minWidth: 0 }}>
        <div className="nt-picked-name">{customer.name || info?.name || 'No name'}</div>
        <div className="nt-picked-facts">
          <span>Mobile <b className="mono" style={{ color: 'var(--text)' }}>{customer.phone || 'none'}</b></span>
          <span>
            Email{' '}
            {info?.email && <b style={{ color: 'var(--text)' }}>{info.email}</b>}
            {badge ? <span className={`badge tone-${badge.tone}`}>{badge.label}</span>
              : <span className="muted">{emailFailed ? 'could not check' : 'checking…'}</span>}
          </span>
        </div>
      </div>
      <button type="button" className="btn" onClick={onChange}>Change</button>
    </div>
  );
}

/* ───────────────────────────── WhatsApp or SMS / WhatsApp / SMS ───────────────────────────── */

function MessageTab({ channel, to, text, onText, templateName, onTemplate, problem, mayNotSend, busy, onSend, result }: {
  channel: MessageChannel;
  to: string;
  text: string; onText: (v: string) => void;
  templateName: string; onTemplate: (v: string) => void;
  /** Why it cannot be sent yet; null when it can. */
  problem: string | null;
  mayNotSend: boolean;
  busy: boolean;
  onSend: () => void;
  result: React.ReactNode;
}) {
  const preview = messagePreview(channel, { text, templateName });
  const templateLabel = channel === 'sms' ? 'Registered SMS template ID' : channel === 'whatsapp' ? 'WhatsApp template name' : 'Template name or ID';
  const templateHelp = channel === 'sms'
    ? 'The ID of the registered (DLT) template the text matches. Without it the SMS is usually not delivered.'
    : channel === 'whatsapp'
      ? 'An approved WhatsApp template. Leave the message empty to send the template as it is.'
      : 'An approved WhatsApp template name, or the registered SMS template ID. Optional when you write a message.';
  const why = mayNotSend ? ONLY_ADMINS : problem;
  return (
    <div className="nt-grid">
      <Card title="Write the message">
        <div className="nt-fields">
          <div>
            <div className="nt-label-row">
              <label className="nt-label" htmlFor="nt-text">Message</label>
              <span className="nt-count">{counter(text.length, MESSAGE_MAX)}</span>
            </div>
            <textarea id="nt-text" className="input nt-text" rows={6} value={text} maxLength={MESSAGE_MAX}
              onChange={(e) => onText(e.target.value)} placeholder="Hi Sachin, following up on our call: your ₹2,00,000 offer is ready…" />
          </div>
          <div>
            <label className="nt-label" htmlFor="nt-template">{templateLabel} <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <input id="nt-template" className="input" value={templateName} onChange={(e) => onTemplate(e.target.value)} placeholder={channel === 'sms' ? 'For example 1277179300146510723' : 'For example offers_ready'} />
            <p className="nt-help">{templateHelp}</p>
          </div>
        </div>
        <div className="nt-send">
          <span className="nt-why">{why ?? (to ? `Goes to +91 ${to}` : '')}</span>
          <button type="button" className="btn btn-primary" disabled={busy || mayNotSend || !!problem} aria-busy={busy} onClick={onSend}>
            {busy ? 'Sending…' : channel === 'sms' ? 'Send SMS' : channel === 'whatsapp' ? 'Send WhatsApp' : 'Send message'}
          </button>
        </div>
        {result}
      </Card>

      <Card title="Preview" sub="What the customer will see on their phone.">
        <div className="nt-phone">
          <div className="nt-phone-to">{to ? `To +91 ${to}` : 'Nobody chosen yet'}</div>
          <div className={`nt-bubble${channel === 'sms' ? '' : ' whatsapp'}${preview.text ? '' : ' empty'}`}>{preview.text ?? preview.note}</div>
          {preview.template && <div className="nt-template">Template: <span className="mono">{preview.template}</span></div>}
          {channel === 'auto' && <div className="nt-template">Shown as WhatsApp. If WhatsApp cannot be sent, the same text goes by SMS.</div>}
        </div>
      </Card>
    </div>
  );
}

/* ───────────────────────────── Email ───────────────────────────── */

function EmailTab({ customer, info, failed, draft, onDraft, mayNotSend, busy, onSend, result, mode, onMode, typed, onTyped }: {
  customer: CustomerRow | null;
  info: EmailInfo | null;
  failed: boolean;
  draft: EmailDraft; onDraft: (d: EmailDraft) => void;
  mayNotSend: boolean;
  busy: boolean;
  onSend: () => void;
  result: React.ReactNode;
  /** Who it goes to: the picked customer's verified address, or an address typed here. */
  mode: EmailMode; onMode: (m: EmailMode) => void;
  typed: TypedTo; onTyped: (t: TypedTo) => void;
}) {
  const isTyped = mode === 'typed';
  const gate = emailGate({ hasCustomer: !!customer, info, failed });
  const check = checkEmailDraft(draft);
  const typedProblem = typedToProblem(typed);
  // What stops the send, in the order the admin would fix it.
  const blocked = isTyped ? !!typedProblem : gate.blocked;
  const why = mayNotSend ? ONLY_ADMINS
    : isTyped ? (typedProblem ?? `Goes to ${typed.email.trim().toLowerCase()}`)
      : gate.loading ? 'Checking this customer’s email…'
        : !gate.blocked && info?.email ? `Goes to ${info.email}`
          : '';
  const draftWhy = !blocked && !mayNotSend && !check.ok ? (check.subject ?? check.body ?? 'Write a subject and a message.') : null;
  return (
    <div className="nt-grid">
      <Card title="Write the email">
        <div className="nt-to">
          <span className="nt-label">Send it to</span>
          <div className="nt-seg" role="radiogroup" aria-label="Send it to">
            {EMAIL_MODES.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} className={`nt-seg-btn${mode === m.key ? ' on' : ''}`} onClick={() => onMode(m.key)}>{m.label}</button>
            ))}
          </div>
          {isTyped ? (
            <>
              <div className="nt-to-fields">
                <div>
                  <label className="nt-label" htmlFor="nt-to-email">Email address</label>
                  <input id="nt-to-email" className="input" type="email" inputMode="email" autoComplete="off" maxLength={254} value={typed.email}
                    onChange={(e) => onTyped({ ...typed, email: e.target.value })} placeholder="name@example.com" />
                </div>
                <div>
                  <label className="nt-label" htmlFor="nt-to-name">Name <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
                  <input id="nt-to-name" className="input" maxLength={TYPED_NAME_MAX} value={typed.name}
                    onChange={(e) => onTyped({ ...typed, name: e.target.value })} placeholder="Used in the greeting, for example Ravi" />
                </div>
              </div>
              <p className="nt-help">{TYPED_HELP}</p>
            </>
          ) : (
            !gate.reason && (
              <p className="nt-help" style={{ marginTop: 8 }}>
                {customer ? <>Goes to the email this customer has verified.</> : <>Pick a customer in “Who is it for?” above, or choose “Type an email address”.</>}
              </p>
            )
          )}
          {/* Why it cannot go to this customer, said BEFORE the message is written, with the way round it. */}
          {!isTyped && gate.reason && (
            <div style={{ marginTop: 10 }}><Callout tone="amber">
            {gate.reason}
            {gate.unverified && <><br />{UNVERIFIED_HELP}</>}
            <br />
            <button type="button" className="nt-link" onClick={() => { onTyped({ email: typed.email || info?.email || '', name: typed.name || info?.name || customer?.name || '' }); onMode('typed'); }}>
              Type an email address instead
            </button>
            </Callout></div>
          )}
        </div>

        <EmailFields draft={draft} onChange={onDraft} />
        <div className="nt-send">
          <span className="nt-why">{draftWhy ?? why}</span>
          <button type="button" className="btn btn-primary" disabled={busy || mayNotSend || blocked || !check.ok} onClick={onSend}>Send email</button>
        </div>
        {result}
      </Card>

      <Card title="Preview" sub={isTyped ? 'The email as it will be read.' : 'The email as the customer will read it.'}>
        <EmailPreviewCard name={isTyped ? typed.name : info?.name ?? customer?.name} to={isTyped ? (typedProblem ? null : typed.email.trim().toLowerCase()) : info?.email} draft={draft} />
      </Card>
    </div>
  );
}
