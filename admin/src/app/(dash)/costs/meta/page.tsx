'use client';
// Cost analysis → Meta ads. Everything here is Meta's own numbers (owner, 2026-12-09: Meta data only, clear sections, few words).
// Read-only copy of the ad account the server refreshes every 30 minutes (server lib/metaAdsSync.ts).
import { useState } from 'react';
import useSWR from 'swr';
import { apiFetch, swrFetcher } from '@/lib/api';
import { Card, Callout } from '@/components/ui';
import DateRangeFilter from '@/components/dateRange/DateRangeFilter';
import { presetRange } from '@/lib/dateRange';
import CostTabs from '@/components/costs/CostTabs';
import MetaDailyChart from '@/components/costs/MetaDailyChart';
import MetaCampaigns from '@/components/costs/MetaCampaigns';
import MetaBreakdowns from '@/components/costs/MetaBreakdowns';
import MetaFlow, { type FlowStep } from '@/components/costs/MetaFlow';
import {
  DEFAULT_META_FILTERS, META_PERIODS, count, metaQuery, rate, rupees, syncText, times, windowText,
  type MetaFilters, type MetaOverview, type MetaPeriod,
} from '@/lib/metaCosts';
import '@/components/costs/metaCosts.css';

const QUICK_PERIODS = META_PERIODS.filter((p) => p.key !== 'custom');

function Tile({ label, value, foot, dark }: { label: string; value: string; foot?: string; dark?: boolean }) {
  return (
    <div className={`mt-tile${dark ? ' dark' : ''}`}>
      <div className="mt-tile-label">{label}</div>
      <div className="mt-tile-value">{value}</div>
      <div className="mt-tile-foot">{foot || ' '}</div>
    </div>
  );
}

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="mt-sec">
      <div className="mt-sec-head"><h2>{title}</h2>{right}</div>
      {children}
    </section>
  );
}

