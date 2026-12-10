'use client';
// One deleted account's saved copy (super admins only). Everything is shown except the PAN, which is always masked
// (owner, 2026-12-10). Read-only: nothing here restores anything. Opening it is recorded in the Audit Log.
import '../deleted.css';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { swrFetcher, ApiError } from '@/lib/api';
import { dateTimeStr, inr, loanStatusLabel, num, timeAgo } from '@/lib/format';
import { Icon, type IconName } from '@/components/Icon';
import { SuperAdminOnly, useAdminRole } from '@/components/SuperAdminOnly';
import { JourneyStepper } from '@/components/deletedAccounts/Journey';
import {
  SECTION_LABEL, SECTION_ORDER, applicationRows, applicationTone, customerTone, fieldLabel, initialsOf, phoneText,
  profileGroups, reasonText, sizeText, valueText,
} from '@/lib/deletedAccounts';

interface Detail {
  id: string; deletedAt: string; source: string; deletedBy: string | null; reasonCode: string | null; reasonDetails: string | null;
  displayName: string | null; phone: string | null; accountCreatedAt: string | null; formerUserId: string | null;
  statusKey: string | null; statusLabel: string | null; statusDetail: string | null;
  leftOffKey: string | null; leftOffLabel: string | null; leftOffAt: string | null; leftOffReason: string | null;
  lastAppRef: string | null; lastAppAmount: number | null; lastAppStatus: string | null;
  hadApplication: boolean; hadLoan: boolean; hadActiveLoan: boolean; counts: Record<string, number> | null; sizeBytes: number;
  readError: string | null;
  snapshot: (Record<string, unknown> & { profile?: Record<string, unknown> | null; prefill?: unknown; limits?: Record<string, number> }) | null;
}

const SOURCE_TEXT: Record<string, { label: string; icon: IconName }> = {
  app: { label: 'Deleted in the app', icon: 'app' },
  website: { label: 'Deleted on the website', icon: 'globe' },
  admin: { label: 'Erased by an admin', icon: 'admin' },
};
const PAN_KEYS = new Set(['pan']);

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="da-copy" aria-label="Copy" title="Copy"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); }); }}>
      <Icon name={done ? 'check' : 'copy'} size={14} />
    </button>
  );
}

function Records({ label, rows, note }: { label: string; rows: unknown[]; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="da-rec">
      <button type="button" className="da-rec-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="grow">{label}</span>
        <span className="n">{num(rows.length)}{note ? ` · ${note}` : ''}</span>
        <Icon name="chevronDown" size={16} className={open ? 'rot' : ''} />
      </button>
      {open && <pre className="da-json">{JSON.stringify(rows, null, 2)}</pre>}
    </div>
  );
}

function ProfileValue({ k, v }: { k: string; v: unknown }) {
  if (PAN_KEYS.has(k)) return <span className="da-masked"><Icon name="lock" size={12} />{String(v)}</span>;
  return <>{valueText(v, k)}</>;
}

