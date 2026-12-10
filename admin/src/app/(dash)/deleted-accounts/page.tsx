'use client';
// Deleted accounts (super admins only): a sealed copy of every account deleted from the app, the website or by an admin,
// saved just before the delete. Kept permanently for now (owner, 2026-12-10). Everything is shown except the PAN, which is
// always masked. Server: /api/admin/deleted-accounts.
import './deleted.css';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { swrFetcher, ApiError } from '@/lib/api';
import { inr, loanStatusLabel, num, timeAgo, dateTimeStr } from '@/lib/format';
import { PERIODS, computeRange, type Period } from '@/lib/period';
import DateRangeFilter from '@/components/dateRange/DateRangeFilter';
import { Icon, type IconName } from '@/components/Icon';
import { SuperAdminOnly, useAdminRole } from '@/components/SuperAdminOnly';
import { MiniJourney } from '@/components/deletedAccounts/Journey';
import { useDebounced } from '@/lib/hooks';
import { customerTone, initialsOf, phoneText, reasonText } from '@/lib/deletedAccounts';

interface Row {
  id: string; deletedAt: string; source: string; deletedBy: string | null; reasonCode: string | null; reasonDetails: string | null;
  displayName: string | null; phone: string | null;
  statusKey: string | null; statusLabel: string | null; statusDetail: string | null;
  leftOffKey: string | null; leftOffLabel: string | null; leftOffAt: string | null; leftOffReason: string | null;
  lastAppRef: string | null; lastAppAmount: number | null; lastAppStatus: string | null; hadActiveLoan: boolean;
}
interface Payload { rows: Row[]; totals: Record<string, number> }

const DATE_PRESETS = PERIODS.filter((p) => p.key !== 'custom');
const SOURCES: { key: string; label: string; icon: IconName }[] = [
  { key: '', label: 'All', icon: 'archive' },
  { key: 'app', label: 'App', icon: 'app' },
  { key: 'website', label: 'Website', icon: 'globe' },
  { key: 'admin', label: 'Admin', icon: 'admin' },
];
const SOURCE_TEXT: Record<string, { label: string; icon: IconName }> = {
  app: { label: 'In the app', icon: 'app' },
  website: { label: 'On the website', icon: 'globe' },
  admin: { label: 'By an admin', icon: 'admin' },
};
const PAGE_SIZE = 25;

