'use client';
// App Downloads: how many people installed the app, when, and where they came from.
// One set of filters (period, phone, source) drives every number, the graph and the list. Numbers are counted by the
// server for the whole period in India days (GET /api/admin/installs/overview); nothing on this page counts rows itself.
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Card, Select, FilterChips, Pagination, TableSkeleton, Callout } from '@/components/ui';
import { num, dateTimeStr, timeAgo } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { DS } from '@/lib/palette';
import { STAGES, stageLabel } from '@/components/journey';
import AppBuilds from '@/components/AppBuilds';
import InstallsTable from '@/components/installs/InstallsTable';
import DownloadsChart from '@/components/installs/DownloadsChart';
import MetaTwoCounts from '@/components/costs/MetaTwoCounts';
import { platformLabel, type InstallRow } from '@/lib/installs';
import {
  PERIOD_OPTIONS, PLATFORM_OPTIONS, SOURCE_OPTIONS, DEFAULT_FILTERS, customRangeProblem, filtersChanged, downloadsQuery, windowText,
  previousLabel, changeFromPrevious, SIGN_IN_LABEL, shareText, perDayText, signInRateText, barWidth, sourceColor, busiest, unitNoun, listSummary, installsTitle,
  AD_LEVEL_OPTIONS, adLevelRows, adBreakdownNotes, adLineText,
  type DownloadFilters, type DownloadsOverview, type DownloadListRow, type SourceKey, type AdLevel,
} from '@/lib/downloads';
import '@/components/installs/downloads.css';

const PAGE_SIZE = 20;
const STAGE_OPTIONS = [{ value: '', label: 'Any stage' }, ...STAGES.map((s) => ({ value: s.key, label: s.label }))];
const ARROW = { up: '▲', down: '▼', same: '•', new: '•', none: '' } as const;
type Tab = 'all' | 'people';

function Kpi({ label, value, share, foot, children, off }: { label: string; value: string; share?: string; foot?: string | null; children?: React.ReactNode; off?: boolean }) {
  return (
    <div className={`adm-dl-kpi${off ? ' is-off' : ''}`}>
      <div className="adm-dl-kpi-label">{label}</div>
      <div className="adm-dl-kpi-value">{value}{share && <span className="adm-dl-kpi-share">{share}</span>}</div>
      {children}
      {foot && <div className="adm-dl-kpi-foot">{foot}</div>}
    </div>
  );
}

