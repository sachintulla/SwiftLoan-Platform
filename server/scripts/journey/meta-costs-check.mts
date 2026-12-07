// Cost analysis → Meta ads, end to end: the REAL sync job and admin routes, a THROWAWAY database and a FAKE Meta Graph API
// on localhost that serves a small ad account (2 campaigns that spent, 1 that never did, 4 ads, 10 days). Nothing reaches Meta.
// Run with: cd server && bash scripts/journey/run-meta-costs.sh
import http from 'node:http';
import type net from 'node:net';

(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;
  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };
  const close = (a: number, b: number) => Math.abs(a - b) < 0.005;

  // ── today in India, and the 10 days the fake account has run
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const DAYS = Array.from({ length: 10 }, (_, i) => addDays(today, i - 9));
  const START = DAYS[0];

  // ── the fake ad account
  const ADS = [
    { campaign: '100', campaignName: 'SL_PAN_IN_CPI_C2', adset: '110', adsetName: 'PAN set', ad: '111', adName: 'PAN video' },
    { campaign: '100', campaignName: 'SL_PAN_IN_CPI_C2', adset: '110', adsetName: 'PAN set', ad: '112', adName: 'PAN image' },
    { campaign: '200', campaignName: 'SL_IN_HSM_CPI_C1', adset: '210', adsetName: 'HSM set', ad: '211', adName: 'HSM video' },
    { campaign: '200', campaignName: 'SL_IN_HSM_CPI_C1', adset: '210', adsetName: 'HSM set', ad: '212', adName: 'HSM image' },
  ];
  // Spend per ad per day: a number with paise-level decimals, different for each ad and day. `bump` changes today's (a re-sync must REPLACE it).
  let bump = 0;
  const spendOf = (adIdx: number, dayIdx: number) => Math.round((100 + adIdx * 37.13 + dayIdx * 11.07 + (dayIdx === 9 ? bump : 0)) * 100) / 100;
  const installsOfAd = (adIdx: number, dayIdx: number) => 5 + adIdx + (dayIdx % 3);
  const imprOf = (adIdx: number, dayIdx: number) => 4000 + adIdx * 500 + dayIdx * 10;
  const clicksOf = (adIdx: number, dayIdx: number) => 60 + adIdx * 3 + dayIdx;
  const sum = (f: (a: number, d: number) => number, days = DAYS.map((_, i) => i), ads = ADS.map((_, i) => i)) =>
    Math.round(days.reduce((s, d) => s + ads.reduce((t, a) => t + f(a, d), 0), 0) * 100) / 100;

  const urls: string[] = [];
  let authOk = true;
  let failNextInsightsWith: number | null = null;
  let tokenBroken = false;
  const meta = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    urls.push(req.url ?? '');
    if (req.headers.authorization !== 'Bearer test-token') authOk = false;
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    if (tokenBroken) return send(400, { error: { message: 'Error validating access token', code: 190 } });
    const path = u.pathname.replace(/^\/v23\.0\//, '');
    const usage = { 'x-business-use-case-usage': JSON.stringify({ '1045135878411956': [{ call_count: 3, total_cputime: 2, total_time: 2 }] }) };
    if (path === 'act_1045135878411956') {
      const lifetime = sum(spendOf);
      return send(200, { name: 'swift loan (INR)', currency: 'INR', timezone_name: 'Asia/Kolkata', account_status: 1, amount_spent: String(Math.round(lifetime * 100)) }, usage);
    }
    if (path.endsWith('/campaigns')) return send(200, { data: [
      { id: '100', name: 'SL_PAN_IN_CPI_C2', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '150000', objective: 'OUTCOME_APP_PROMOTION', created_time: `${START}T10:00:00+0530` },
      { id: '200', name: 'SL_IN_HSM_CPI_C1', status: 'PAUSED', effective_status: 'PAUSED', daily_budget: '100000', created_time: `${START}T10:00:00+0530` },
      { id: '300', name: 'SL_PAN_IN_CPI_C1', status: 'PAUSED', effective_status: 'PAUSED', daily_budget: '50000', created_time: `${START}T10:00:00+0530` },
    ] }, usage);
    if (path.endsWith('/adsets')) return send(200, { data: [
      { id: '110', name: 'PAN set', campaign_id: '100', effective_status: 'ACTIVE', optimization_goal: 'APP_INSTALLS' },
      { id: '210', name: 'HSM set', campaign_id: '200', effective_status: 'CAMPAIGN_PAUSED' },
    ] }, usage);
    if (path.endsWith('/ads')) {
      // Two pages, to prove the cursor is followed.
      const all = ADS.map((a) => ({ id: a.ad, name: a.adName, campaign_id: a.campaign, adset_id: a.adset, effective_status: a.campaign === '100' ? 'ACTIVE' : 'CAMPAIGN_PAUSED' }));
      if (u.searchParams.get('after') === 'p2') return send(200, { data: all.slice(2) }, usage);
      return send(200, { data: all.slice(0, 2), paging: { cursors: { after: 'p2' }, next: 'https://graph.example/next?access_token=SHOULD-NOT-BE-USED' } }, usage);
    }
    if (path.endsWith('/insights')) {
      if (failNextInsightsWith != null) {
        const code = failNextInsightsWith; failNextInsightsWith = null;
        return send(400, { error: { message: 'User request limit reached', code } }, usage);
      }
      const tr = JSON.parse(u.searchParams.get('time_range') ?? '{}') as { since: string; until: string };
      const level = u.searchParams.get('level');
      const breakdowns = u.searchParams.get('breakdowns');
      const dayIdx = DAYS.map((d, i) => (d >= tr.since && d <= tr.until ? i : -1)).filter((i) => i >= 0);
      if (level === 'account' || level === 'campaign') {
        const groups = level === 'account' ? [ADS.map((_, i) => i)] : [[0, 1], [2, 3]];
        return send(200, { data: dayIdx.length ? groups.map((g, gi) => ({
          campaign_id: level === 'campaign' ? ['100', '200'][gi] : undefined,
          reach: String(Math.round(sum(imprOf, dayIdx, g) * 0.6)), impressions: String(sum(imprOf, dayIdx, g)), frequency: '1.66',
        })) : [] }, usage);
      }
      const rows: Record<string, unknown>[] = [];
      for (const d of dayIdx) {
        if (level === 'ad') {
          ADS.forEach((a, ai) => rows.push({
            date_start: DAYS[d], date_stop: DAYS[d], campaign_id: a.campaign, campaign_name: a.campaignName, adset_id: a.adset, adset_name: a.adsetName,
            ad_id: a.ad, ad_name: a.adName, spend: spendOf(ai, d).toFixed(2), impressions: String(imprOf(ai, d)), clicks: String(clicksOf(ai, d)),
            inline_link_clicks: String(clicksOf(ai, d) - 5),
            actions: [{ action_type: 'omni_app_install', value: String(installsOfAd(ai, d) + 1) }, { action_type: 'mobile_app_install', value: String(installsOfAd(ai, d)) }],
          }));
        } else {
          // level=adset with a breakdown: split each ad set's day 70/30 over two values.
          for (const [adset, campaign, ads] of [['110', '100', [0, 1]], ['210', '200', [2, 3]]] as const) {
            const s = ads.reduce((t, ai) => t + spendOf(ai, d), 0);
            const i = ads.reduce((t, ai) => t + installsOfAd(ai, d), 0);
            const split = (k: number) => ({ spend: (Math.round(s * k * 100) / 100), installs: Math.round(i * k) });
            const a = split(0.7);
            const b = { spend: Math.round((s - a.spend) * 100) / 100, installs: i - a.installs };
            const keys: Record<string, [Record<string, string>, Record<string, string>]> = {
              'age,gender': [{ age: '25-34', gender: 'male' }, { age: '18-24', gender: 'female' }],
              region: [{ region: 'Telangana' }, { region: 'Andhra Pradesh' }],
              'publisher_platform,platform_position': [{ publisher_platform: 'instagram', platform_position: 'instagram_reels' }, { publisher_platform: 'facebook', platform_position: 'feed' }],
              impression_device: [{ impression_device: 'android_smartphone' }, { impression_device: 'iphone' }],
            };
            const [k1, k2] = keys[breakdowns ?? ''] ?? [{}, {}];
            rows.push({ date_start: DAYS[d], campaign_id: campaign, adset_id: adset, ...k1, spend: a.spend.toFixed(2), impressions: '100', clicks: '5', actions: [{ action_type: 'mobile_app_install', value: String(a.installs) }] });
            rows.push({ date_start: DAYS[d], campaign_id: campaign, adset_id: adset, ...k2, spend: b.spend.toFixed(2), impressions: '50', clicks: '2', actions: [{ action_type: 'mobile_app_install', value: String(b.installs) }] });
          }
        }
      }
      // Pages of 10, to prove paging of Insights.
      const page = Number(u.searchParams.get('after') ?? '0');
      const slice = rows.slice(page, page + 10);
      return send(200, { data: slice, ...(page + 10 < rows.length ? { paging: { cursors: { after: String(page + 10) }, next: 'x' } } : {}) }, usage);
    }
    return send(404, { error: { message: `unknown path ${path}`, code: 803 } });
  });
  await new Promise<void>((r) => meta.listen(0, '127.0.0.1', () => r()));
  const metaBase = `http://127.0.0.1:${(meta.address() as net.AddressInfo).port}`;

  // empty, not deleted: server/.env may hold a real token, and dotenv refills a key that is missing (never one that is set)
  process.env.META_ADS_TOKEN = '';
  process.env.META_GRAPH_BASE_URL = metaBase;
  process.env.META_GRAPH_VERSION = 'v23.0';

  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAdminAccess } = await import(`${SRC}/lib/adminJwt.js`);
  const { refreshTimings } = await import(`${SRC}/lib/timingsStore.js`);
  const sync = await import(`${SRC}/lib/metaAdsSync.js`);
  const read = await import(`${SRC}/lib/metaAdsRead.js`);
  await refreshTimings();
  sync.__setMetaWait(async () => undefined);

  const api = http.createServer(createApp());
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}`;
  const admin = await prisma.adminUser.create({ data: { email: 'viewer@swiftloan.ai', passwordHash: 'x', name: 'Any Admin', role: 'admin' } });
  const tok = signAdminAccess({ sub: admin.id, email: admin.email, role: 'admin' });
  const get = async (p: string, t: string | null = tok) => {
    const started = Date.now();
    const r = await fetch(base + p, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
    return { status: r.status, ms: Date.now() - started, body: (await r.json().catch(() => null)) as any };
  };
  const post = async (p: string) => {
    const r = await fetch(base + p, { method: 'POST', headers: { Authorization: `Bearer ${tok}` } });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  // ── 1. before Meta is connected
  check('every endpoint needs a signed-in admin', (await get('/api/admin/costs/meta/overview?period=7d', null)).status === 401);
  let o = await get('/api/admin/costs/meta/overview?period=7d');
  check('the page loads before Meta is connected, and says so', o.status === 200 && o.body.data.configured === false && o.body.data.totals.spend === 0, JSON.stringify(o.body?.data?.configured));
  check('"Sync now" explains that the token is missing', (await post('/api/admin/costs/meta/sync')).status === 409);
  check('the job does nothing without a token', (await sync.runMetaSync()).status === 'skipped');

  // ── 2. first sync = backfill from the account's first day, through a rate limit
  process.env.META_ADS_TOKEN = 'test-token';
  failNextInsightsWith = 17;
  const first = await sync.runMetaSync({ trigger: 'manual' });
  check('first sync fills everything from the first day (backfill)', first.status === 'ok' && first.kind === 'backfill', JSON.stringify(first));
  check('a "slow down" answer from Meta is retried, not a failure', first.status === 'ok' && failNextInsightsWith === null);
  check('the token only travels in the Authorization header', authOk && !urls.some((x) => /access_token/i.test(x)), urls.find((x) => /access_token/i.test(x)) ?? '');
  const dailyCount = await prisma.metaAdDaily.count();
  check('one row per ad per day (paged answers followed)', dailyCount === ADS.length * DAYS.length, `${dailyCount}`);
  check('all 4 ads were read across two pages', (await prisma.metaAdObject.count({ where: { level: 'ad' } })) === 4);
  const camp = await prisma.metaAdObject.findUnique({ where: { id: '100' } });
  check('budgets are stored in rupees', Number(camp?.dailyBudget) === 1500, String(camp?.dailyBudget));

  // ── 3. the page's numbers equal the fixture to the paisa
  read.__clearMetaReadCache();
  o = await get('/api/admin/costs/meta/overview?period=all');
  const d = o.body.data;
  const totalSpend = sum(spendOf);
  const totalInstalls = sum(installsOfAd);
  check('all-time spend equals what Meta reported, to the paisa', close(d.totals.spend, totalSpend), `${d.totals.spend} vs ${totalSpend}`);
  check('installs are "mobile_app_install", never added to the overlapping omni count', d.totals.installs === totalInstalls, `${d.totals.installs} vs ${totalInstalls}`);
  check('cost per install = spend ÷ installs', close(d.totals.cpi, Math.round((totalSpend / totalInstalls) * 100) / 100), String(d.totals.cpi));
  check('the stored days add up to Meta\'s lifetime spend', d.tally.spend.matches === true, JSON.stringify(d.tally.spend));
  check('today and yesterday are each one day', close(d.quick.today.spend, sum(spendOf, [9])) && close(d.quick.yesterday.spend, sum(spendOf, [8])));
  check('GST is added only to the "with GST" figure', close(d.totals.spendWithGst, Math.round(totalSpend * 1.18 * 100) / 100));
  check('three campaigns listed, the one that never spent last', d.campaigns.length === 3 && d.campaigns[2].id === '300' && d.campaigns[2].spend === 0);
  check('campaign spend adds up to the total', close(d.campaigns.reduce((s: number, c: any) => s + c.spend, 0), totalSpend));
  check('campaign status in plain words', d.campaigns.find((c: any) => c.id === '100').status.label === 'Running' && d.campaigns.find((c: any) => c.id === '200').status.label === 'Off');
  check('reach for a preset period comes from Meta (never added up)', d.totals.reachAvailable === true && d.totals.reach > 0);
  check('days are India days on this account', d.account.indiaDays === true && d.account.timezoneName === 'Asia/Kolkata');

  const w7 = (await get('/api/admin/costs/meta/overview?period=7d')).body.data;
  check('last 7 days = today and the 6 days before', close(w7.totals.spend, sum(spendOf, [3, 4, 5, 6, 7, 8, 9])), `${w7.totals.spend}`);
  check('no comparison with a period the ads only partly ran in', w7.previous === null && w7.change === null);
  const yd = (await get('/api/admin/costs/meta/overview?period=yesterday')).body.data;
  check('yesterday is compared with the day before it', yd.previous && close(yd.previous.spend, sum(spendOf, [7])), `${yd.previous?.spend}`);
  const custom = (await get(`/api/admin/costs/meta/overview?period=custom&from=${DAYS[2]}&to=${DAYS[4]}`)).body.data;
  check('custom dates cover exactly those days', close(custom.totals.spend, sum(spendOf, [2, 3, 4])) && custom.totals.reachAvailable === false);

  // ── 4. ad sets, ads and breakdowns add up
  const c100 = (await get('/api/admin/costs/meta/campaigns/100?period=all')).body.data;
  const adsSum = c100.adsets.flatMap((s: any) => s.ads).reduce((t: number, a: any) => t + a.spend, 0);
  check('a campaign opens into its ad set and ads, which add up to it', c100.adsets.length === 1 && c100.adsets[0].ads.length === 2 && close(adsSum, sum(spendOf, undefined, [0, 1])));
  check('a bad campaign id is refused', (await get('/api/admin/costs/meta/campaigns/abc')).status === 400);
  for (const kind of ['age_gender', 'region', 'placement', 'device']) {
    const b = (await get(`/api/admin/costs/meta/breakdowns?kind=${kind}&period=all`)).body.data;
    check(`breakdown "${kind}" adds up to the total spend`, b.rows.length === 2 && close(b.totalSpend, totalSpend), `${b.totalSpend}`);
  }
  const bd = (await get('/api/admin/costs/meta/breakdowns?kind=placement&period=all&campaignId=200')).body.data;
  check('a breakdown can be narrowed to one campaign', close(bd.totalSpend, sum(spendOf, undefined, [2, 3])));

  // ── 5. re-syncing never double counts, and a changed day is replaced
  bump = 50;
  const again = await sync.runMetaSync({ trigger: 'manual' });
  read.__clearMetaReadCache();
  const after = (await get('/api/admin/costs/meta/overview?period=all')).body.data;
  check('a second sync is a short regular run', again.status === 'ok' && again.kind === 'regular', JSON.stringify(again));
  check('rows are replaced, not added', (await prisma.metaAdDaily.count()) === ADS.length * DAYS.length);
  check('today\'s changed spend replaces the old number', close(after.totals.spend, sum(spendOf)) && close(after.totals.spend, totalSpend + 4 * 50), `${after.totals.spend}`);
  check('the lifetime check still matches after the change', after.tally.spend.matches === true);

  // ── 6. the install tally uses App Downloads' own rule (same window, links excluded)
  const now = new Date();
  await prisma.appDownload.createMany({ data: [
    { platform: 'android', campaignId: 'meta_instagram', source: 'campaign', installedAt: now },
    { platform: 'android', campaignId: 'meta_facebook', source: 'campaign', installedAt: now },
    { platform: 'ios', campaignId: 'meta_instagram', source: 'campaign', installedAt: now },
    { platform: 'android', campaignId: 'meta_instagram', source: 'campaign', clickId: 'c1', installedAt: now },
    { platform: 'android', campaignId: 'meta_ads_estimated', source: 'campaign', installedAt: now },
    { platform: 'android', campaignId: null, source: 'organic', installedAt: now },
  ] as any });
  read.__clearMetaReadCache();
  const t = (await get('/api/admin/costs/meta/overview?period=today')).body.data.tally.installs;
  check('installs we recorded from Meta ads today: 3 (a link install and an organic one are not counted)', t.ourReported === 3 && t.ourEstimated === 1 && t.ourAndroid === 2 && t.ourIos === 1, JSON.stringify(t));

  // ── 6b. App Downloads shows Meta's count beside ours, for the same days and the same installs
  const metaToday = (await get('/api/admin/costs/meta/overview?period=today')).body.data.totals.installs;
  const mc = (await get('/api/admin/installs/overview?period=today')).body.data.metaCompare;
  check('App Downloads: Meta\'s count = the Cost page, ours = Google Play-named Meta installs', mc && mc.meta === metaToday && mc.ours === 3 && mc.estimated === 1, JSON.stringify(mc));
  const mcAndroid = (await get('/api/admin/installs/overview?period=today&platform=android')).body.data.metaCompare;
  check('App Downloads: Android only still compares (Meta reports no iPhone installs)', mcAndroid?.ours === 2, JSON.stringify(mcAndroid));
  const mcIos = (await get('/api/admin/installs/overview?period=today&platform=ios')).body.data.metaCompare;
  const mcOne = (await get('/api/admin/installs/overview?period=today&source=instagram')).body.data.metaCompare;
  check('App Downloads: no comparison when the filters cover only part of the Meta installs', mcIos === null && mcOne === null);
  const dash0 = (await get('/api/admin/costs/meta/dashboard')).body.data;
  check('Dashboard carries our all-time count too', dash0.ourInstalls?.ours === 3 && dash0.ourInstalls?.estimated === 1, JSON.stringify(dash0.ourInstalls));

  // ── 6c. the same ad click claimed again (a reinstall) is counted once
  const { claimInstall } = await import(`${SRC}/lib/referral.js`);
  const playText = 'utm_source=apps.instagram.com&utm_campaign=fb4a&utm_content=' + encodeURIComponent(JSON.stringify({ app: 1669156655221818, t: 1764800000, source: { data: 'x'.repeat(900), nonce: 'n1' } }));
  const claim = (text: string) => claimInstall({ platform: 'android', ip: '10.9.9.9', adCampaign: 'meta_instagram', playReferrer: text });
  const firstClaim = await claim(playText);
  const second = await claim(playText);
  const other = await claim(playText.replace('n1', 'n2'));
  check('a repeated ad click returns the install we already have', firstClaim.downloadId === second.downloadId && second.source === 'campaign');
  check('a different ad click is a new install', other.downloadId !== firstClaim.downloadId);
  check('only one row for the repeated click', (await prisma.appDownload.count({ where: { playReferrer: playText } })) === 1);
  await prisma.appDownload.deleteMany({ where: { id: { in: [firstClaim.downloadId, other.downloadId] } } });

  // ── 7. cost per new customer uses the Dashboard's customer rule
  const c1 = await prisma.customer.create({ data: { phone: '9000000101' } });
  const c2 = await prisma.customer.create({ data: { phone: '9000000102' } });
  await prisma.customer.create({ data: { phone: '9000000103' } });
  await prisma.journeyEvent.create({ data: { customerId: c1.id, name: 'otp_requested', channel: 'app' } as any });
  await prisma.journeyEvent.create({ data: { customerId: c2.id, name: 'otp_requested', channel: 'app' } as any });
  await prisma.journeyEvent.create({ data: { customerId: c2.id, name: 'otp_verified', channel: 'app' } as any });
  read.__clearMetaReadCache();
  const today1 = (await get('/api/admin/costs/meta/overview?period=today')).body.data;
  check('new customers leave out numbers that never entered their OTP', today1.customers.newInPeriod === 2, String(today1.customers.newInPeriod));
  check('cost per new customer = spend ÷ new customers', close(today1.customers.costPerNew, Math.round((today1.totals.spend / 2) * 100) / 100));

  // ── 8. the Dashboard strip agrees with the page
  const dash = (await get('/api/admin/costs/meta/dashboard')).body.data;
  check('Dashboard today / yesterday / all time = the page', close(dash.today.spend, today1.quick.today.spend) && close(dash.allTime.spend, after.totals.spend) && close(dash.yesterday.spend, after.quick.yesterday.spend));

  // ── 9. a bad token stops the run cleanly and keeps the old numbers
  tokenBroken = true;
  const bad = await sync.runMetaSync({ trigger: 'manual' });
  check('a refused token ends the run as failed with a plain reason', bad.status === 'failed' && /access token/.test(bad.error ?? ''), JSON.stringify(bad));
  read.__clearMetaReadCache();
  const kept = (await get('/api/admin/costs/meta/overview?period=all')).body.data;
  check('the numbers already stored stay on the page', close(kept.totals.spend, after.totals.spend) && kept.lastRun.status === 'failed');
  const logs = await prisma.apiLog.findMany({ where: { source: 'meta_ads' } });
  check('the failure is in API & Webhook Errors, without the token', logs.length > 0 && !JSON.stringify(logs).includes('test-token'));
  tokenBroken = false;

  // ── 10. "Sync now" from the page, and speed
  check('"Sync now" refuses a second run within 2 minutes', (await post('/api/admin/costs/meta/sync')).status === 429);
  await prisma.metaSyncRun.updateMany({ data: { startedAt: new Date(Date.now() - 10 * 60_000) } });
  const started = await post('/api/admin/costs/meta/sync');
  check('"Sync now" answers at once (202) and runs in the background', started.status === 202);
  // Wait for the background run (it is created a moment after the 202).
  for (let i = 0; i < 100; i++) {
    const r = await prisma.metaSyncRun.findFirst({ where: { startedAt: { gte: new Date(Date.now() - 60_000) } }, orderBy: { startedAt: 'desc' } });
    if (r && r.status !== 'running') break;
    await new Promise((res) => setTimeout(res, 100));
  }
  const runs = (await get('/api/admin/costs/meta/sync')).body.data.runs;
  check('the run list shows the manual run', runs[0]?.trigger === 'manual' && runs[0]?.status === 'ok', JSON.stringify(runs[0]));
  read.__clearMetaReadCache();
  const cold = await get('/api/admin/costs/meta/overview?period=30d');
  const warm = await get('/api/admin/costs/meta/overview?period=30d');
  check('the page answers fast from our own tables', cold.ms < 1500 && warm.ms < 200, `cold ${cold.ms} ms, cached ${warm.ms} ms`);

  console.log(fails ? `\n${fails} check(s) FAILED` : '\nall checks passed');
  api.close(); meta.close();
  await prisma.$disconnect();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
