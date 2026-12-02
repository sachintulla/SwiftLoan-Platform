'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher, apiFetch } from '@/lib/api';
import { Card, StatusBadge, SearchBox, FilterChips, Pagination, TableSkeleton, Empty, Callout } from '@/components/ui';
import { dateStr, dateTimeStr, timeAgo, inr } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';

type Status = 'open' | 'in_progress' | 'resolved';
interface Ticket {
  id: string; ref: string; ticketNo: number; type: 'query' | 'grievance'; category: string; categoryLabel: string;
  subject: string; body: string | null; status: Status; applicationId: string | null;
  createdAt: string; updatedAt: string; resolvedAt: string | null; emailSentAt: string | null; emailError: string | null;
  /** Where our replies are emailed; null = the customer sees them on their Support page only. */
  contactEmail: string | null; source: string | null;
  ackEmailSentAt: string | null; ackEmailError: string | null;
  /** The customer wrote last (or nobody has answered yet) on an unresolved ticket. */
  awaitingReply: boolean;
  user: { id: string; fullName: string | null; phone: string; email: string | null; createdAt?: string };
}
interface Message {
  id: string; author: 'customer' | 'team' | 'system'; channel: string; body: string; createdAt: string;
  adminName: string | null; emailTo: string | null; emailSentAt: string | null; emailError: string | null;
}
/** What the server says happened to the customer's email after a reply or a status change. */
interface MailOutcome { hasEmail: boolean; sent: boolean; to: string | null; reason?: string }
interface Detail extends Ticket {
  messages: Message[];
  application: { id: string; ref: string; amount: number; status: string; tenureMonths: number; createdAt: string } | null;
  otherTickets: { id: string; ref: string; categoryLabel: string; subject: string; status: Status; createdAt: string }[];
}
interface Summary { open: number; in_progress: number; resolved: number; total: number; needsAction: number; grievancesOpen: number; awaitingReply: number; mailConfigured: boolean }

const STATUS_FILTERS = [
  { key: '', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'resolved', label: 'Resolved' },
] as const;
const TYPE_FILTERS = [
  { key: '', label: 'All types' },
  { key: 'query', label: 'Queries' },
  { key: 'grievance', label: 'Grievances' },
] as const;
const STATUS_LABEL: Record<Status, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };

export default function SupportPage() {
  // useSearchParams needs a Suspense boundary for static prerendering.
  return <Suspense fallback={<div className="page"><TableSkeleton /></div>}><SupportDesk /></Suspense>;
}