export default function DeletedAccountPage() {
  const { id } = useParams<{ id: string }>();
  const role = useAdminRole();
  const { data, error, isLoading } = useSWR(role === 'super_admin' ? `/api/admin/deleted-accounts/${id}` : null, swrFetcher);

  if ((role !== undefined && role !== 'super_admin') || (error instanceof ApiError && error.status === 403)) return <SuperAdminOnly title="Deleted account" what="deleted accounts" />;

  const d = data?.data as Detail | undefined;
  const snap = d?.snapshot ?? null;
  const limits = snap?.limits ?? {};
  const apps = applicationRows(snap);
  const groups = profileGroups(snap?.profile ?? null);
  const records = SECTION_ORDER
    .map((k) => ({ key: k, rows: Array.isArray(snap?.[k]) ? (snap![k] as unknown[]) : [] }))
    .filter((s) => s.rows.length > 0);
  const src = d ? (SOURCE_TEXT[d.source] ?? { label: d.source, icon: 'archive' as IconName }) : null;

  return (
    <div className="page da-page">
      <Link href="/deleted-accounts" className="da-back"><Icon name="arrowLeft" size={15} /> Deleted accounts</Link>

      {error ? (
        <div className="da-panel"><div className="da-empty">
          <div className="da-empty-ic"><Icon name="warning" size={24} /></div>
          <b>{error instanceof ApiError && error.status === 404 ? 'This deleted account was not found' : 'Could not load it'}</b>
          {error instanceof ApiError && error.status === 404 ? 'The link may be wrong.' : (error as Error).message}
        </div></div>
      ) : !role || isLoading || !d ? (
        <div className="da-hero"><span className="da-avatar lg" /><div style={{ flex: 1 }}><div className="da-skel" style={{ width: 240, height: 22 }} /><div className="da-skel" style={{ width: 160, marginTop: 10 }} /></div></div>
      ) : (
        <>
          <section className="da-hero">
            <span className="da-avatar lg">{initialsOf(d.displayName)}</span>
            <div className="da-hero-main">
              <h1>{d.displayName || 'No name'}</h1>
              <div className="da-hero-line">
                <span className="da-mono">{phoneText(d.phone)}</span>
                {d.phone ? <CopyButton text={d.phone} /> : null}
              </div>
              <div className="da-hero-chips">
                {d.statusLabel ? <span className={`da-chip ${customerTone(d.statusKey)}`}>{d.statusLabel}</span> : null}
                {src ? <span className="da-chip plain grey"><Icon name={src.icon} size={13} />{src.label}</span> : null}
                <span className="da-chip plain grey" title={dateTimeStr(d.deletedAt)}><Icon name="calendar" size={13} />{timeAgo(d.deletedAt)}</span>
              </div>
            </div>
            <div className="da-hero-side">
              <span className="da-sealed"><Icon name="shield" size={16} />Encrypted copy <span>· {sizeText(d.sizeBytes)}</span></span>
              <span className="da-cell-sub">Kept permanently · read-only</span>
            </div>
          </section>

          {d.hadActiveLoan ? <div className="da-alert"><Icon name="alert" size={18} />This person had a loan that was not closed when the account was deleted.</div> : null}
          {d.readError ? <div className="da-alert"><Icon name="warning" size={18} />{d.readError}</div> : null}

          <div className="da-grid">
            <div>
              <section className="da-card">
                <div className="da-card-h"><div><h2>Journey at deletion</h2><p>How far they got before they deleted the account.</p></div></div>
                <JourneyStepper leftOffKey={d.leftOffKey} />
                <dl className="da-facts">
                  <div className="da-fact"><dt>Status</dt><dd>
                    {d.statusLabel ? <span className={`da-chip ${customerTone(d.statusKey)}`}>{d.statusLabel}</span> : '—'}
                    {d.statusDetail ? <div className="da-cell-sub">{d.statusDetail}</div> : null}
                  </dd></div>
                  <div className="da-fact"><dt>Where they left off</dt><dd>
                    {d.leftOffLabel || '—'}
                    {d.leftOffAt ? <div className="da-cell-sub">since {dateTimeStr(d.leftOffAt)}</div> : null}
                  </dd></div>
                  {d.leftOffReason ? <div className="da-fact"><dt>Why no offers</dt><dd style={{ color: 'var(--red)' }}>{d.leftOffReason}</dd></div> : null}
                  <div className={`da-fact ${d.leftOffReason ? '' : 'wide'}`}><dt>Latest application</dt><dd>
                    {d.lastAppRef ? <>{d.lastAppAmount != null ? <b>{inr(d.lastAppAmount)}</b> : '—'} <span className="da-cell-sub" style={{ display: 'inline' }}>· <span className="da-mono">{d.lastAppRef}</span> · {loanStatusLabel(d.lastAppStatus)}</span></> : 'No application'}
                  </dd></div>
                </dl>
              </section>

              <section className="da-card">
                <div className="da-card-h"><h2>Applications <span className="n">{apps.length}</span></h2></div>
                {apps.length === 0 ? <div className="da-cell-sub">No application was started.</div> : (
                  <div className="da-apps">
                    {apps.map((a) => (
                      <article key={a.id} className="da-app">
                        <div className="da-app-top">
                          <div>
                            <div className="da-app-amt">{a.amount != null ? inr(a.amount) : '—'}</div>
                            <div className="da-cell-sub da-mono">{a.ref}</div>
                          </div>
                          <span className={`da-chip ${applicationTone(a.status)}`}>{loanStatusLabel(a.status)}</span>
                        </div>
                        <div className="da-app-meta">
                          <span><b>{a.offers}</b> {a.offers === 1 ? 'offer' : 'offers'}</span>
                          <span>Started <b>{a.createdAt ? dateTimeStr(a.createdAt) : '—'}</b></span>
                          <span>Last change <b>{a.updatedAt ? dateTimeStr(a.updatedAt) : '—'}</b></span>
                        </div>
                        {a.reason ? <div className="da-app-reason"><Icon name="alert" size={15} />{a.reason}</div> : null}
                        {a.lenders.length ? (
                          <div className="da-lenders">
                            {a.lenders.map((l, i) => (
                              <div key={i} className="da-lender">
                                <span><b>{l.name}</b>{l.note ? <div className="da-cell-sub">{l.note}</div> : null}</span>
                                <span className={`da-chip ${applicationTone(l.status)}`}>{loanStatusLabel(l.status)}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className="da-card">
                <div className="da-card-h"><div><h2>Profile</h2><p>Everything they gave us. The PAN is always masked.</p></div></div>
                {groups.length === 0 ? <div className="da-cell-sub">There was no app account, only CRM records.</div> : (
                  <div className="da-pgroups">
                    {groups.map((g) => (
                      <div key={g.title} className="da-pgroup">
                        <h3>{g.title}</h3>
                        <dl className="da-kv">
                          {g.rows.map(([k, v]) => (
                            <div key={k} style={{ display: 'contents' }}><dt>{fieldLabel(k)}</dt><dd><ProfileValue k={k} v={v} /></dd></div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <aside>
              <section className="da-card">
                <div className="da-card-h"><h2>About the deletion</h2></div>
                <dl className="da-kv">
                  <dt>When</dt><dd>{dateTimeStr(d.deletedAt)}</dd>
                  <dt>How</dt><dd>{src?.label}{d.deletedBy ? <div className="da-cell-sub">{d.deletedBy}</div> : null}</dd>
                  <dt>Their reason</dt><dd>{reasonText(d.reasonCode, d.reasonDetails)}</dd>
                  <dt>Account created</dt><dd>{d.accountCreatedAt ? dateTimeStr(d.accountCreatedAt) : '—'}</dd>
                  <dt>Old account id</dt><dd className="da-mono" style={{ fontSize: 11.5 }}>{d.formerUserId || '—'}</dd>
                </dl>
              </section>

              <section className="da-card">
                <div className="da-card-h"><div><h2>Everything saved</h2><p>Open a part to see its records.</p></div></div>
                {records.length === 0 && !snap?.prefill ? <div className="da-cell-sub">No other records were saved.</div> : (
                  <div className="da-recs">
                    {records.map((s) => (
                      <Records key={s.key} label={SECTION_LABEL[s.key] ?? s.key} rows={s.rows}
                        note={limits[s.key] && s.rows.length >= limits[s.key] ? `newest ${num(limits[s.key])} kept` : undefined} />
                    ))}
                    {snap?.prefill ? <Records label="Details from the mobile number (Digitap)" rows={[snap.prefill]} /> : null}
                  </div>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
