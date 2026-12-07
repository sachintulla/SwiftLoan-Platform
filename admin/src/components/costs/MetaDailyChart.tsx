'use client';
// Cost analysis → Meta ads: one measure per day (per week for a long period), chosen with the switch above the graph.
// One measure at a time on one scale: rupees and counts never share an axis.
import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { AXIS_TICK, DS } from '@/lib/palette';
import {
  CHART_METRICS, EMPTY_BLOCK, count, dayText, fillDays, metricText, metricValue, rate, rupees, shortDay,
  type Block, type ChartMetric,
} from '@/lib/metaCosts';

type Point = Block & { bucket: string };

function HoverCard({ active, payload, weekly, metric }: { active?: boolean; payload?: { payload: Point }[]; weekly: boolean; metric: ChartMetric }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const label = CHART_METRICS.find((m) => m.key === metric)!.label;
  return (
    <div className="adm-mc-tip">
      <div className="adm-mc-tip-day">{weekly ? `Week of ${dayText(p.bucket)}` : dayText(p.bucket)}</div>
      <div className="adm-mc-tip-row main"><span>{label}</span><b>{metricText(metricValue(p, metric), metric)}</b></div>
      {metric !== 'spend' && <div className="adm-mc-tip-row"><span>Amount spent</span><b>{rupees(p.spend)}</b></div>}
      {metric !== 'installs' && <div className="adm-mc-tip-row"><span>Installs</span><b>{count(p.installs)}</b></div>}
      {metric !== 'cpi' && <div className="adm-mc-tip-row"><span>Cost per install</span><b>{rupees(p.cpi)}</b></div>}
      <div className="adm-mc-tip-row"><span>Impressions</span><b>{count(p.impressions)}</b></div>
      <div className="adm-mc-tip-row"><span>Clicks</span><b>{count(p.clicks)} · {rate(p.ctr)}</b></div>
    </div>
  );
}

export default function MetaDailyChart({ points, from, to, weekly, highlight }: { points: Point[]; from: string; to: string; weekly: boolean; highlight?: { from: string; to: string } | null }) {
  const [metric, setMetric] = useState<ChartMetric>('spend');
  const data = useMemo(() => fillDays(points, from, to, weekly, (bucket) => ({ ...EMPTY_BLOCK, bucket })).map((p) => ({ ...p, value: metricValue(p, metric) ?? 0 })), [points, from, to, weekly, metric]);
  const help = CHART_METRICS.find((m) => m.key === metric)!.help;
  const empty = data.every((p) => p.spend === 0 && p.impressions === 0);
  const money = metric === 'spend' || metric === 'cpi';
  const inWindow = (b: string) => !highlight || (b >= highlight.from && b <= highlight.to);

  return (
    <div>
      <div className="adm-mc-seg" role="group" aria-label="What the graph shows">
        {CHART_METRICS.map((m) => (
          <button key={m.key} type="button" aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.label}</button>
        ))}
      </div>
      <p className="adm-mc-note" style={{ marginTop: 8 }}>{help}{highlight ? ' The chosen day is dark; the 13 days before it are shown for comparison.' : ''}</p>
      {empty ? <div className="adm-mc-empty">No ad spend in these days.</div> : (
        <div style={{ height: 280, marginTop: 6 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barCategoryGap="22%">
              <CartesianGrid stroke={DS.grid} vertical={false} />
              <XAxis dataKey="bucket" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: DS.border }} tickFormatter={shortDay} minTickGap={16} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={money ? 74 : 56}
                tickFormatter={(v: number) => (money ? `₹${Number(v).toLocaleString('en-IN')}` : Number(v).toLocaleString('en-IN'))} allowDecimals={!money || metric === 'cpi'} />
              <Tooltip cursor={{ fill: 'rgba(10,63,65,.05)' }} content={<HoverCard weekly={weekly} metric={metric} />} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
                {data.map((p) => <Cell key={p.bucket} fill={inWindow(p.bucket) ? DS.teal600 : DS.teal200} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