export default function DeletedAccountsPage() {
  const role = useAdminRole();
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [period, setPeriod] = useState<Period>('all');
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search, 300);

  const range = useMemo(() => computeRange(period, cFrom, cTo), [period, cFrom, cTo]);
  const qs = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (q.trim()) p.set('search', q.trim());
    if (source) p.set('source', source);
    if (range.from) p.set('from', range.from);
    if (range.to) p.set('to', range.to);
    return p.toString();
  }, [page, q, source, range]);

  const { data, error, isLoading, mutate } = useSWR(role === 'super_admin' ? `/api/admin/deleted-accounts?${qs}` : null, swrFetcher, { keepPreviousData: true });
  if ((role !== undefined && role !== 'super_admin') || (error instanceof ApiError && error.status === 403)) return <SuperAdminOnly title="Deleted accounts" what="deleted accounts" />;

  const payload = data?.data as Payload | undefined;
  const rows = payload?.rows ?? [];
  const t = payload?.totals ?? {};
  const pg = data?.pagination;
  const filtered = !!(q.trim() || source || range.from || range.to);
  const reset = (fn: () => void) => { fn(); setPage(1); };

  const tiles: { key: string; label: string; value: number; foot: string; icon: IconName }[] = [
    { key: '', label: 'All deleted', value: t.all ?? 0, foot: `${num(t.last30 ?? 0)} in the last 30 days`, icon: 'archive' },
    { key: 'app', label: 'In the app', value: t.app ?? 0, foot: 'Deleted by the customer', icon: 'app' },
    { key: 'website', label: 'On the website', value: t.website ?? 0, foot: 'Deleted by the customer', icon: 'globe' },
    { key: 'admin', label: 'By an admin', value: t.admin ?? 0, foot: 'Erased from Customers', icon: 'admin' },
  ];

  return (
    <div className="page da-page">
      <div className="da-head">
        <div>
          <div className="da-eyebrow"><Icon name="lock" size={13} /> Super admins only</div>
          <h1>Deleted accounts</h1>
          <p>A sealed copy of every account deleted from the app, the website or by an admin, saved just before the delete. The PAN is always masked.</p>
        </div>
        <div className="da-pills">
          <span className="da-pill"><Icon name="shield" size={14} /> Encrypted copy</span>
          <span className="da-pill"><Icon name="database" size={14} /> Kept permanently</span>
          <span className="da-pill"><Icon name="scroll" size={14} /> Views are audited</span>
        </div>
      </div>

      <div className="da-stats">
        {tiles.map((x) => (
          <button key={x.key || 'all'} type="button" className={`da-stat ${source === x.key ? 'on' : ''}`} onClick={() => reset(() => setSource(x.key))} aria-pressed={source === x.key}>
            <div className="da-stat-top">{x.label}<span className="da-stat-ic"><Icon name={x.icon} size={15} /></span></div>
            <div className="da-stat-num">{num(x.value)}</div>
            <div className="da-stat-foot">{x.foot}</div>
          </button>
        ))}
        <div className="da-stat">
          <div className="da-stat-top">Had an unpaid loan<span className="da-stat-ic red"><Icon name="alert" size={15} /></span></div>
          <div className="da-stat-num">{num(t.unpaidLoan ?? 0)}</div>
          <div className="da-stat-foot">Loan not closed at deletion</div>
        </div>
      </div>

      <div className="da-panel">
        <div className="da-toolbar">
          <label className="da-search">
            <Icon name="search" size={16} />
            <input value={search} onChange={(e) => reset(() => setSearch(e.target.value))} placeholder="Search by name, mobile number or last 4 digits" aria-label="Search deleted accounts" />
            {search ? <button type="button" className="da-copy" onClick={() => reset(() => setSearch(''))} aria-label="Clear search">×</button> : null}
          </label>
          <div className="da-seg" role="group" aria-label="Deleted from">
            {SOURCES.map((s) => (
              <button key={s.key || 'all'} type="button" className={source === s.key ? 'on' : ''} onClick={() => reset(() => setSource(s.key))}>
                <Icon name={s.icon} size={14} />{s.label}
              </button>
            ))}
          </div>
          <DateRangeFilter
            value={{ preset: period, from: cFrom, to: cTo }}
            presets={DATE_PRESETS}
            defaultPreset="all"
            ariaLabel="Deleted dates"
            onChange={(v) => reset(() => {
              setPeriod(PERIODS.some((x) => x.key === v.preset) ? (v.preset as Period) : 'all');
              setCFrom(v.from);
              setCTo(v.to);
            })}
          />
          <span className="da-count">{pg ? `${num(pg.total)} ${pg.total === 1 ? 'account' : 'accounts'}` : ''}</span>
        </div>

        {error ? (
          <div className="da-empty">
            <div className="da-empty-ic"><Icon name="warning" size={24} /></div>
            <b>Could not load deleted accounts</b>
            {(error as Error).message}
            <div><button className="btn" style={{ marginTop: 14 }} onClick={() => mutate()}>Try again</button></div>
          </div>
        ) : !role || (isLoading && !data) ? (
          <div className="da-list">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="da-row" style={{ cursor: 'default' }}>
                <div className="da-person"><span className="da-avatar" /><div style={{ flex: 1 }}><div className="da-skel" style={{ width: '70%' }} /><div className="da-skel" style={{ width: '45%', marginTop: 8 }} /></div></div>
                <div className="da-skel" /><div className="da-skel da-hide-sm" /><div className="da-skel da-hide-md" /><div className="da-skel da-hide-md" /><span />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="da-empty">
            <div className="da-empty-ic"><Icon name={filtered ? 'search' : 'archive'} size={24} /></div>
            <b>{filtered ? 'No deleted accounts match' : 'No deleted accounts yet'}</b>
            {filtered ? 'Try another name or number, or clear the filters.' : 'When someone deletes their account, a sealed copy appears here.'}
          </div>
        ) : (
          <div className="da-list" role="list">
            <div className="da-row da-row-head" aria-hidden>
              <span>Person</span><span>Status when deleted</span><span className="da-hide-sm">Where they left off</span>
              <span className="da-hide-md">Latest application</span><span className="da-hide-md">Deleted</span><span />
            </div>
            {rows.map((r) => {
              const src = SOURCE_TEXT[r.source] ?? { label: r.source, icon: 'archive' as IconName };
              const why = reasonText(r.reasonCode, r.reasonDetails);
              return (
                <Link key={r.id} href={`/deleted-accounts/${r.id}`} className="da-row" role="listitem">
                  <div className="da-person">
                    <span className="da-avatar">{initialsOf(r.displayName)}</span>
                    <div style={{ minWidth: 0 }}>
                      <b>{r.displayName || 'No name'}</b>
                      <div className="da-cell-sub da-mono">{phoneText(r.phone)}</div>
                      {r.hadActiveLoan ? <span className="da-flag"><Icon name="alert" size={11} /> Unpaid loan</span> : null}
                    </div>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    {r.statusLabel ? <span className={`da-chip ${customerTone(r.statusKey)}`}>{r.statusLabel}</span> : <span className="da-cell-sub">Not recorded</span>}
                    {r.statusDetail ? <div className="da-cell-sub">{r.statusDetail}</div> : null}
                  </div>
                  <div className="da-hide-sm" style={{ minWidth: 0 }}>
                    <MiniJourney leftOffKey={r.leftOffKey} />
                    <div className="da-left">{r.leftOffLabel || '—'}</div>
                    {r.leftOffReason ? <div className="da-why">{r.leftOffReason}</div> : null}
                  </div>
                  <div className="da-hide-md" style={{ minWidth: 0 }}>
                    {r.lastAppRef ? <>
                      <div style={{ fontWeight: 600 }}>{r.lastAppAmount != null ? inr(r.lastAppAmount) : '—'}</div>
                      <div className="da-cell-sub"><span className="da-mono">{r.lastAppRef}</span> · {loanStatusLabel(r.lastAppStatus)}</div>
                    </> : <span className="da-cell-sub">No application</span>}
                  </div>
                  <div className="da-hide-md" style={{ minWidth: 0 }}>
                    <div title={dateTimeStr(r.deletedAt)} style={{ fontWeight: 500 }}>{timeAgo(r.deletedAt)}</div>
                    <div className="da-cell-sub"><span className="da-source"><Icon name={src.icon} size={13} />{src.label}</span></div>
                    <div className="da-cell-sub" title={why} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{why}</div>
                  </div>
                  <Icon name="chevronRight" size={18} className="da-chev" />
                </Link>
              );
            })}
          </div>
        )}

        {pg && pg.totalPages > 1 ? (
          <div className="da-pager">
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
