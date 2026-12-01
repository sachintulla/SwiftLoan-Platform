'use client';
// App Downloads: installs per day (per hour for one day, per week for a long period), each bar split by where the
// install came from, with signed in users as a line on top. Click a name to hide or show that part.
import React, { useMemo, useState } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { num } from '@/lib/format';
import { AXIS_TICK, DS } from '@/lib/palette';
import { SIGN_IN_LABEL, bucketTick, bucketTitle, toChartPoints, usedSeries, type ChartKey, type ChartPoint, type DownloadUnit, type SeriesPoint } from '@/lib/downloads';

const SIGN_INS = 'signIns' as const;
type ToggleKey = ChartKey | typeof SIGN_INS;

function HoverCard({ active, payload, label, unit, today, shown, series }: {
  active?: boolean; payload?: { payload: ChartPoint }[]; label?: string; unit: DownloadUnit; today: string;
  shown: Set<ToggleKey>; series: ReturnType<typeof usedSeries>;
}) {
  if (!active || !payload?.length || !label) return null;
  const d = payload[0].payload;
  const parts = series.filter((s) => shown.has(s.key) && d[s.key] > 0);
  const visibleTotal = series.filter((s) => shown.has(s.key)).reduce((n, s) => n + d[s.key], 0);
  return (
    <div className="adm-dl-tip">
      <div className="adm-dl-tip-day">{bucketTitle(label, unit, today)}</div>
      <div className="adm-dl-tip-row adm-dl-tip-total"><span>Installs</span><b>{num(visibleTotal)}</b></div>
      {parts.map((s) => (
        <div key={s.key} className="adm-dl-tip-row"><span className="adm-dl-dot" style={{ background: s.color }} />{s.label}<b>{num(d[s.key])}</b></div>
      ))}
      {d.signIns !== null && shown.has(SIGN_INS) && (
        <div className="adm-dl-tip-row adm-dl-tip-line"><span className="adm-dl-dash" />{SIGN_IN_LABEL}<b>{num(d.signIns)}</b></div>
      )}
    </div>
  );
}

export default function DownloadsChart({ series, unit, today }: { series: SeriesPoint[]; unit: DownloadUnit; today: string }) {
  const points = useMemo(() => toChartPoints(series), [series]);
  const parts = useMemo(() => usedSeries(points), [points]);
  const hasSignIns = points.some((p) => p.signIns !== null);
  const [hidden, setHidden] = useState<Set<ToggleKey>>(new Set());
  const shown = useMemo(() => {
    const all: ToggleKey[] = [...parts.map((s) => s.key), SIGN_INS];
    return new Set<ToggleKey>(all.filter((k) => !hidden.has(k)));
  }, [parts, hidden]);
  const toggle = (k: ToggleKey) => setHidden((h) => {
    const next = new Set(h);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  const visible = parts.filter((s) => shown.has(s.key));
  const showLine = hasSignIns && shown.has(SIGN_INS);
  const empty = points.every((p) => p.total === 0 && !p.signIns);
  const sum = (k: ChartKey) => points.reduce((n, p) => n + p[k], 0);
  const signInTotal = points.reduce((n, p) => n + (p.signIns ?? 0), 0);
  // Few bars: every one is labelled. Many: recharts thins the labels out by itself.
  const dense = points.length > 16;
  const top = visible.length ? visible[visible.length - 1].key : null;

  if (empty) return <div className="adm-dl-empty">No installs in this period.</div>;

  return (
    <>
      <div className="adm-dl-legend" role="group" aria-label="Parts of the graph">
        {parts.map((s) => {
          const on = shown.has(s.key);
          return (
            <button key={s.key} type="button" className={`adm-dl-key${on ? '' : ' off'}`} aria-pressed={on} onClick={() => toggle(s.key)} title={on ? 'Click to hide' : 'Click to show'}>
              <span className="adm-dl-dot" style={{ background: s.color }} />{s.label}<b>{num(sum(s.key))}</b>
            </button>
          );
        })}
        {hasSignIns && (
          <button type="button" className={`adm-dl-key${shown.has(SIGN_INS) ? '' : ' off'}`} aria-pressed={shown.has(SIGN_INS)} onClick={() => toggle(SIGN_INS)} title={shown.has(SIGN_INS) ? 'Click to hide' : 'Click to show'}>
            <span className="adm-dl-dash" />{SIGN_IN_LABEL}<b>{num(signInTotal)}</b>
          </button>
        )}
      </div>

      <div className="adm-dl-chart">
        <ResponsiveContainer width="100%" height={320}>
          <ComposedChart data={points} margin={{ top: 10, right: 12, bottom: 0, left: -12 }} barCategoryGap={points.length > 40 ? '12%' : '24%'}>
            <CartesianGrid strokeDasharray="3 3" stroke={DS.grid} vertical={false} />
            <XAxis
              dataKey="bucket" tick={AXIS_TICK} tickLine={false} axisLine={false}
              tickFormatter={(b: string) => bucketTick(b, unit)}
              interval="preserveStartEnd" minTickGap={dense ? 22 : 10}
            />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} width={46} />
            <Tooltip content={<HoverCard unit={unit} today={today} shown={shown} series={parts} />} cursor={{ fill: DS.surface2 }} />
            {visible.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="installs" fill={s.color} maxBarSize={44} radius={s.key === top ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
            ))}
            {showLine && (
              <Line
                type="linear" dataKey={SIGN_INS} name={SIGN_IN_LABEL} stroke={DS.ink} strokeWidth={2} strokeDasharray="5 4"
                dot={points.length <= 31 ? { r: 2.5, strokeWidth: 0, fill: DS.ink } : false} activeDot={{ r: 4.5, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
