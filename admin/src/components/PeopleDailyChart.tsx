'use client';
// Dashboard: daily activity (users, applied to offers, got offers, no offers; the data keys are `registered` / `appliedOffers` / `gotOffers` / `rejected`) as ONE line graph, each line with its colour
// filled underneath up to its value. One date button (today, yesterday, 7 days, 1 month, 3 months, or days picked on
// the calendar). Hover a day to read all
// four; click a name to hide or show its line. Numbers: GET /api/admin/dashboard/people-daily (India days, people
// counted once per day).
import React, { useMemo, useState } from 'react';
import useSWR from 'swr';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { swrFetcher } from '@/lib/api';
import { Card, Callout, TableSkeleton } from '@/components/ui';
import DateRangeFilter, { type DateRangeValue } from '@/components/dateRange/DateRangeFilter';
import { CUSTOM, isYmd, presetRange } from '@/lib/dateRange';
import { num } from '@/lib/format';
import './peopleDailyChart.css';
import { AXIS_TICK, DS } from '@/lib/palette';

type SeriesKey = 'registered' | 'appliedOffers' | 'gotOffers' | 'rejected' | 'notChecked' | 'checkFailed';
interface Day { day: string; registered: number; applied: number; appliedOffers: number; gotOffers: number; rejected: number; notChecked: number; checkFailed: number }
interface Payload {
  from: string; to: string; today: string; days: Day[];
  newUsers?: NewUsers;
  totals: {
    /** Of each box, how many people joined BEFORE the range (came back in it). Missing on an older server. */
    earlier?: Partial<Record<'appliedOffers' | 'applied' | 'gotOffers' | 'rejected' | 'checkFailed', number>>;
    registered: number; applied: number; appliedOffers: number; gotOffers: number; notChecked: number; checkFailed: number; rejected: number; gotOffersPct: number; rejectedPct: number };
}

const SERIES: { key: SeriesKey; label: string; hint: string; color: string }[] = [
  // Strong, clearly different colours (the first set was too pale): deep teal, blue, green, slate.
  { key: 'registered', label: 'Users', hint: 'New', color: DS.teal600 },
  // Second, right after Users (owner, 2026-12-02): the new users who have not asked for offers yet.
  { key: 'notChecked', label: 'Not checked yet', hint: 'Not started', color: DS.muted },
  // Owner, 2026-12-02: the flow order Users → Applied to offers → Got offers → No offers; it shows who applied to an
  // offer instead of who checked eligibility. No offers is the negative outcome, so it is red (the error colour).
  { key: 'appliedOffers', label: 'Applied to offers', hint: 'Tapped Apply', color: DS.teal900 },
  { key: 'gotOffers', label: 'Got offers', hint: 'Offered a loan', color: DS.green400 },
  { key: 'rejected', label: 'No offers', hint: 'Nothing offered', color: DS.error },
  // The rest of the period's people, so the boxes can be matched with Users.
  { key: 'checkFailed', label: 'Check failed', hint: 'Error or pending', color: DS.warning },
];

interface NewUsers { gotOffers: number; noOffers: number; checkFailed: number; notChecked: number; later: number; other: number }

/** One line saying where every new user of the period is, so nobody looks missing from the boxes. */
function newUsersLine(n: NewUsers, users: number): string | null {
  if (!users) return null;
  const parts = [
    [n.gotOffers, 'got offers'], [n.noOffers, 'no offers'], [n.checkFailed, 'failed'], [n.notChecked, 'not checked'],
    [n.later, 'checked later'], [n.other, 'removed'],
  ].filter(([c]) => (c as number) > 0).map(([c, w]) => `${num(c as number)} ${w}`);
  return `${num(users)} new ${users === 1 ? 'user' : 'users'} → ${parts.join(' · ')}`;
}

// Quick choices of the date button. A number key is sent as `days=<key>`; days picked on the calendar are 'custom'.
const RANGES = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: 'Last 1 month' },
  { key: '90', label: 'Last 3 months' },
];
const DEFAULT_RANGE = '7';

