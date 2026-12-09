'use client';
/**
 * Analytics: lead quality for the marketing team (owner, 2026-12-09). One answer per block, few words:
 * the funnel, why people got no offer, and which kinds of people get offers.
 * People who joined in the period, counted once. API: GET /api/admin/analytics/lead-quality (server/src/lib/leadQuality.ts).
 */
import { useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Callout } from '@/components/ui';
import DateRangeFilter from '@/components/dateRange/DateRangeFilter';
import { presetRange, istToday, type DateRangeValue } from '@/lib/dateRange';
import './analytics.css';

interface BandRow { key: string; label: string; people: number; peoplePct: number; applied: number; offer: number; noOffer: number; offerRate: number }
interface LeadQuality {
  window: { from: string | null; to: string | null };
  totals: { people: number; applied: number; appliedPct: number; offer: number; offerPct: number; noOffer: number; noOfferPct: number; pending: number; withScore: number; lowScore: number; loanReady: number; loanReadyPct: number };
  headline: string | null;
  score: BandRow[]; income: BandRow[]; job: BandRow[]; age: BandRow[]; state: BandRow[];
  reasons: { key: string; label: string; people: number; pct: number }[];
}

const PRESETS = [{ key: 'all', label: 'All time' }, { key: '7', label: 'Last 7 days' }, { key: '30', label: 'Last 30 days' }, { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }];
const n = (v: number) => v.toLocaleString('en-IN');
const tone = (r: number) => (r >= 15 ? 'good' : r >= 8 ? 'mid' : 'bad');

/** Short names and colours for the no-offer reasons (the server's labels are longer). */
const REASON_LOOK: Record<string, { short: string; color: string }> = {
  no_score: { short: 'No credit history', color: '#7b8ea3' },
  low_score: { short: 'Score below 650', color: '#d64545' },
  low_income: { short: 'Income below ₹25k', color: '#ec8a3c' },
  not_working: { short: 'Student / homemaker / retired', color: '#e6b422' },
  already_registered: { short: 'Already with lender', color: '#7a6fd0' },
  lender_rules: { short: 'Other lender rules', color: '#cfd8da' },
  lender_rejected: { short: 'Lender said no after Apply', color: '#9b3d6a' },
  check_failed: { short: 'Check failed / running', color: '#a9b4b8' },
};
/** Shorter band names for the small charts. */
const SHORT: Record<string, string> = {
  'Below 600': '<600', '750 and above': '750+', 'No score': 'None', 'Below ₹15,000': '<15k', '₹15,000–25,000': '15–25k',
  '₹25,000–50,000': '25–50k', '₹50,000 and above': '50k+', 'Not known': 'N/A', 'Self-employed': 'Self-emp.', 'Business owner': 'Business',
  'Gig worker': 'Gig', 'Other (homemaker etc.)': 'Homemaker etc.', 'Under 21': '<21', '46 and above': '46+', 'Other states / not known': 'Others',
};

