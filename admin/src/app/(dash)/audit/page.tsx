'use client';
// Admin → Audit Log (super admins only): every IMPORTANT admin action (added, edited, deleted, sent, sign-ins, security
// changes, sensitive views, exports) with who did it, the exact time and the machine's IP address. What is recorded is
// decided on the server (server/src/lib/auditKinds.ts). API: GET /api/admin/ops/audit.
import './audit.css';
import React, { useMemo, useState } from 'react';
import useSWR from 'swr';
import { swrFetcher, ApiError } from '@/lib/api';
import { num, timeAgo } from '@/lib/format';
import { PERIODS, computeRange, type Period } from '@/lib/period';
import DateRangeFilter from '@/components/dateRange/DateRangeFilter';
import { Icon } from '@/components/Icon';
import { SuperAdminOnly, useAdminRole } from '@/components/SuperAdminOnly';
import { useDebounced } from '@/lib/hooks';
import { KIND_ORDER, deviceText, exactTime, kindMeta, resultText } from '@/lib/auditLog';

interface AuditEntry {
  id: string; adminEmail: string | null; action: string; entity: string | null; entityId: string | null;
  method: string | null; path: string | null; status: number | null; ip: string | null; userAgent: string | null;
  metadata: unknown; createdAt: string; kind: string | null; summary: string | null;
}
interface Payload { entries: AuditEntry[]; kinds: Record<string, number>; admins: { email: string; count: number }[] }

const DATE_PRESETS = PERIODS.filter((p) => p.key !== 'custom');
const PAGE_SIZE = 50;

