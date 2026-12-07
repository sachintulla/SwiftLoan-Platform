'use client';
// One WhatsApp campaign: test it, start it now or at a set time, pause / resume / cancel, change the speed, and follow every person.
// The page refreshes by itself while the campaign is sending.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import '../campaigns.css';
import { ApiError, apiFetch, getAdmin, swrFetcher } from '@/lib/api';
import { Callout, Card, ConfirmDialog, Empty, FilterChips, PagerBar, SearchBox, TableSkeleton } from '@/components/ui';
import { dateTimeStr, num } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import {
  PACE_LIMITS, RECIPIENT_FILTERS, RECIPIENT_LABEL, RECIPIENT_TONE, STATUS_LABEL, STATUS_TONE, deliveryLabel, durationText, fillTemplate, localInputToIso,
  paceProblem, paceText, secondsToSend, statusLine, type Campaign, type RecipientStatus,
} from '@/lib/campaigns';
import { PhonePreview, ProgressBar } from '../parts';

interface Detail extends Campaign {
  delivery: Record<string, number>;
  firstRecipient: { name: string | null; phone: string; variables: string[] } | null;
  sendingReady: boolean;
}
interface Recipient {
  id: string; rowNumber: number; phone: string; name: string | null; variables: string[]; status: RecipientStatus; error: string | null; attemptedAt: string | null;
  delivery: { status: string; failureCode: string | null; failureReason: string | null } | null;
}
interface Created { leftOut: number; doNotContact: number; issues: { rowNumber: number; phone: string; detail: string }[] }
type Confirm = 'start' | 'cancel' | 'delete' | 'retry' | null;