function RateChart({ title, rows }: { title: string; rows: BandRow[] }) {
  const shown = rows.filter((r) => r.applied > 0);
  const max = Math.max(1, ...shown.map((r) => r.offerRate));
  const ranked = shown.filter((r) => r.applied >= 30 && r.key !== 'none' && r.key !== '__other');
  const best = ranked.reduce<BandRow | null>((b, r) => (!b || r.offerRate > b.offerRate ? r : b), null);
  const worst = ranked.reduce<BandRow | null>((b, r) => (!b || r.offerRate < b.offerRate ? r : b), null);
  const times = best && worst && worst.offerRate > 0 ? Math.round((best.offerRate / worst.offerRate) * 10) / 10 : null;
  return (
    <section className="an-card">
      <div className="an-card-head">
        <h3>{title}</h3>
        {best && worst && best !== worst && (
          <span className="an-insight">
            {times && times >= 1.2
              ? <><b>{SHORT[best.label] ?? best.label}</b> gets {times}× more offers than <b>{SHORT[worst.label] ?? worst.label}</b></>
              : <>Best <b>{SHORT[best.label] ?? best.label}</b> · worst <b>{SHORT[worst.label] ?? worst.label}</b></>}
          </span>
        )}
      </div>
      <div className="an-cols" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
        {shown.map((r) => (
          <div key={r.key} className="an-col" title={`${r.label}: ${n(r.offer)} of ${n(r.applied)} got an offer`}>
            <span className={`an-col-val ${tone(r.offerRate)}`}>{r.offerRate}%</span>
            <div className="an-col-track"><span className={tone(r.offerRate)} style={{ height: `${Math.max(3, (r.offerRate / max) * 100)}%` }} /></div>
            <span className="an-col-label">{SHORT[r.label] ?? r.label}</span>
            <span className="an-col-n">{n(r.offer)} of {n(r.applied)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function csvOf(d: LeadQuality): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
  const lines = [['Section', 'Group', 'People', 'Share %', 'Applied', 'Got offer', 'No offer', 'Offer rate %'].join(',')];
  const add = (name: string, rows: BandRow[]) => rows.forEach((r) => lines.push([name, r.label, r.people, r.peoplePct, r.applied, r.offer, r.noOffer, r.offerRate].map(q).join(',')));
  add('Credit score', d.score); add('Monthly income', d.income); add('Job', d.job); add('Age', d.age); add('State', d.state);
  d.reasons.forEach((r) => lines.push(['Why no offer', r.label, r.people, r.pct, '', '', '', ''].map(q).join(',')));
  return lines.join('\n');
}

export default function AnalyticsPage() {
  const [range, setRange] = useState<DateRangeValue>({ preset: 'all', from: '', to: '' });
  const rangeOf = (key: string, today: string) => (key === 'all' ? null : presetRange(key, today));
  const days = range.preset === 'all' ? null : range.preset === 'custom' ? (range.from && range.to ? { from: range.from, to: range.to } : null) : presetRange(range.preset, istToday());
  const qs = days ? `?from=${days.from}&to=${days.to}` : '';
  const { data, error } = useSWR(`/api/admin/analytics/lead-quality${qs}`, swrFetcher, { keepPreviousData: true });
  const d = data?.data as LeadQuality | undefined;
  const t = d?.totals;
  const reasons = (d?.reasons ?? []).filter((r) => r.people > 0).sort((a, b) => (a.key === 'lender_rules' ? 1 : b.key === 'lender_rules' ? -1 : b.people - a.people));
  const weakPct = Math.round(reasons.filter((r) => ['no_score', 'low_score', 'low_income', 'not_working'].includes(r.key)).reduce((s, r) => s + r.pct, 0));

  const download = () => {
    if (!d) return;
    const url = URL.createObjectURL(new Blob([csvOf(d)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `lead-quality-${days ? `${days.from}_${days.to}` : 'all-time'}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const funnel = t ? [
    { label: 'Joined', v: t.people, cls: '' },
    { label: 'Applied', v: t.applied, cls: '' },
    { label: 'Loan-ready', v: t.loanReady, cls: 'soft' },
    { label: 'Got an offer', v: t.offer, cls: 'hi' },
  ] : [];

  return (
    <div className="page an-page">
      <header className="an-head">
        <h1>Analytics</h1>
        <div className="an-head-tools">
          <DateRangeFilter value={range} presets={PRESETS} defaultPreset="all" rangeOf={rangeOf} ariaLabel="Joined in" onChange={setRange} />
          <button className="btn" onClick={download} disabled={!d}>Download report</button>
        </div>
      </header>

      {error && <Callout tone="red">Could not load the numbers. Try again in a moment.</Callout>}

      <div className="an-top">
      {/* 1. The answer in one glance */}
      <section className="an-hero">
        <div className="an-hero-main">
          <div className="an-hero-row">
            <span className="an-hero-kicker">Got an offer</span>
            <span className="an-hero-sub">{t ? `${n(t.offer)} of ${n(t.applied)} who applied` : ' '}</span>
          </div>
          <span className="an-hero-big">{t ? `${t.offerPct}%` : '—'}</span>
        </div>
        <div className="an-funnel">
          {funnel.map((s) => (
            <div key={s.label} className={`an-fstep ${s.cls}`}>
              <span className="an-flabel">{s.label}</span>
              <div className="an-ftrack"><span style={{ width: `${t && t.people ? Math.max(1.5, (s.v / t.people) * 100) : 0}%` }} /></div>
              <span className="an-fval">{n(s.v)}</span>
            </div>
          ))}
          <p className="an-fnote">Loan-ready = score 650+, income ₹25k+, working</p>
        </div>
      </section>

      {/* 2. Why no offer */}
      <section className="an-card an-why">
        <div className="an-card-head">
          <h3>Why {t ? n(t.noOffer) : ''} people got no offer</h3>
          {t && t.noOffer > 0 && <span className="an-insight bad"><b>{weakPct}%</b> weak profiles</span>}
        </div>
        <div className="an-stack" role="img" aria-label="No-offer reasons">
          {reasons.map((r) => (
            <span key={r.key} style={{ width: `${r.pct}%`, background: REASON_LOOK[r.key]?.color }} title={`${r.label}: ${n(r.people)}`} />
          ))}
        </div>
        <div className="an-legend">
          {reasons.map((r) => (
            <div key={r.key} className="an-leg">
              <i style={{ background: REASON_LOOK[r.key]?.color }} />
              <span className="an-leg-label">{REASON_LOOK[r.key]?.short ?? r.label}</span>
              <b>{Math.round(r.pct)}%</b>
              <small>{n(r.people)}</small>
            </div>
          ))}
        </div>
      </section>

      </div>

      {/* 3. Who gets offers */}
      <div className="an-key">
        <h2 className="an-h2">Who gets offers</h2>
        <span>Bar = % of applicants in that group who got an offer · below = got offer of applied</span>
      </div>
      <div className="an-grid">
        <RateChart title="Offer rate by credit score" rows={d?.score ?? []} />
        <RateChart title="Offer rate by monthly income" rows={d?.income ?? []} />
        <RateChart title="Offer rate by job type" rows={d?.job ?? []} />
        <RateChart title="Offer rate by age" rows={d?.age ?? []} />
      </div>
      <RateChart title="Offer rate by state (8 biggest)" rows={d?.state ?? []} />

    </div>
  );
}