export default function AuditPage() {
  const role = useAdminRole();
  const [kind, setKind] = useState('');
  const [admin, setAdmin] = useState('');
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<Period>('all');
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useDebounced(search, 300);

  const range = useMemo(() => computeRange(period, cFrom, cTo), [period, cFrom, cTo]);
  const qs = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (kind) p.set('kind', kind);
    if (admin) p.set('adminEmail', admin);
    if (q.trim()) p.set('search', q.trim());
    if (range.from) p.set('from', range.from);
    if (range.to) p.set('to', range.to);
    return p.toString();
  }, [page, kind, admin, q, range]);

  const { data, error, isLoading, mutate } = useSWR(role === 'super_admin' ? `/api/admin/ops/audit?${qs}` : null, swrFetcher, { keepPreviousData: true });
  if ((role !== undefined && role !== 'super_admin') || (error instanceof ApiError && error.status === 403)) return <SuperAdminOnly title="Audit Log" what="the audit log" />;

  const payload = data?.data as Payload | undefined;
  const rows = payload?.entries ?? [];
  const kinds = payload?.kinds ?? {};
  const total = Object.values(kinds).reduce((a, b) => a + b, 0);
  const pg = data?.pagination;
  const reset = (fn: () => void) => { fn(); setPage(1); setOpen(null); };

  return (
    <div className="page al-page">
      <div className="al-head">
        <div>
          <div className="al-eyebrow"><Icon name="lock" size={13} /> Super admins only</div>
          <h1>Audit Log</h1>
          <p>Every important change made in this admin: what was added, edited, deleted or sent, plus sign-ins. Each entry shows who did it, the exact time (India) and the IP address of their machine.</p>
        </div>
        <span className="al-pill"><Icon name="shield" size={14} /> Passwords and codes are never recorded</span>
      </div>

      <div className="al-kinds">
        <button type="button" className={`al-kind ${kind === '' ? 'on' : ''}`} onClick={() => reset(() => setKind(''))}>
          <span className="al-kind-top"><Icon name="scroll" size={14} />All</span>
          <span className="al-kind-num">{num(total)}</span>
        </button>
        {KIND_ORDER.map((k) => {
          const m = kindMeta(k);
          return (
            <button key={k} type="button" className={`al-kind ${kind === k ? 'on' : ''}`} onClick={() => reset(() => setKind(kind === k ? '' : k))}>
              <span className="al-kind-top"><Icon name={m.icon} size={14} />{m.label}</span>
              <span className="al-kind-num">{num(kinds[k] ?? 0)}</span>
            </button>
          );
        })}
      </div>

      <div className="al-panel">
        <div className="al-toolbar">
          <label className="al-search">
            <Icon name="search" size={16} />
            <input value={search} onChange={(e) => reset(() => setSearch(e.target.value))} placeholder="Search by admin email, IP address or what was done" aria-label="Search the audit log" />
          </label>
          <select className="al-select" value={admin} onChange={(e) => reset(() => setAdmin(e.target.value))} aria-label="Admin">
            <option value="">All admins</option>
            {(payload?.admins ?? []).map((a) => <option key={a.email} value={a.email}>{a.email} ({num(a.count)})</option>)}
          </select>
          <DateRangeFilter
            value={{ preset: period, from: cFrom, to: cTo }}
            presets={DATE_PRESETS}
            defaultPreset="all"
            ariaLabel="Dates"
            onChange={(v) => reset(() => {
              setPeriod(PERIODS.some((x) => x.key === v.preset) ? (v.preset as Period) : 'all');
              setCFrom(v.from);
              setCTo(v.to);
            })}
          />
          <span className="al-count">{pg ? `${num(pg.total)} ${pg.total === 1 ? 'entry' : 'entries'}` : ''}</span>
        </div>

        {error ? (
          <div className="al-empty"><b>Could not load the audit log</b>{(error as Error).message}
            <div><button className="btn" style={{ marginTop: 12 }} onClick={() => mutate()}>Try again</button></div></div>
        ) : !role || (isLoading && !data) ? (
          <div className="al-empty">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="al-empty"><b>No entries</b>Nothing matches these filters.</div>
        ) : (
          <div>
            <div className="al-row al-row-head" aria-hidden>
              <span>When</span><span>Admin</span><span>What was done</span><span className="al-hide-md">IP address</span><span>Result</span><span />
            </div>
            {rows.map((e) => {
              const m = kindMeta(e.kind);
              const r = resultText(e.status);
              const expanded = open === e.id;
              return (
                <React.Fragment key={e.id}>
                  <button type="button" className="al-row" onClick={() => setOpen(expanded ? null : e.id)} aria-expanded={expanded}>
                    <span>
                      <span style={{ fontWeight: 500 }}>{exactTime(e.createdAt)}</span>
                      <div className="al-sub">{timeAgo(e.createdAt)}</div>
                    </span>
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      {e.adminEmail || <span className="al-sub">Unknown</span>}
                      <div className="al-sub">{deviceText(e.userAgent)}</div>
                    </span>
                    <span className="al-what">
                      <span className={`al-ic ${m.tone}`}><Icon name={m.icon} size={15} /></span>
                      <span style={{ minWidth: 0 }}>
                        <b>{e.summary || `${m.label} ${(e.entity ?? 'item').replace(/-/g, ' ')}`}</b>
                        <div className="al-sub">{m.label}{e.entityId ? <> · <span className="al-mono" style={{ fontSize: 11 }}>{e.entityId.slice(0, 8)}</span></> : null}</div>
                      </span>
                    </span>
                    <span className="al-hide-md">{e.ip ? <span className="al-ip" title={e.ip === '127.0.0.1' ? 'This computer (a local run)' : undefined}>{e.ip}</span> : <span className="al-sub">—</span>}</span>
                    <span className={r.ok ? 'al-ok' : 'al-bad'}>{r.text}</span>
                    <Icon name="chevronRight" size={16} className={`al-chev ${expanded ? 'open' : ''}`} />
                  </button>
                  {expanded && (
                    <div className="al-detail">
                      <dl className="al-kv">
                        <dt>Exact time</dt><dd>{exactTime(e.createdAt)} (India)</dd>
                        <dt>Admin</dt><dd>{e.adminEmail || 'Unknown'}</dd>
                        <dt>IP address</dt><dd className="al-mono">{e.ip || '—'}</dd>
                        <dt>Device</dt><dd>{deviceText(e.userAgent)}<div className="al-sub" style={{ overflowWrap: 'anywhere' }}>{e.userAgent || ''}</div></dd>
                        <dt>Request</dt><dd className="al-mono">{e.method} {e.path} → {e.status ?? '—'}</dd>
                        {e.entityId ? <><dt>Item id</dt><dd className="al-mono">{e.entityId}</dd></> : null}
                      </dl>
                      {e.metadata != null && JSON.stringify(e.metadata) !== '{}' ? (
                        <>
                          <div className="al-sub" style={{ marginBottom: 6, fontWeight: 600 }}>What was sent (passwords and codes removed)</div>
                          <pre className="al-json">{JSON.stringify(e.metadata, null, 2)}</pre>
                        </>
                      ) : null}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}

        {pg && pg.totalPages > 1 ? (
          <div className="al-pager">
            <span>Page {pg.page} of {pg.totalPages}</span>
            <span className="row" style={{ gap: 8 }}>
              <button className="btn" disabled={pg.page <= 1} onClick={() => setPage(pg.page - 1)}>Previous</button>
              <button className="btn" disabled={pg.page >= pg.totalPages} onClick={() => setPage(pg.page + 1)}>Next</button>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