function SupportDesk() {
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get('ticket');

  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [awaiting, setAwaiting] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const dSearch = useDebounced(search, 300);

  const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(status ? { status } : {}), ...(type ? { type } : {}), ...(awaiting ? { awaiting: '1' } : {}), ...(dSearch ? { search: dSearch } : {}) });
  const { data, isLoading, mutate } = useSWR(`/api/admin/support?${qs.toString()}`, swrFetcher, { refreshInterval: 15000 });
  const { data: sumRes, mutate: mutateSummary } = useSWR('/api/admin/support/summary', swrFetcher, { refreshInterval: 15000 });
  const rows = (data?.data ?? []) as Ticket[];
  const pg = data?.pagination;
  const sum = sumRes?.data as Summary | undefined;

  const open = (id: string | null) => router.replace(id ? `/support?ticket=${encodeURIComponent(id)}` : '/support', { scroll: false });
  const refresh = () => { mutate(); mutateSummary(); };

  return (
    <div className="page">
      <h1 className="page-title">Support Tickets</h1>
      <p className="page-sub">Requests and grievances raised by customers from the website and app. Click a ticket to read the conversation, reply or change its status. A reply is shown on the customer&apos;s Support page and emailed to them when the ticket has an email address.</p>

      {sum && !sum.mailConfigured && (
        <div style={{ marginBottom: 14 }}>
          <Callout tone="amber" icon="✉">
            Email is not set up on the server (<span className="mono">SMTP_HOST</span>, <span className="mono">MAIL_FROM</span>, <span className="mono">SUPPORT_NOTIFY_TO</span>). Tickets and replies are still saved, and customers still see replies on their Support page, but no email goes out: not to the team for a new ticket, and not to the customer for a reply.
          </Callout>
        </div>
      )}

      <div className="row wrap" style={{ gap: 12, marginBottom: 14 }}>
        <Tile label="Waiting for our reply" value={sum?.awaitingReply} tone="red" />
        <Tile label="Needs action" value={sum?.needsAction} tone="amber" />
        <Tile label="Open" value={sum?.open} tone="amber" />
        <Tile label="In progress" value={sum?.in_progress} tone="blue" />
        <Tile label="Resolved" value={sum?.resolved} tone="green" />
        <Tile label="Grievances pending" value={sum?.grievancesOpen} tone="red" />
      </div>

      <Card>
        <div className="row between wrap" style={{ gap: 12, marginBottom: 14 }}>
          <div className="row wrap" style={{ gap: 14 }}>
            <FilterChips options={STATUS_FILTERS as unknown as { key: string; label: string }[]} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
            <FilterChips options={TYPE_FILTERS as unknown as { key: string; label: string }[]} value={type} onChange={(v) => { setType(v); setPage(1); }} />
            <button className={`chip-filter ${awaiting ? 'active' : ''}`} aria-pressed={awaiting} onClick={() => { setAwaiting(!awaiting); setPage(1); }}>Waiting for our reply</button>
          </div>
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Ticket #, name, phone, email, subject…" />
        </div>

        {isLoading ? <TableSkeleton /> : rows.length === 0 ? <Empty label="No tickets match" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Ticket</th><th>Customer</th><th>Category</th><th>Subject</th><th>Status</th><th>Team mail</th><th>Raised</th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} onClick={() => open(t.id)} style={t.id === selectedId ? { background: 'var(--teal-bg)' } : undefined}>
                    <td className="mono">{t.ref}{t.type === 'grievance' && <span className="badge tone-red" style={{ marginLeft: 8 }}>Grievance</span>}</td>
                    <td>{t.user.fullName || '—'}<div className="muted mono" style={{ fontSize: 11.5 }}>+91 {t.user.phone}</div></td>
                    <td>{t.categoryLabel.split(' (')[0]}</td>
                    <td style={{ maxWidth: 320 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.subject}</div></td>
                    <td><StatusBadge status={t.status} label={STATUS_LABEL[t.status]} />{t.awaitingReply && <div style={{ fontSize: 11.5, color: 'var(--red)', marginTop: 3 }}>Waiting for our reply</div>}</td>
                    <td>{t.emailSentAt ? <span className="muted" title={`Emailed ${timeAgo(t.emailSentAt)}`}>✓ sent</span> : <span style={{ color: 'var(--amber)' }} title={t.emailError ?? 'Not emailed'}>not sent</span>}</td>
                    <td className="muted" title={dateStr(t.createdAt)}>{timeAgo(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pg && <Pagination page={pg.page} totalPages={pg.totalPages} onPage={setPage} />}
      </Card>

      {selectedId && <TicketPanel key={selectedId} id={selectedId} onClose={() => open(null)} onChanged={refresh} onOpen={open} />}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: number | undefined; tone: 'amber' | 'blue' | 'green' | 'red' }) {
  return (
    <div className="card card-pad" style={{ minWidth: 150, flex: '1 1 150px' }}>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2, color: `var(--${tone})` }}>{value ?? '—'}</div>
    </div>
  );
}

/** One line for the desk about what happened to the customer's email. */
function mailLine(e: MailOutcome | null | undefined): string {
  if (!e) return '';
  if (!e.hasEmail) return ' This ticket has no email address, so nothing was emailed.';
  if (e.sent) return ` Emailed to ${e.to}.`;
  return ` The email was NOT sent: ${e.reason ?? 'unknown error'}.`;
}