const showPhone = (p: string) => (p.length === 12 && p.startsWith('91') ? `+91 ${p.slice(2)}` : p);

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => { const r = getAdmin()?.role; setCanWrite(r === 'admin' || r === 'super_admin'); }, []);

  const { data, error, isLoading, mutate } = useSWR(`/api/admin/wa-campaigns/${id}`, swrFetcher, {
    refreshInterval: (d) => { const s = (d?.data as Detail | undefined)?.status; return s === 'running' ? 2000 : s === 'scheduled' ? 10000 : 0; },
  });
  const c = data?.data as Detail | undefined;
  const live = c?.status === 'running';

  /* the rows left out when it was made (shown once, right after saving) */
  const [made, setMade] = useState<Created | null>(null);
  useEffect(() => {
    try { const raw = sessionStorage.getItem(`wc-created-${id}`); if (raw) setMade(JSON.parse(raw) as Created); } catch { /* private window */ }
  }, [id]);
  const dismissMade = () => { setMade(null); try { sessionStorage.removeItem(`wc-created-${id}`); } catch { /* ignore */ } };

  /* people */
  const [filter, setFilter] = useState<'' | RecipientStatus>('');
  const [search, setSearch] = useState('');
  const dSearch = useDebounced(search, 300);
  const [page, setPage] = useState(1);
  const people = useSWR(`/api/admin/wa-campaigns/${id}/recipients?page=${page}&pageSize=50${filter ? `&status=${filter}` : ''}${dSearch.trim() ? `&search=${encodeURIComponent(dSearch.trim())}` : ''}`, swrFetcher, { refreshInterval: live ? 3000 : 0 });
  const rows = (people.data?.data as Recipient[] | undefined) ?? [];
  const totalRows = people.data?.pagination?.total ?? 0;

  /* actions */
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  async function act(path: string, body?: unknown, okText?: string, method = 'POST'): Promise<boolean> {
    setBusy(true); setNote(null);
    try {
      const res = await apiFetch(`/api/admin/wa-campaigns/${id}${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      setNote({ ok: true, text: okText ?? res.message ?? 'Done.' });
      await Promise.all([mutate(), people.mutate()]);
      return true;
    } catch (e) {
      setNote({ ok: false, text: (e as ApiError)?.message || 'That did not work.' });
      return false;
    } finally { setBusy(false); }
  }

  /* test */
  const [testPhone, setTestPhone] = useState('');
  /* schedule */
  const [when, setWhen] = useState('');
  /* speed */
  const [editPace, setEditPace] = useState(false);
  const [iv, setIv] = useState(10);
  const [cc, setCc] = useState(1);
  useEffect(() => { if (c && !editPace) { setIv(c.intervalSeconds); setCc(c.concurrency); } }, [c, editPace]);

  if (isLoading) return <div className="page wc-page"><Link href="/campaigns" className="wc-back">← Campaigns</Link><Card><TableSkeleton rows={6} cols={4} /></Card></div>;
  if (error || !c) {
    return (
      <div className="page wc-page">
        <Link href="/campaigns" className="wc-back">← Campaigns</Link>
        <Card><Empty label={(error as ApiError | undefined)?.status === 404 ? 'This campaign does not exist any more.' : 'Could not load this campaign.'} /></Card>
      </div>
    );
  }

  const waiting = c.counts.pending + c.counts.sending;
  const notStarted = c.status === 'draft' || c.status === 'scheduled';
  const open = c.status !== 'completed' && c.status !== 'cancelled';
  const first = c.firstRecipient;
  const previewText = c.templateBody ? fillTemplate(c.templateBody, first?.variables ?? [])
    : `Template: ${c.templateName}${first?.variables?.length ? `\n\n${first.variables.map((v, i) => `{{${i + 1}}} = ${v}`).join('\n')}` : ''}`;
  const delivered = (c.delivery.delivered ?? 0) + (c.delivery.read ?? 0);
  const pace = paceProblem(iv, cc);
  const whenIso = localInputToIso(when);

  return (
    <div className="page wc-page">
      <Link href="/campaigns" className="wc-back">← Campaigns</Link>
      <div className="wc-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title">{c.name}</h1>
          <div className="wc-status">
            <span className={`badge tone-${STATUS_TONE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
            <span className="page-sub" style={{ margin: 0 }}>{statusLine(c, dateTimeStr)}</span>
          </div>
          {c.description && <p className="page-sub">{c.description}</p>}
        </div>
        {canWrite && (
          <div className="wc-actions">
            {c.status === 'running' && <button className="btn" disabled={busy} onClick={() => { void act('/pause', undefined, 'Paused. Nothing more goes out until you resume.'); }}>Pause</button>}
            {c.status === 'scheduled' && <button className="btn" disabled={busy} onClick={() => { void act('/pause', undefined, 'Paused. It will not start at the set time.'); }}>Pause</button>}
            {c.status === 'paused' && <button className="btn btn-primary" disabled={busy || c.counts.pending === 0} onClick={() => { void act('/resume', undefined, 'Resumed.'); }}>Resume</button>}
            {(c.status === 'paused' || c.status === 'completed') && c.counts.failed > 0 && <button className="btn" disabled={busy} onClick={() => setConfirm('retry')}>Send the failed again</button>}
            {open && <button className="btn wc-danger" disabled={busy} onClick={() => setConfirm('cancel')}>Cancel campaign</button>}
            {(c.status === 'draft' || !open) && <button className="btn wc-danger" disabled={busy} onClick={() => setConfirm('delete')}>Delete</button>}
          </div>
        )}
      </div>

      {note && <div className={`wc-done ${note.ok ? 'ok' : 'err'}`} role={note.ok ? 'status' : 'alert'}><span aria-hidden>{note.ok ? '✓' : '⚠'}</span><span>{note.text}</span></div>}

      <div className="wc-stack">
        {!c.sendingReady && open && (
          <Callout tone="amber" icon="⚠">WhatsApp sending is not set up on this server, so this campaign cannot start. Fill in the Vox project, sender and token in Configs → WhatsApp (Vox) → Connection.</Callout>
        )}
        {c.status === 'paused' && c.pausedReason && <Callout tone="red" icon="⏸">{c.pausedReason}</Callout>}

        {made && (made.leftOut > 0 || made.doNotContact > 0) && (
          <Card title="Saved as a draft" right={<button className="btn" onClick={dismissMade}>Hide</button>}>
            <p className="wc-help" style={{ marginTop: 0 }}>
              {num(c.totalCount)} people are on the list.
              {made.leftOut > 0 && <> {num(made.leftOut)} row{made.leftOut === 1 ? ' was' : 's were'} left out of the file.</>}
              {made.doNotContact > 0 && <> {num(made.doNotContact)} asked not to be contacted and will not be messaged.</>}
            </p>
            {made.issues.length > 0 && (
              <div className="table-wrap wc-issues"><table className="data">
                <thead><tr><th>Row</th><th>Number in the file</th><th>Why it was left out</th></tr></thead>
                <tbody>{made.issues.map((i) => <tr key={`${i.rowNumber}-${i.detail}`}><td className="mono">{i.rowNumber}</td><td className="mono">{i.phone || '—'}</td><td>{i.detail}</td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
        )}

        <Card>
          <div className="wc-progress-top">
            <span className="wc-progress-pct">{c.progress}%</span>
            <span className="wc-sub" style={{ marginTop: 0 }}>{num(c.counts.sent + c.counts.failed + c.counts.skipped)} of {num(c.totalCount)} dealt with</span>
          </div>
          <ProgressBar counts={c.counts} big />
          <div className="wc-tiles">
            <div className="wc-tile"><div className="wc-tile-num">{num(c.totalCount)}</div><div className="wc-tile-label">On the list</div></div>
            <div className="wc-tile"><div className="wc-tile-num">{num(waiting)}</div><div className="wc-tile-label">Waiting</div></div>
            <div className="wc-tile green"><div className="wc-tile-num">{num(c.counts.sent)}</div><div className="wc-tile-label">Sent</div></div>
            <div className="wc-tile green"><div className="wc-tile-num">{num(delivered)}</div><div className="wc-tile-label">Delivered{c.delivery.read ? ` (${num(c.delivery.read)} read)` : ''}</div></div>
            <div className="wc-tile red"><div className="wc-tile-num">{num(c.counts.failed + (c.delivery.failed ?? 0))}</div><div className="wc-tile-label">Failed</div></div>
            <div className="wc-tile amber"><div className="wc-tile-num">{num(c.counts.skipped)}</div><div className="wc-tile-label">Left out</div></div>
          </div>
          <p className="wc-help">“Sent” means WhatsApp accepted the message. “Delivered” is counted when WhatsApp reports it reached the phone; those reports arrive only on a server that WhatsApp can reach (not a computer on localhost).</p>
        </Card>

        <div className="wc-cols">
          <div className="wc-stack" style={{ marginTop: 0 }}>
            {canWrite && notStarted && (
              <Card title="1. Send a test first" sub="One real WhatsApp message, with the first person’s values, to a number you choose.">
                <div className="wc-inline">
                  <input className="input mono" style={{ width: 200 }} inputMode="numeric" maxLength={10} placeholder="Your 10-digit number" value={testPhone} onChange={(e) => setTestPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} />
                  <button className="btn" disabled={busy || testPhone.length !== 10 || !c.sendingReady} onClick={() => { void act('/test', { phone: testPhone }, `Test sent to +91 ${testPhone}. Check WhatsApp on that phone.`); }}>Send test</button>
                </div>
              </Card>
            )}

            {canWrite && notStarted && (
              <Card title="2. Start the campaign" sub={`${num(c.counts.pending)} people · ${paceText(c.intervalSeconds, c.concurrency)} · about ${durationText(secondsToSend(c.counts.pending, c.intervalSeconds, c.concurrency))}`}>
                <div className="wc-inline">
                  <button className="btn btn-primary" disabled={busy || !c.sendingReady || c.counts.pending === 0} onClick={() => setConfirm('start')}>Start now</button>
                  <span className="muted">or at</span>
                  <input className="input" style={{ width: 220 }} type="datetime-local" aria-label="Date and time to start" value={when} onChange={(e) => setWhen(e.target.value)} />
                  <button className="btn" disabled={busy || !whenIso || !c.sendingReady || c.counts.pending === 0} onClick={() => { void act('/start', { scheduledAt: whenIso }, `Scheduled for ${dateTimeStr(whenIso)}.`).then((ok) => { if (ok) setWhen(''); }); }}>
                    {c.status === 'scheduled' ? 'Change the time' : 'Schedule'}
                  </button>
                </div>
                {c.status === 'scheduled' && c.scheduledAt && <p className="wc-help">Set to start on <b>{dateTimeStr(c.scheduledAt)}</b>. Keep the server running: the campaign is started by the server, not by this page.</p>}
              </Card>
            )}

            <Card title="Settings" right={canWrite && open && !editPace ? <button className="btn" onClick={() => setEditPace(true)}>Change speed</button> : undefined}>
              {editPace ? (
                <>
                  <div className="wc-speed">
                    <span>Send</span>
                    <input className="input" type="number" aria-label="Messages at a time" min={PACE_LIMITS.concurrencyMin} max={PACE_LIMITS.concurrencyMax} value={cc} onChange={(e) => setCc(Math.floor(Number(e.target.value)))} />
                    <span>at a time, every</span>
                    <input className="input" type="number" aria-label="Seconds between" min={PACE_LIMITS.intervalMin} max={PACE_LIMITS.intervalMax} value={iv} onChange={(e) => setIv(Math.floor(Number(e.target.value)))} />
                    <span>seconds</span>
                  </div>
                  {pace ? <p className="wc-err">{pace}</p> : <div className="wc-sum"><b>{paceText(iv, cc)}</b>. The {num(waiting)} still waiting will take about {durationText(secondsToSend(waiting, iv, cc))}.</div>}
                  <div className="wc-inline" style={{ marginTop: 12 }}>
                    <button className="btn btn-primary" disabled={busy || !!pace} onClick={() => { void act('', { intervalSeconds: iv, concurrency: cc }, 'Speed changed. It applies from the next message.', 'PATCH').then((ok) => { if (ok) setEditPace(false); }); }}>Save speed</button>
                    <button className="btn" disabled={busy} onClick={() => setEditPace(false)}>Cancel</button>
                  </div>
                </>
              ) : (
                <dl className="wc-facts">
                  <dt>Speed</dt><dd>{paceText(c.intervalSeconds, c.concurrency)}</dd>
                  <dt>Calling hours</dt>
                  <dd>
                    {c.respectCallingHours ? 'Sends only during calling hours' : 'Sends at any hour'}
                    {canWrite && open && <> · <button type="button" style={{ border: 0, background: 'none', padding: 0, color: 'var(--teal)', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }} disabled={busy}
                      onClick={() => { void act('', { respectCallingHours: !c.respectCallingHours }, c.respectCallingHours ? 'It will now send at any hour.' : 'It will now send only during calling hours.', 'PATCH'); }}>change</button></>}
                  </dd>
                  <dt>Template</dt><dd><span className="mono">{c.templateName}</span> · {c.language}{c.category ? ` · ${c.category.toLowerCase()}` : ''}</dd>
                  <dt>File</dt><dd>{c.fileName || '—'}</dd>
                  <dt>Made</dt><dd>{dateTimeStr(c.createdAt)}{c.createdBy ? ` by ${c.createdBy}` : ''}</dd>
                  {c.startedAt && <><dt>Started</dt><dd>{dateTimeStr(c.startedAt)}</dd></>}
                  {c.completedAt && <><dt>{c.status === 'cancelled' ? 'Cancelled' : 'Finished'}</dt><dd>{dateTimeStr(c.completedAt)}</dd></>}
                </dl>
              )}
            </Card>
          </div>

          <Card title="Message" sub="As the first person on the list gets it.">
            <PhonePreview to={first ? `${first.name ? `${first.name} · ` : ''}${showPhone(first.phone)}` : null} text={previewText}
              note={!c.templateBody ? 'The template text was not recorded, so only the values are shown.' : undefined} />
          </Card>
        </div>

        <Card title="People">
          <div className="wc-toolbar" style={{ marginTop: 0 }}>
            <FilterChips options={RECIPIENT_FILTERS} value={filter} onChange={(v) => { setFilter(v); setPage(1); }} />
            <div style={{ width: 260 }}><SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search by number or name" /></div>
          </div>
          {people.isLoading ? <TableSkeleton rows={6} cols={5} /> : rows.length === 0 ? <Empty label="Nobody here." /> : (
            <>
              <div className="table-wrap"><table className="data">
                <thead><tr><th>Row</th><th>Person</th><th>Values</th><th>Status</th><th>Delivery</th><th>When</th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const d = deliveryLabel(r.delivery?.status);
                    const why = r.error || (r.delivery?.status === 'failed' ? [r.delivery.failureCode, r.delivery.failureReason].filter(Boolean).join(' · ') : '');
                    return (
                      <tr key={r.id}>
                        <td className="mono muted">{r.rowNumber}</td>
                        <td><div className="mono">{showPhone(r.phone)}</div>{r.name && <div className="wc-sub">{r.name}</div>}</td>
                        <td className="wc-sub" style={{ marginTop: 0, maxWidth: 280, overflowWrap: 'anywhere' }}>{r.variables.length ? r.variables.join(' · ') : '—'}</td>
                        <td>
                          <span className={`badge tone-${RECIPIENT_TONE[r.status]}`}>{RECIPIENT_LABEL[r.status]}</span>
                          {why && <div className="wc-reason">{why}</div>}
                        </td>
                        <td>{d ? <span className={`badge tone-${d.tone}`}>{d.label}</span> : <span className="muted">{r.status === 'sent' ? 'No report yet' : '—'}</span>}</td>
                        <td className="wc-sub" style={{ marginTop: 0, whiteSpace: 'nowrap' }}>{r.attemptedAt ? dateTimeStr(r.attemptedAt) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
              {totalRows > 50 && <div style={{ marginTop: 14 }}><PagerBar page={page} pageSize={50} total={totalRows} onPage={setPage} /></div>}
            </>
          )}
        </Card>
      </div>

      {confirm === 'start' && (
        <ConfirmDialog title="Start sending now?" confirmLabel="Start now" busy={busy}
          message={<>{num(c.counts.pending)} people will get the WhatsApp template <b>{c.templateName}</b>: {paceText(c.intervalSeconds, c.concurrency)}, about {durationText(secondsToSend(c.counts.pending, c.intervalSeconds, c.concurrency))}. You can pause at any time; messages already sent cannot be taken back.</>}
          onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void act('/start', {}, 'Started. The first message is going out now.'); }} />
      )}
      {confirm === 'cancel' && (
        <ConfirmDialog title="Cancel this campaign?" tone="red" confirmLabel="Cancel campaign" cancelLabel="Keep it" busy={busy}
          message={<>The {num(waiting)} people still waiting will not be messaged. This cannot be undone; to send to them later, make a new campaign.</>}
          onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void act('/cancel', undefined, 'Cancelled.'); }} />
      )}
      {confirm === 'retry' && (
        <ConfirmDialog title="Send the failed messages again?" confirmLabel="Queue them again" busy={busy}
          message={<>{num(c.counts.failed)} failed message{c.counts.failed === 1 ? '' : 's'} will go back in the queue. The campaign stays paused until you press Resume. Fix the cause first, or they will fail again.</>}
          onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void act('/retry-failed'); }} />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog title="Delete this campaign?" tone="red" confirmLabel="Delete" busy={busy}
          message={<>The campaign and its list are removed from this page. Messages that were sent stay in Alerts.</>}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null); setBusy(true);
            apiFetch(`/api/admin/wa-campaigns/${id}`, { method: 'DELETE' }).then(() => router.push('/campaigns')).catch((e) => { setBusy(false); setNote({ ok: false, text: (e as ApiError)?.message || 'Could not delete it.' }); });
          }} />
      )}
    </div>
  );
}