/** The request for a choice; null when it names no complete range (nothing is asked then). */
function queryOf(v: DateRangeValue): string | null {
  if (v.preset === CUSTOM) return isYmd(v.from) && isYmd(v.to) ? `from=${v.from}&to=${v.to}` : null;
  if (v.preset === 'today') return 'days=1';
  if (v.preset === 'yesterday') return 'day=yesterday'; // the server works out India's yesterday
  return /^\d+$/.test(v.preset) ? `days=${v.preset}` : null;
}

const AXIS = AXIS_TICK;
// A one-day range comes per hour: the point is "YYYY-MM-DDTHH:00" (India time) instead of "YYYY-MM-DD".
const isHour = (v: string) => v.length > 10;
const asDate = (ymd: string) => new Date(`${ymd.slice(0, 10)}T12:00:00`);
const hourLabel = (v: string) => { const h = Number(v.slice(11, 13)); return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; };
const shortDay = (v: string) => isHour(v) ? hourLabel(v) : asDate(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const longDay = (v: string) => {
  const day = asDate(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (!isHour(v)) return day;
  const h = Number(v.slice(11, 13));
  return `${day} · ${hourLabel(v)} – ${hourLabel(`${v.slice(0, 11)}${String((h + 1) % 24).padStart(2, '0')}`)}`;
};

function HoverCard({ active, payload, label, today, shown }: { active?: boolean; payload?: { payload: Day }[]; label?: string; today: string; shown: Set<SeriesKey> }) {
  if (!active || !payload?.length || !label) return null;
  const d = payload[0].payload;
  return (
    <div className="pdc-tip">
      <div className="pdc-tip-day">{longDay(label)}{!isHour(label) && label === today ? ' · today so far' : ''}</div>
      {SERIES.filter((s) => shown.has(s.key)).map((s) => (
        <div key={s.key} className="pdc-tip-row">
          <span className="pdc-dot" style={{ background: s.color }} />{s.label}<b>{num(d[s.key])}</b>
        </div>
      ))}
    </div>
  );
}

export default function PeopleDailyChart() {
  const [range, setRange] = useState<DateRangeValue>({ preset: DEFAULT_RANGE, from: '', to: '' });
  // The graph opens with Users, Got offers and No offers (owner, 2026-12-02); Not checked yet, Applied to offers and Check failed are one click away.
  const [hidden, setHidden] = useState<Set<SeriesKey>>(new Set<SeriesKey>(['notChecked', 'appliedOffers', 'checkFailed']));

  const qs = queryOf(range);
  const { data, error, isLoading, mutate } = useSWR(qs ? `/api/admin/dashboard/people-daily?${qs}` : null, swrFetcher, { keepPreviousData: true, refreshInterval: 60_000 });
  const p = data?.data as Payload | undefined;

  const shown = useMemo(() => new Set(SERIES.map((s) => s.key).filter((k) => !hidden.has(k))), [hidden]);
  const toggle = (k: SeriesKey) => setHidden((h) => {
    const next = new Set(h);
    if (next.has(k)) next.delete(k);
    else if (next.size < SERIES.length - 1) next.add(k); // always keep at least one line
    return next;
  });

  const days = p?.days ?? [];
  const visible = SERIES.filter((s) => shown.has(s.key));
  // The scale tops out half as high again as the highest value on screen (rounded up to the next 100 first), so the
  // lines never touch the top of the graph: a highest value of 281 gives 300 + 300 / 2 = 450.
  const peak = Math.max(0, ...days.flatMap((d) => visible.map((s) => d[s.key])));
  // Per hour (Today / Yesterday) the numbers are small, so the scale rounds to 10s instead of 100s.
  const step = isHour(days[0]?.day ?? '') ? 10 : 100;
  const base = Math.max(step, Math.ceil(peak / step) * step);
  const yTop = base + base / 2;
  // Marks at 0, half the base, the base, and the top (0 / 150 / 300 / 450).
  const yTicks = [0, base / 2, base, yTop];
  // Few days: every date is written. Many days: recharts thins the labels out by itself.
  const tickGap = days.length <= 14 ? 0 : 24;

  return (
    <Card
      title="Daily activity"
      right={<DateRangeFilter value={range} onChange={setRange} presets={RANGES} defaultPreset={DEFAULT_RANGE} today={p?.today} rangeOf={presetRange} />}
    >
      <div className="pdc-legend" role="group" aria-label="Lines on the graph">
        {SERIES.map((s) => {
          const on = shown.has(s.key);
          const total = p?.totals[s.key];
          const share = s.key === 'gotOffers' ? p?.totals.gotOffersPct : s.key === 'rejected' ? p?.totals.rejectedPct : undefined;
          return (
            <button key={s.key} type="button" className={`pdc-key ${on ? '' : 'off'}`} onClick={() => toggle(s.key)} aria-pressed={on} title={on ? 'Click to hide this line' : 'Click to show this line'}>
              <span className="pdc-key-top"><span className="pdc-dot" style={{ background: s.color }} />{s.label}</span>
              <span className="pdc-key-num">
                <b>{total != null ? num(total) : '—'}</b>
                {(() => {
                  // Users (and Not checked yet, which is part of them) are new in the range by definition; the other boxes also hold people who joined before it.
                  const earlier = s.key === 'registered' || s.key === 'notChecked' ? 0 : p?.totals.earlier?.[s.key] ?? 0;
                  return earlier > 0 ? (
                    <span className="pdc-tag" title={`${num(earlier)} of these ${num(total ?? 0)} joined before this period and came back in it, so they are not in Users.`}>
                      ↺ {num(earlier)} earlier
                    </span>
                  ) : null;
                })()}
              </span>
              <span className="pdc-key-hint" title={share != null && p && p.totals.applied > 0 ? `${num(total ?? 0)} of the ${num(p.totals.applied)} people who checked eligibility in this period` : undefined}>
                {/* SL-115: say the base of the %, so the count and the % can be checked against each other. */}
                {share != null && p && p.totals.applied > 0 ? `${share}% of ${num(p.totals.applied)} checked` : s.hint}
              </span>
            </button>
          );
        })}
      </div>
      {p?.newUsers && newUsersLine(p.newUsers, p.totals.registered) && (
        <p className="pdc-reconcile" title="Where each new user of this period is now. Checked later = checked after the period ended (counted in the next one). Removed = account deleted or do-not-contact.">{newUsersLine(p.newUsers, p.totals.registered)}</p>
      )}

      {error && !p ? (
        <Callout tone="red">Could not load the graph. <button className="adm-link-btn" onClick={() => mutate()}>Retry</button></Callout>
      ) : isLoading && !p ? (
        <TableSkeleton rows={6} />
      ) : days.length === 0 ? (
        <div className="pdc-empty">Nothing in this range.</div>
      ) : (
        <div className="pdc-chart">
          <ResponsiveContainer width="100%" height={340}>
            <AreaChart data={days} margin={{ top: 10, right: 16, bottom: 0, left: -14 }}>
              <defs>
                {SERIES.map((s) => (
                  <linearGradient key={s.key} id={`pdc-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={s.color} stopOpacity={0.5} />
                    <stop offset="100%" stopColor={s.color} stopOpacity={0.08} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={DS.grid} vertical={false} />
              <XAxis dataKey="day" tick={AXIS} tickFormatter={shortDay} tickLine={false} axisLine={false} minTickGap={tickGap} interval={days.length <= 14 ? 0 : 'preserveStartEnd'} padding={{ left: 12, right: 12 }} />
              <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={46} domain={[0, yTop]} ticks={yTicks} />
              <Tooltip content={<HoverCard today={p?.today ?? ''} shown={shown} />} cursor={{ stroke: DS.faint, strokeDasharray: '4 4' }} />
              {/* Each line has its colour filled underneath, from the line down to zero, so the height of the fill is the value. */}
              {visible.map((s) => (
                <Area
                  key={s.key} type="monotone" dataKey={s.key} name={s.label}
                  stroke={s.color} strokeWidth={3} strokeLinecap="round" fill={`url(#pdc-${s.key})`} fillOpacity={1}
                  dot={days.length <= 31 ? { r: 3, strokeWidth: 2, stroke: '#fff', fill: s.color, fillOpacity: 1 } : false}
                  activeDot={{ r: 5.5, strokeWidth: 2, stroke: '#fff' }}
                  animationDuration={450}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