function TicketPanel({ id, onClose, onChanged, onOpen }: { id: string; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  // Refreshed while open, so a customer's new message shows without closing the panel.
  const { data, isLoading, error, mutate } = useSWR(`/api/admin/support/${id}`, swrFetcher, { refreshInterval: 15000 });
  const t = data?.data as Detail | undefined;
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  /** Run one action; `done` turns the server's answer into the line shown to the admin. */
  async function act(label: string, path: string, method: 'POST' | 'PATCH', body: unknown, done: (data: unknown) => { tone: 'green' | 'red'; text: string }) {
    setBusy(label); setMsg(null);
    try {
      const res = await apiFetch(`/api/admin/support/${id}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      setMsg(done((res as { data?: unknown })?.data));
      return true;
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message || 'That did not work' });
      return false;
    } finally {
      await mutate(); onChanged(); setBusy(null);
    }
  }

  const setStatus = (status: Status) => act(status, '', 'PATCH', { status }, (d) => {
    const e = (d as { email?: MailOutcome | null })?.email;
    return { tone: e && e.hasEmail && !e.sent ? 'red' : 'green', text: `Status updated.${status === 'resolved' ? mailLine(e) : ''}` };
  });

  async function sendReply(resolve: boolean) {
    const ok = await act(resolve ? 'reply-resolve' : 'reply', '/reply', 'POST', { body: reply.trim(), resolve }, (d) => {
      const e = (d as { email?: MailOutcome })?.email;
      return {
        tone: e && e.hasEmail && !e.sent ? 'red' : 'green',
        text: `Reply saved${resolve ? ' and ticket resolved' : ''}. The customer can see it on their Support page.${mailLine(e)}`,
      };
    });
    if (ok) setReply('');
  }

  const resendMessage = (messageId: string) => act(`m:${messageId}`, `/messages/${messageId}/resend`, 'POST', undefined, () => ({ tone: 'green', text: 'Email sent to the customer.' }));
  const resendAck = () => act('ack', '/resend-ack', 'POST', undefined, () => ({ tone: 'green', text: 'Email sent to the customer.' }));
  const resend = () => act('mail', '/resend-email', 'POST', undefined, () => ({ tone: 'green', text: 'Notification email sent to the support inbox.' }));

  const canReply = reply.trim().length > 0 && busy === null;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,32,0.45)', zIndex: 900, display: 'flex', justifyContent: 'flex-end' }} onClick={onClose}>
      <aside className="card" style={{ width: '100%', maxWidth: 560, height: '100%', borderRadius: 0, overflowY: 'auto', padding: 22 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ticket details">
        <div className="row between" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="mono muted" style={{ fontSize: 12 }}>{t?.ref ?? 'Ticket'}</div>
            <h2 style={{ margin: '4px 0 0', fontSize: 18, lineHeight: 1.3 }}>{t?.subject ?? 'Loading…'}</h2>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {isLoading && <div style={{ marginTop: 18 }}><TableSkeleton rows={5} cols={2} /></div>}
        {error && <div style={{ marginTop: 18 }}><Callout tone="red">Could not load this ticket.</Callout></div>}

        {t && (
          <>
            <div className="row wrap" style={{ gap: 8, margin: '12px 0 16px' }}>
              <StatusBadge status={t.status} label={STATUS_LABEL[t.status]} />
              {t.awaitingReply && <span className="badge tone-red">Waiting for our reply</span>}
              {t.type === 'grievance' && <span className="badge tone-red">Grievance · reply within 24h</span>}
              <span className="badge tone-grey">{t.categoryLabel}</span>
              <span className="muted" style={{ fontSize: 12 }}>Raised {dateTimeStr(t.createdAt)} · {timeAgo(t.createdAt)}{t.source ? ` · from the ${t.source}` : ''}</span>
            </div>

            <Section title="Conversation">
              <Bubble who="Customer" when={t.createdAt} side="customer">{t.body || <span className="muted">No message provided.</span>}</Bubble>
              {t.messages.map((m) => m.author === 'system' ? (
                <div key={m.id} className="muted" style={{ fontSize: 12, textAlign: 'center', margin: '10px 0' }}>
                  {m.body}{m.adminName ? ` · ${m.adminName}` : ''} · {dateTimeStr(m.createdAt)}
                  {m.channel === 'system:resolved' && <MailState m={m} hasEmail={!!t.contactEmail} busy={busy} onResend={() => resendMessage(m.id)} />}
                </div>
              ) : (
                <Bubble key={m.id} who={m.author === 'team' ? (m.adminName ? `SwiftLoan · ${m.adminName}` : 'SwiftLoan') : 'Customer'} when={m.createdAt} side={m.author}>
                  {m.body}
                  {m.author === 'team' && <MailState m={m} hasEmail={!!t.contactEmail} busy={busy} onResend={() => resendMessage(m.id)} />}
                </Bubble>
              ))}
            </Section>

            <Section title="Reply to customer">
              <textarea className="input" rows={4} value={reply} maxLength={2000} onChange={(e) => setReply(e.target.value)} placeholder="Write your reply." style={{ resize: 'vertical', lineHeight: 1.5 }} />
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                {t.contactEmail
                  ? <>Shown on the customer&apos;s Support page and emailed to <strong>{t.contactEmail}</strong>.</>
                  : <>Shown on the customer&apos;s Support page only: this ticket has no email address.</>}
              </div>
              <div className="row between wrap" style={{ marginTop: 8, gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>{reply.length}/2000</span>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn" disabled={!canReply} onClick={() => sendReply(true)}>{busy === 'reply-resolve' ? 'Sending…' : 'Send and resolve'}</button>
                  <button className="btn btn-primary" disabled={!canReply} onClick={() => sendReply(false)}>{busy === 'reply' ? 'Sending…' : 'Send reply'}</button>
                </div>
              </div>
            </Section>

            {msg && <div style={{ marginBottom: 14 }}><Callout tone={msg.tone === 'green' ? 'blue' : 'red'}>{msg.text}</Callout></div>}

            <Section title="Status">
              <div className="row wrap" style={{ gap: 8 }}>
                {(['open', 'in_progress', 'resolved'] as Status[]).map((s) => (
                  <button key={s} className={`chip-filter ${t.status === s ? 'active' : ''}`} disabled={busy !== null || t.status === s} onClick={() => setStatus(s)}>{STATUS_LABEL[s]}</button>
                ))}
              </div>
              {t.resolvedAt && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Resolved {dateTimeStr(t.resolvedAt)}</div>}
            </Section>

            <Section title="Customer">
              <KV k="Name" v={t.user.fullName || '—'} />
              <KV k="Mobile" v={<a href={`tel:+91${t.user.phone}`}>+91 {t.user.phone}</a>} />
              <KV k="Ticket email" v={t.contactEmail ? <a href={`mailto:${t.contactEmail}`}>{t.contactEmail}</a> : 'None given'} />
              {t.user.email && t.user.email !== t.contactEmail && <KV k="Account email" v={t.user.email} />}
              <KV k="Profile" v={<Link href={`/users/${t.user.id}`}>Open user profile →</Link>} />
            </Section>

            {t.application && (
              <Section title="Linked application">
                <KV k="Reference" v={<Link href={`/loans/${t.application.id}`}>{t.application.ref} →</Link>} />
                <KV k="Amount" v={inr(t.application.amount)} />
                <KV k="Status" v={<StatusBadge status={t.application.status} />} />
              </Section>
            )}

            <Section title="Emails about this ticket">
              <div className="row between" style={{ padding: '4px 0' }}>
                {t.emailSentAt
                  ? <span className="muted" style={{ fontSize: 13 }}>✓ New-ticket email sent to the support inbox {timeAgo(t.emailSentAt)}</span>
                  : <span style={{ fontSize: 13, color: 'var(--amber)' }}>New-ticket email to the support inbox not sent{t.emailError ? `: ${t.emailError}` : ''}</span>}
                <button className="btn" disabled={busy !== null} onClick={resend}>{busy === 'mail' ? 'Sending…' : t.emailSentAt ? 'Resend' : 'Send now'}</button>
              </div>
              <div className="row between" style={{ padding: '4px 0' }}>
                {!t.contactEmail
                  ? <span className="muted" style={{ fontSize: 13 }}>No &quot;we got your ticket&quot; email: the customer gave no email address</span>
                  : t.ackEmailSentAt
                    ? <span className="muted" style={{ fontSize: 13 }}>✓ &quot;We got your ticket&quot; email sent to the customer {timeAgo(t.ackEmailSentAt)}</span>
                    : <span style={{ fontSize: 13, color: 'var(--amber)' }}>&quot;We got your ticket&quot; email to the customer not sent{t.ackEmailError ? `: ${t.ackEmailError}` : ''}</span>}
                {t.contactEmail && <button className="btn" disabled={busy !== null} onClick={resendAck}>{busy === 'ack' ? 'Sending…' : t.ackEmailSentAt ? 'Resend' : 'Send now'}</button>}
              </div>
            </Section>

            {t.otherTickets.length > 0 && (
              <Section title="Other tickets from this customer">
                {t.otherTickets.map((o) => (
                  <div key={o.id} className="row between" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => onOpen(o.id)}>
                    <span style={{ fontSize: 13 }}><span className="mono muted">{o.ref}</span> · {o.subject}</span>
                    <StatusBadge status={o.status} label={STATUS_LABEL[o.status]} />
                  </div>
                ))}
              </Section>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

/** One message of the conversation: the customer's on the left, ours on the right in teal. */
function Bubble({ who, when, side, children }: { who: string; when: string; side: 'customer' | 'team'; children: React.ReactNode }) {
  const ours = side === 'team';
  return (
    <div style={{ display: 'flex', justifyContent: ours ? 'flex-end' : 'flex-start', marginBottom: 10 }}>
      <div style={{ maxWidth: '88%', background: ours ? 'var(--teal-bg)' : 'var(--bg, #f6f8f8)', borderRadius: 10, padding: '10px 14px' }}>
        <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}><strong>{who}</strong> · {dateTimeStr(when)}</div>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, fontSize: 13.5, overflowWrap: 'anywhere' }}>{children}</div>
      </div>
    </div>
  );
}

/** Under one of our messages: whether the customer's email copy went out, with a way to send it again. */
function MailState({ m, hasEmail, busy, onResend }: { m: Message; hasEmail: boolean; busy: string | null; onResend: () => void }) {
  const sending = busy === `m:${m.id}`;
  const again = <button className="btn" style={{ marginLeft: 8, padding: '2px 8px', fontSize: 11.5 }} disabled={busy !== null} onClick={onResend}>{sending ? 'Sending…' : m.emailSentAt ? 'Send again' : 'Send email'}</button>;
  return (
    <div style={{ fontSize: 11.5, marginTop: 6, whiteSpace: 'normal' }}>
      {m.emailSentAt
        ? <span className="muted">✓ Emailed to {m.emailTo} {timeAgo(m.emailSentAt)}{hasEmail && again}</span>
        : m.emailError
          ? <span style={{ color: 'var(--amber)' }}>Email not sent: {m.emailError}{hasEmail && again}</span>
          : hasEmail
            ? <span className="muted">Not emailed{again}</span>
            : <span className="muted">Not emailed: no email address on this ticket</span>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div className="muted" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );
}
function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="row" style={{ padding: '5px 0', fontSize: 13.5 }}><span className="muted" style={{ width: 110 }}>{k}</span><span style={{ fontWeight: 600 }}>{v}</span></div>;
}
