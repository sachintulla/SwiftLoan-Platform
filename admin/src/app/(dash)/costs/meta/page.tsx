'use client';
// Cost analysis → Meta ads. What Meta (Facebook & Instagram ads) costs us and what we get for it.
// Read-only: everything comes from GET /api/admin/costs/meta/* (a copy of the ad account the server refreshes every
// 30 minutes, see server lib/metaAdsSync.ts). Nothing on this page can change an ad or spend money.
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
import MetaTwoCounts from '@/components/costs/MetaTwoCounts';
import {
  DEFAULT_META_FILTERS, META_PERIODS, count, dayText, headline, metaQuery, ourCountFoot, rate, reachNote, rupees,
  syncText, times, windowText, type Change, type MetaFilters, type MetaOverview, type MetaPeriod,
} from '@/lib/metaCosts';
import '@/components/costs/metaCosts.css';

// The quick choices of the date button. "Custom dates" is the button's calendar, so it is not listed.
const QUICK_PERIODS = META_PERIODS.filter((p) => p.key !== 'custom');

/** A change line; for a cost, going down is good. */
function ChangeLine({ c, lowerIsBetter }: { c: Change | null | undefined; lowerIsBetter?: boolean }) {
  if (!c) return null;
  const good = c.dir === 'same' ? '' : (c.dir === 'down') === !!lowerIsBetter ? 'good' : '';
  const arrow = c.dir === 'up' ? '▲' : c.dir === 'down' ? '▼' : '•';
  return <div className={`adm-mc-change ${good}`}>{arrow} {c.text}</div>;
}