export default function DownloadsPage() {
  const [f, setF] = useState<DownloadFilters>(DEFAULT_FILTERS);
  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState(1);
  const [peoplePage, setPeoplePage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const search = useDebounced(searchText, 300);
  const [stage, setStage] = useState('');
  const [followUp, setFollowUp] = useState(false);
  const [adLevel, setAdLevel] = useState<AdLevel>('campaign');

  const change = (patch: Partial<DownloadFilters>) => { setF((cur) => ({ ...cur, ...patch })); setPage(1); setPeoplePage(1); };
  useEffect(() => { setPeoplePage(1); }, [search]);

  const problem = customRangeProblem(f);
  const swr = { keepPreviousData: true, refreshInterval: 60_000 };
  const overview = useSWR(problem ? null : `/api/admin/installs/overview?${downloadsQuery(f)}`, swrFetcher, swr);
  const list = useSWR(problem || tab !== 'all' ? null : `/api/admin/installs/list?${downloadsQuery(f, { page, pageSize: PAGE_SIZE })}`, swrFetcher, swr);
  // The people list ignores the Source filter: it is the installs we can tie to a person, whatever brought them.
  const people = useSWR(
    problem ? null : `/api/admin/installs?${downloadsQuery(f, { linked: true, page: peoplePage, pageSize: PAGE_SIZE, search: search.trim(), stage, followUp }, false)}`,
    swrFetcher, swr,
  );

  const o = overview.data?.data as DownloadsOverview | undefined;
  const t = o?.totals;
  const w = o?.window;
  const listRows = (list.data?.data as { rows?: DownloadListRow[] } | undefined)?.rows ?? [];
  const listPg = list.data?.pagination;
  const peopleRows = (people.data?.data as { rows?: InstallRow[] } | undefined)?.rows ?? [];
  const peoplePg = people.data?.pagination;
  const peopleFiltered = !!(search.trim() || stage || followUp);

  const delta = t && w ? changeFromPrevious(t.installs, t.previous, previousLabel(w)) : null;
  const topAds = (o?.sources ?? []).filter((s) => s.group === 'ads' && s.key !== 'estimated').slice(0, 3);
  const maxSource = Math.max(0, ...(o?.sources ?? []).map((s) => s.count));
  const sourceTotal = (o?.sources ?? []).reduce((n, s) => n + s.count, 0);
  const peak = o && w ? busiest(o.series, w.unit) : null;
  const phones = t ? t.android + t.ios : 0;
  const ads = o?.ads && o.ads.total > 0 ? o.ads : null;
  const adRows = ads ? adLevelRows(ads, adLevel) : [];
  const adMax = Math.max(0, ...adRows.map((r) => r.count));
  const adNotes = ads ? adBreakdownNotes(ads) : [];

  return (
    <div className="page">
      <div className="adm-dl">
        <div className="adm-dl-head">
          <div>
            <h1 className="page-title">App Downloads</h1>
            <p className="page-sub">
              How many people installed the app, when, and where they came from.
              {w && <> Showing <b>{windowText(w)}</b>, India time.</>}
            </p>
          </div>
        </div>

        <div className="adm-dl-filters" role="group" aria-label="Filters for the whole page">
          <FilterChips options={PERIOD_OPTIONS} value={f.period} onChange={(period) => change({ period })} />
          <span className="adm-dl-filters-sep" aria-hidden="true" />
          <div className="adm-dl-seg" role="group" aria-label="Phone">
            {PLATFORM_OPTIONS.map((p) => (
              <button key={p.key || 'all'} type="button" aria-pressed={f.platform === p.key} onClick={() => change({ platform: p.key })}>{p.label}</button>
            ))}
          </div>
          <div className="adm-dl-source" role="group" aria-label="Source">
            <Select value={f.source} onChange={(source) => change({ source })} options={SOURCE_OPTIONS} />
          </div>
          {filtersChanged(f) && <button type="button" className="adm-dl-reset" onClick={() => change(DEFAULT_FILTERS)}>Reset filters</button>}
          {f.period === 'custom' && (
            <div className="adm-dl-dates">
              <label>From <input type="date" className="input" value={f.from} max={f.to || undefined} onChange={(e) => change({ from: e.target.value })} /></label>
              <label>To <input type="date" className="input" value={f.to} min={f.from || undefined} onChange={(e) => change({ to: e.target.value })} /></label>
              {problem && <span className="adm-dl-err" role="alert">{problem}</span>}
            </div>
          )}
        </div>

        {overview.error && !o && (
          <Callout tone="red">Could not load the installs. <button className="adm-dl-retry" onClick={() => { void overview.mutate(); }}>Retry</button></Callout>
        )}

        <div className="adm-dl-kpis">
          <Kpi label={installsTitle(f.source)} value={t ? num(t.installs) : '-'} foot={t && w ? perDayText(t.installs, w.days) : null}>
            {delta && delta.direction !== 'none' && (
              <div className={`adm-dl-change ${delta.direction}`}><span aria-hidden="true">{ARROW[delta.direction]}</span>{delta.text}</div>
            )}
          </Kpi>
          <Kpi
            label="From ads" value={t ? num(t.ads) : '-'} share={t && t.installs > 0 ? `${shareText(t.ads, t.installs)} of installs` : undefined}
            foot={!t ? null : t.ads === 0 ? 'Google Play named no ad for these installs' : !f.source && topAds.length ? topAds.map((s) => `${s.label.replace(' ads', '')} ${num(s.count)}`).join(' · ') : 'The ad was named by Google Play'}
          />
          <Kpi
            label="Direct installs" value={t ? num(t.organic) : '-'} share={t && t.installs > 0 ? `${shareText(t.organic, t.installs)} of installs` : undefined}
            foot={!t ? null : `No ad and no link was named${t.links > 0 ? ` · ${num(t.links)} more came from our own links` : ''}`}
          />
          <Kpi
            label={SIGN_IN_LABEL} off={!!t && t.signIns === null}
            value={!t ? '-' : t.signIns === null ? 'Not shown' : num(t.signIns)}
            foot={!t ? null : t.signIns === null ? 'We cannot tell which source a new user came from. Choose All sources to see it.' : signInRateText(t.signIns, t.installs) ?? 'Signed in on the app for the first time'}
          />
        </div>

        {o?.metaCompare && (
          <Card title="Installs from Meta ads: two counts" sub="Ads Manager and this page count Meta installs differently. Both are right; they answer different questions.">
            <MetaTwoCounts counts={o.metaCompare} />
          </Card>
        )}

        <div className="adm-dl-main">
          <Card
            title={`Installs per ${w ? unitNoun(w.unit) : 'day'}`}
            sub={!o ? undefined : peak ? `Busiest: ${peak.label} with ${num(peak.count)} installs. Hover a bar for the split; click a name to hide it.` : 'Each bar is split by where the install came from.'}
          >
            {o && w ? <DownloadsChart series={o.series} unit={w.unit} today={w.today} /> : overview.error ? <div className="adm-dl-empty">Not available.</div> : <TableSkeleton rows={7} cols={1} />}
            {t && (t.estimated > 0 || t.signIns !== null) && (
              <div className="adm-dl-note">
                {t.estimated > 0 && (
                  <p>
                    <b>{num(t.estimated)} of these installs are estimates.</b> From 18 to 26 Nov 2026 the app could not report installs that came
                    from ads, so they were worked out from sign-ins and added back as &quot;Meta ads (estimated)&quot;.
                  </p>
                )}
                {t.signIns !== null && (
                  <p>
                    <b>Dashed line ({SIGN_IN_LABEL.toLowerCase()}):</b> people who signed in on the app for the first time. An install is not tied to a person, so these are
                    the period&apos;s sign-ins beside the period&apos;s installs, not the same people one by one.
                  </p>
                )}
              </div>
            )}
          </Card>

          <Card title="Where installs came from" sub="Click a source to filter the whole page.">
            {!o ? (overview.error ? <div className="adm-dl-empty">Not available.</div> : <TableSkeleton rows={5} cols={1} />) : o.sources.length === 0 ? (
              <div className="adm-dl-empty">No installs in this period.</div>
            ) : (
              <div className="adm-dl-sources">
                {o.sources.map((s) => (
                  <button
                    key={s.key} type="button" className="adm-dl-src" aria-pressed={f.source === s.key}
                    onClick={() => change({ source: f.source === s.key ? '' : s.key })}
                    title={f.source === s.key ? 'Click to show every source again' : `Show only ${s.label}`}
                  >
                    <span className="adm-dl-dot" style={{ background: sourceColor(s.key as SourceKey) }} />
                    <span className="adm-dl-src-name">{s.label}</span>
                    <span className="adm-dl-src-num">{num(s.count)}<span>{shareText(s.count, sourceTotal)}</span></span>
                    <span className="adm-dl-src-track"><span style={{ width: `${barWidth(s.count, maxSource)}%`, background: sourceColor(s.key as SourceKey) }} /></span>
                  </button>
                ))}
              </div>
            )}
            {t && phones > 0 && (
              <div className="adm-dl-phones">
                <h4>Phones</h4>
                <div className="adm-dl-split" aria-hidden="true">
                  <span style={{ width: `${(t.android / phones) * 100}%`, background: DS.teal600 }} />
                  <span style={{ width: `${(t.ios / phones) * 100}%`, background: DS.tealBright }} />
                </div>
                <div className="adm-dl-split-keys">
                  <span><span className="adm-dl-dot" style={{ background: DS.teal600 }} />Android <b>{num(t.android)}</b> {shareText(t.android, phones)}</span>
                  <span><span className="adm-dl-dot" style={{ background: DS.tealBright }} />iPhone <b>{num(t.ios)}</b> {shareText(t.ios, phones)}</span>
                </div>
              </div>
            )}
          </Card>
        </div>

        {ads && (
          <Card
            title="Meta ad installs by campaign"
            sub={ads.decoded > 0
              ? `${num(ads.decoded)} of ${num(ads.total)} Meta ad installs in this period name their campaign.`
              : `${num(ads.total)} Meta ad installs in this period. None names its campaign yet.`}
            right={ads.decoded > 0 ? (
              <div className="adm-dl-seg" role="group" aria-label="Show installs by">
                {AD_LEVEL_OPTIONS.map((l) => (
                  <button key={l.key} type="button" aria-pressed={adLevel === l.key} onClick={() => setAdLevel(l.key)}>{l.label}</button>
                ))}
              </div>
            ) : undefined}
          >
            {adRows.length > 0 && (
              <div className="adm-dl-ads">
                {adRows.map((r) => (
                  <div key={r.key} className="adm-dl-ad">
                    <div className="adm-dl-ad-name">
                      <span title={r.name}>{r.name}</span>
                      {r.within && <small title={r.within}>{r.within}</small>}
                    </div>
                    <span className="adm-dl-src-track"><span style={{ width: `${barWidth(r.count, adMax)}%`, background: DS.teal600 }} /></span>
                    <span className="adm-dl-src-num">{num(r.count)}<span>{shareText(r.count, ads.decoded)}</span></span>
                  </div>
                ))}
              </div>
            )}
            {adNotes.length > 0 && (
              <div className="adm-dl-note" style={adRows.length ? undefined : { marginTop: 0 }}>
                {adNotes.map((n) => <p key={n}>{n}</p>)}
              </div>
            )}
          </Card>
        )}

        <Card>
          <div className="adm-dl-tabs" role="tablist" aria-label="Installs">
            <button type="button" role="tab" aria-selected={tab === 'all'} className={`tab-item${tab === 'all' ? ' active' : ''}`} onClick={() => setTab('all')}>
              All installs{t && <span className="tab-count">{num(t.installs)}</span>}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'people'} className={`tab-item${tab === 'people' ? ' active' : ''}`} onClick={() => setTab('people')}>
              Installs from our links{peoplePg && !peopleFiltered && <span className="tab-count">{num(peoplePg.total)}</span>}
            </button>
          </div>

          {tab === 'all' ? (
            problem ? <div className="empty-state"><p>{problem}</p></div>
              : list.error && !list.data ? (
                <div className="empty-state" role="alert">
                  <h3>Could not load the list</h3>
                  <button type="button" className="btn" onClick={() => { void list.mutate(); }}>Retry</button>
                </div>
              ) : !list.data ? <div aria-busy="true"><TableSkeleton rows={8} cols={4} /></div>
                : listRows.length === 0 ? <div className="empty-state"><h3>No installs match these filters.</h3><p>Try a longer period or another source.</p></div>
                  : (
                    <>
                      <p className="adm-dl-count" aria-live="polite">{listSummary(listPg?.total ?? listRows.length, f.source)}, newest first.</p>
                      <div className="table-wrap">
                        <table className="adm-dl-list">
                          <thead>
                            <tr><th scope="col">Installed</th><th scope="col">Phone</th><th scope="col">Source</th><th scope="col">How we know</th></tr>
                          </thead>
                          <tbody>
                            {listRows.map((r) => (
                              <tr key={r.id}>
                                <td className="when"><div>{dateTimeStr(r.installedAt)}</div><div className="sub">{timeAgo(r.installedAt)}</div></td>
                                <td>{platformLabel(r.platform)}</td>
                                <td>
                                  <span className="adm-dl-pill"><span className="adm-dl-dot" style={{ background: sourceColor(r.source) }} />{r.sourceLabel}</span>
                                  {r.campaign && <div className="sub">Campaign: {r.campaign}</div>}
                                  {adLineText(r.ad) && <div className="sub">{adLineText(r.ad)}</div>}
                                </td>
                                <td className="muted">{r.evidence}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {listPg && <Pagination page={listPg.page} totalPages={listPg.totalPages} onPage={setPage} />}
                    </>
                  )
          ) : (
            <>
              <p className="adm-dl-count">
                Installs that came through a link we sent to one person, so we know who it is and can follow up. Every other install is anonymous.
              </p>
              <div className="adm-dl-tools">
                <input type="search" className="input" value={searchText} placeholder="Search by name or mobile" aria-label="Search by name or mobile" autoComplete="off" onChange={(e) => setSearchText(e.target.value)} />
                <div className="adm-dl-stage" role="group" aria-label="Stage">
                  <Select value={stage} onChange={(v) => { setStage(v); setPeoplePage(1); }} options={STAGE_OPTIONS} />
                </div>
                <label className="adm-inst-check">
                  <input type="checkbox" checked={followUp} onChange={(e) => { setFollowUp(e.target.checked); setPeoplePage(1); }} />
                  Only people who have not moved on yet
                </label>
              </div>
              {people.error && !people.data ? (
                <div className="empty-state" role="alert">
                  <h3>Could not load the list</h3>
                  <button type="button" className="btn" onClick={() => { void people.mutate(); }}>Retry</button>
                </div>
              ) : !people.data ? <div aria-busy="true"><TableSkeleton rows={6} cols={6} /></div>
                : peopleRows.length === 0 ? (
                  <div className="empty-state">
                    <h3>{peopleFiltered ? 'Nobody matches these filters.' : 'No install in this period came from one of our links.'}</h3>
                    <p>{peopleFiltered ? 'Remove a filter or choose a longer period.' : 'Only an install from a link we sent to one person carries a name.'}</p>
                  </div>
                ) : (
                  <>
                    <InstallsTable rows={peopleRows} stageName={stageLabel} onChanged={() => { void people.mutate(); }} />
                    {peoplePg && <Pagination page={peoplePg.page} totalPages={peoplePg.totalPages} onPage={setPeoplePage} />}
                  </>
                )}
            </>
          )}
        </Card>

        <details className="so-guide adm-dl-share">
          <summary>Share the app: download links and link generator</summary>
          <div><AppBuilds /></div>
        </details>
      </div>
    </div>
  );
}