export default function MetaCostsPage() {
  const [f, setF] = useState<MetaFilters>(DEFAULT_META_FILTERS);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const query = metaQuery(f);
  const { data, error, mutate } = useSWR(`/api/admin/costs/meta/overview?${query}`, swrFetcher, { keepPreviousData: true, refreshInterval: 60_000 });
  const o = data?.data as MetaOverview | undefined;
  const t = o?.totals;
  const r = o?.results;
  const sync = o ? syncText(o) : null;
  const oneDay = o ? o.window.from === o.window.to : false;
  const firstDay = o?.firstDay ?? null;
  const rangeOf = (key: string, today: string) => {
    if (key !== 'all') return presetRange(key, today);
    return firstDay ? { from: firstDay <= today ? firstDay : today, to: today } : null;
  };
  const spend = t?.spend ?? 0;
  // Days in the window (today counts as one day even while it is still running).
  const days = o?.window.days ?? 0;

  const syncNow = async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      await apiFetch('/api/admin/costs/meta/sync', { method: 'POST' });
      setSyncMsg('Sync started. Numbers update in about a minute.');
      setTimeout(() => { void mutate(); }, 15_000);
      setTimeout(() => { void mutate(); }, 45_000);
    } catch (e) {
      setSyncMsg((e as Error).message || 'Could not start a sync.');
    } finally {
      setSyncing(false);
    }
  };

  // From the ad to an Apply tap, in order. Each step: Meta's count and what one cost.
  const steps: FlowStep[] = [
    { label: 'Views', n: t?.impressions, icon: 'eye', noCost: true },
    { label: 'People reached', n: t?.reachAvailable ? t.reach : null, icon: 'users', noCost: true },
    { label: 'Clicks', n: t?.clicks, icon: 'pointer' },
    { label: 'Store visits', n: r?.storeVisits, icon: 'store' },
    { label: 'Installs', n: t?.installs, icon: 'download', key: true },
    { label: 'Sign-ups', n: r?.signUps ?? t?.registrations, icon: 'userCheck', key: true },
    { label: 'Offers viewed', n: r?.offersViewed, icon: 'tag' },
    { label: 'Apply taps', n: r?.applyTaps, icon: 'send', key: true },
  ];

  return (
    <div className="page">
      <div className="adm-mc">
        <div className="adm-mc-head">
          <h1 className="page-title" style={{ margin: 0 }}>Cost analysis</h1>
          {sync && (
            <div className="adm-mc-sync">
              <span className={`adm-mc-sync-dot ${sync.tone === 'ok' ? '' : sync.tone}`} aria-hidden="true" />
              <span>{sync.text}</span>
              {o?.configured && <button type="button" className="adm-mc-btn" disabled={syncing || o.lastRun?.status === 'running'} onClick={syncNow}>Sync now</button>}
            </div>
          )}
        </div>

        <CostTabs active="meta" />

        {syncMsg && <Callout tone="blue">{syncMsg}</Callout>}
        {o && !o.configured && <Callout tone="amber" icon="ⓘ">Meta is not connected. Set <code>META_ADS_TOKEN</code> on the server.</Callout>}
        {o?.configured && o.lastRun?.status === 'failed' && <Callout tone="red" icon="!">Last sync failed: {o.lastRun.error}</Callout>}
        {error && !o && <Callout tone="red">Could not load. <button className="adm-mc-btn" onClick={() => { void mutate(); }}>Retry</button></Callout>}

        <div className="mt-bar">
          <DateRangeFilter value={{ preset: f.period, from: f.from, to: f.to }} presets={QUICK_PERIODS} defaultPreset={DEFAULT_META_FILTERS.period}
            today={o?.window.today} rangeOf={rangeOf} ariaLabel="Period"
            onChange={(v) => setF({ period: v.preset as MetaPeriod, from: v.from, to: v.to })} />
          {o && <span className="adm-mc-window">{windowText(o.window)}</span>}
        </div>

        <Section title="Spend" right={<span className="mt-sec-note">Meta&apos;s numbers · averages = spend ÷ Meta&apos;s count</span>}>
          <div className="mt-tiles mt-tiles-6">
            <Tile dark label="Spent (without GST)" value={t ? rupees(t.spend) : '—'} foot={t ? `${rupees(t.spendWithGst)} with ${o?.gstPercent ?? 18}% GST` : ''} />
            <Tile label="Today" value={o ? rupees(o.quick.today.spend) : '—'} foot={o ? `${count(o.quick.today.installs)} installs` : ''} />
            <Tile label="Yesterday" value={o ? rupees(o.quick.yesterday.spend) : '—'} foot={o ? `${count(o.quick.yesterday.installs)} installs` : ''} />
            <Tile label="Average per day" value={t && days ? rupees(spend / days) : '—'} foot={t && days ? `${count(Math.round(t.installs / days))} installs a day · ${count(days)} days` : ''} />
            <Tile label="Average per install" value={t?.installs ? rupees(spend / t.installs) : '—'} foot={t ? `${count(t.installs)} installs` : ''} />
            <Tile label="Average per Apply tap" value={r?.applyTaps ? rupees(spend / r.applyTaps) : '—'} foot={r ? `${count(r.applyTaps)} Apply taps` : ''} />
          </div>
        </Section>

        <Section title="From ad to Apply">
          {o ? <MetaFlow key={query} steps={steps} spend={spend} /> : <div className="adm-mc-empty">Loading…</div>}
          {t && (
            <div className="mt-chips">
              <span>Click rate <b>{rate(t.ctr)}</b></span>
              <span>Per 1,000 views <b>{rupees(t.cpm)}</b></span>
              {t.reachAvailable && t.frequency != null && <span>Seen per person <b>{times(t.frequency)}</b></span>}
            </div>
          )}
        </Section>

        <Card title={oneDay ? 'Last 14 days' : o?.series.weekly ? 'Week by week' : 'Day by day'}>
          {o ? <MetaDailyChart points={o.series.points} from={o.series.from} to={o.series.to} weekly={o.series.weekly}
            highlight={oneDay ? { from: o.window.from, to: o.window.to } : null} /> : <div className="adm-mc-empty">Loading…</div>}
        </Card>

        <Card title="Campaigns">
          {o ? <MetaCampaigns campaigns={o.campaigns} query={query} total={o.totals} /> : <div className="adm-mc-empty">Loading…</div>}
        </Card>

        <Card title="Who saw the ads">
          {o ? <MetaBreakdowns query={query} campaigns={o.campaigns} /> : <div className="adm-mc-empty">Loading…</div>}
        </Card>
      </div>
    </div>
  );
}