function Kpi({ label, value, sub, foot, off, children }: { label: string; value: string; sub?: React.ReactNode; foot?: React.ReactNode; off?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`adm-mc-kpi${off ? ' is-off' : ''}`}>
      <div className="adm-mc-kpi-label">{label}</div>
      <div className="adm-mc-kpi-value">{value}</div>
      {sub && <div className="adm-mc-kpi-sub">{sub}</div>}
      {children}
      {foot && <div className="adm-mc-kpi-foot">{foot}</div>}
    </div>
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
  const sync = o ? syncText(o) : null;
  const oneDay = o ? o.window.from === o.window.to : false;
  // The days of a quick choice, for the grey text on the date button. "All time" starts on the first day with spend,
  // which only the server knows: no days are shown for it until the page has loaded.
  const firstDay = o?.firstDay ?? null;
  const rangeOf = (key: string, today: string) => {
    if (key !== 'all') return presetRange(key, today);
    return firstDay ? { from: firstDay <= today ? firstDay : today, to: today } : null;
  };

  const syncNow = async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      await apiFetch('/api/admin/costs/meta/sync', { method: 'POST' });
      setSyncMsg('Sync started. The numbers update in about a minute.');
      setTimeout(() => { void mutate(); }, 15_000);
      setTimeout(() => { void mutate(); }, 45_000);
    } catch (e) {
      setSyncMsg((e as Error).message || 'Could not start a sync.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="page">
      <div className="adm-mc">
        <div className="adm-mc-head">
          <div>
            <h1 className="page-title">Cost analysis</h1>
            <p className="page-sub">What each outside service costs us, and what we get for the money. Amounts are in rupees, as the service reports them.</p>
          </div>
          {sync && (
            <div className="adm-mc-sync">
              <span className={`adm-mc-sync-dot ${sync.tone === 'ok' ? '' : sync.tone}`} aria-hidden="true" />
              <span>{sync.text}</span>
              {o?.configured && <button type="button" className="adm-mc-btn" disabled={syncing || o.lastRun?.status === 'running'} onClick={syncNow}>Sync now</button>}
            </div>
          )}
        </div>

        <CostTabs active="meta" />

        <p className="page-sub" style={{ margin: 0 }}>
          <b>Meta ads</b>: our Facebook and Instagram ads for app installs{o?.account.name ? <>, from the ad account “{o.account.name}”</> : ''}.
          Spend is shown <b>without GST</b> (Meta adds {o?.gstPercent ?? 18}% GST on the invoice). Installs are the ones Meta credits to our ads.
        </p>
        {syncMsg && <Callout tone="blue">{syncMsg}</Callout>}

        {o && !o.configured && (
          <Callout tone="amber" icon="ⓘ">
            Meta is not connected yet. The server needs a read-only token (<code>META_ADS_TOKEN</code>) from a Meta system user with <b>ads_read</b> on the
            ad account “swift loan (INR)”. Once it is set, the first sync copies everything since the account started, and this page fills in.
          </Callout>
        )}
        {o?.configured && o.lastRun?.status === 'failed' && <Callout tone="red" icon="!">The last sync with Meta failed: {o.lastRun.error}</Callout>}
        {o && !o.account.indiaDays && (
          <Callout tone="amber" icon="!">The Meta ad account uses the {o.account.timezoneName} time zone, so its days do not line up exactly with India days used elsewhere in the admin.</Callout>
        )}
        {error && !o && <Callout tone="red">Could not load Meta ad costs. <button className="adm-mc-btn" onClick={() => { void mutate(); }}>Retry</button></Callout>}

        {/* Always the same three, whatever period is picked below. */}
        <div className="adm-mc-glance" aria-label="Spend at a glance">
          {([['Spent today', o?.quick.today], ['Spent yesterday', o?.quick.yesterday], ['Spent since the ads started', o?.quick.allTime]] as const).map(([label, b], i) => (
            <div key={label} className={`adm-mc-glance-item${i === 2 ? '' : ' light'}`}>
              <div className="adm-mc-glance-label">{label}</div>
              <div className="adm-mc-glance-value">{b ? rupees(b.spend) : '—'}</div>
              <div className="adm-mc-glance-foot">
                {b ? <>{count(b.installs)} installs · {b.cpi == null ? 'no installs' : `${rupees(b.cpi)} each`} · {rupees(b.spendWithGst)} with GST</> : ' '}
              </div>
            </div>
          ))}
        </div>

        <div className="adm-mc-filters" role="group" aria-label="Period for everything below">
          <DateRangeFilter value={{ preset: f.period, from: f.from, to: f.to }} presets={QUICK_PERIODS} defaultPreset={DEFAULT_META_FILTERS.period}
            today={o?.window.today} rangeOf={rangeOf} ariaLabel="Period for everything below"
            onChange={(v) => setF({ period: v.preset as MetaPeriod, from: v.from, to: v.to })} />
          {o && <span className="adm-mc-window">Showing {windowText(o.window)}, India days</span>}
        </div>

        {o && t && <div className="adm-mc-headline">{headline(o)}</div>}

        <div className="adm-mc-kpis">
          <Kpi label="Amount spent" value={t ? rupees(t.spend) : '—'} sub={t ? `${rupees(t.spendWithGst)} with ${o?.gstPercent}% GST` : undefined}
            foot={o?.previous ? `Before: ${rupees(o.previous.spend)}` : 'What Meta charged for the ads.'}>
            <ChangeLine c={o?.change?.spend} lowerIsBetter />
          </Kpi>
          <Kpi label="Installs (Meta's count)" value={t ? count(t.installs) : '—'}
            foot={!o ? undefined : `${o.previous ? `Before: ${count(o.previous.installs)} · ` : ''}${ourCountFoot({ ours: o.tally.installs.ourReported, estimated: o.tally.installs.ourEstimated })}`}>
            <ChangeLine c={o?.change?.installs} />
          </Kpi>
          <Kpi label="Cost per install" value={t ? rupees(t.cpi) : '—'} off={!!t && t.cpi == null}
            foot={o?.previous?.cpi != null ? `Before: ${rupees(o.previous.cpi)} · lower is better` : 'Amount spent ÷ installs. Lower is better.'}>
            <ChangeLine c={o?.change?.cpi} lowerIsBetter />
          </Kpi>
          <Kpi label="Cost per new customer" value={o ? rupees(o.customers.costPerNew) : '—'} off={!!o && o.customers.costPerNew == null}
            sub={o ? `${count(o.customers.newInPeriod)} new customers` : undefined}
            foot="Amount spent ÷ every new customer in these days (all sources, not only ads: Meta cannot say which person came from an ad)." />
          <Kpi label="Impressions" value={t ? count(t.impressions) : '—'} sub={t ? `${rupees(t.cpm)} per 1,000 views` : undefined} foot="How many times the ads were shown." />
          <Kpi label="People reached" value={t?.reachAvailable ? count(t.reach) : 'Not for custom dates'} off={!!t && !t.reachAvailable}
            sub={t?.reachAvailable && t.frequency != null ? `Each saw the ads ${times(t.frequency)} on average` : undefined} foot={reachNote} />
          <Kpi label="Clicks" value={t ? count(t.clicks) : '—'} sub={t ? `${rate(t.ctr)} of views were clicked` : undefined} foot={t ? `${count(t.linkClicks)} of them opened the store link.` : undefined} />
          <Kpi label="Cost per click" value={t ? rupees(t.cpc) : '—'} off={!!t && t.cpc == null} foot="Amount spent ÷ clicks." />
        </div>

        <Card title={oneDay ? 'The chosen day and the 13 days before it' : o?.series.weekly ? 'Week by week' : 'Day by day'}
          sub="Pick what the bars show. Hover a bar for that day's full numbers.">
          {o ? (
            <MetaDailyChart points={o.series.points} from={o.series.from} to={o.series.to} weekly={o.series.weekly}
              highlight={oneDay ? { from: o.window.from, to: o.window.to } : null} />
          ) : <div className="adm-mc-empty">Loading…</div>}
        </Card>

        <Card title="Campaigns" sub="Every campaign in the ad account, biggest spend first. Status and budget are as they are now in Meta; the numbers are for the period. Click a campaign to see its ad sets and ads.">
          {o ? <MetaCampaigns campaigns={o.campaigns} query={query} total={o.totals} /> : <div className="adm-mc-empty">Loading…</div>}
        </Card>

        <Card title="Who saw the ads" sub="The same spend, split by age and gender, region, where the ad showed, and device.">
          {o ? <MetaBreakdowns query={query} campaigns={o.campaigns} /> : <div className="adm-mc-empty">Loading…</div>}
        </Card>

        {o && (
          <Card title="Do the numbers add up?" sub="Checks against Meta's own totals and against App Downloads, for the same days.">
            <div className="adm-mc-tally">
              <div className="adm-mc-check">
                <h4>
                  <span className={`badge tone-${o.tally.spend.matches === true ? 'green' : o.tally.spend.matches === false ? 'amber' : 'grey'}`}>
                    {o.tally.spend.matches === true ? 'Matches' : o.tally.spend.matches === false ? 'Differs' : 'Not checked yet'}
                  </span>
                  Spend since the ads started
                </h4>
                <dl>
                  <dt>Meta&apos;s total for the account</dt><dd>{rupees(o.tally.spend.metaLifetime)}</dd>
                  <dt>Days stored here, added up</dt><dd>{rupees(o.tally.spend.stored)}</dd>
                </dl>
                <p>{o.tally.spend.matches === false
                  ? `A gap of ${rupees(o.tally.spend.gap)} that today's late billing does not explain. Press Sync now; if it stays, the days on this page are missing some spend.`
                  : o.tally.spend.matches === true
                    ? (o.tally.spend.notBilledYet ? `Every rupee is here. Meta's total does not include ${rupees(o.tally.spend.notBilledYet)} of today's spend yet: Meta adds today's spend to its account total later.` : 'Every rupee Meta charged is in the days on this page.')
                    : 'Shown after the first sync.'}</p>
              </div>
              <div className="adm-mc-check">
                <h4><span className="badge tone-teal">Two counts</span>Installs in {windowText(o.window)}</h4>
                <MetaTwoCounts counts={{ meta: o.tally.installs.meta, ours: o.tally.installs.ourReported, estimated: o.tally.installs.ourEstimated }} />
                <p>App Downloads shows the same two numbers for any period, and lists our installs one by one.</p>
              </div>
              <div className="adm-mc-check">
                <h4><span className={`badge tone-${o.account.indiaDays ? 'green' : 'amber'}`}>{o.account.indiaDays ? 'Same days' : 'Different days'}</span>Days and time zone</h4>
                <dl>
                  <dt>Ad account time zone</dt><dd>{o.account.timezoneName ?? 'Not read yet'}</dd>
                  <dt>Currency</dt><dd>{o.account.currency ?? '—'}</dd>
                  <dt>First day with spend</dt><dd>{o.firstDay ? dayText(o.firstDay) : '—'}</dd>
                </dl>
                <p>{o.account.indiaDays ? 'Meta\'s days are India days, the same days as the rest of the admin.' : 'Meta\'s days follow the account time zone, not India time.'} Meta keeps crediting late installs to past days for a few weeks, so the last 28 days are read again every night.</p>
              </div>
            </div>
          </Card>
        )}

        <Card>
          <details className="adm-mc-glossary">
            <summary>What the words mean</summary>
            <dl>
              <dt>Amount spent</dt><dd>What Meta charged for showing the ads, without GST.</dd>
              <dt>Install (Meta&apos;s count)</dt><dd>Meta credits an install to an ad when the person installed within 1 day of tapping, viewing or engaging with it (the account&apos;s setting). This is the number in Ads Manager.</dd>
              <dt>We recorded from Meta ads (Google Play)</dt><dd>Our own count on App Downloads: every install Google Play said came from a Meta ad, even days later. Usually higher than Meta&apos;s count.</dd>
              <dt>Cost per install</dt><dd>Amount spent ÷ installs. The main number for app-install ads: lower is better.</dd>
              <dt>Impressions</dt><dd>How many times an ad was shown. One person can see it many times.</dd>
              <dt>People reached</dt><dd>How many different people saw the ads at least once.</dd>
              <dt>Cost per 1,000 views (CPM)</dt><dd>Amount spent ÷ impressions × 1,000.</dd>
              <dt>Click rate (CTR)</dt><dd>Clicks ÷ impressions: how often a view turned into a tap.</dd>
              <dt>Ad set and ad</dt><dd>A campaign holds ad sets (who sees it and the budget), and each ad set holds the ads (the picture or video).</dd>
            </dl>
          </details>
        </Card>
      </div>
    </div>
  );
}
