import { describe, expect, it } from 'vitest';
import {
  addTotals, breakdownLabel, budgetToRupees, changeText, chunkDays, dayIn, installsOf, isIndiaTimeZone, mergeBreakdownRows, metaAdsConfig,
  planSync, ratiosOf, reachRange, registrationsOf, spendTally, statusInWords, syncErrorText, toBreakdownRow, toDailyRow, toObjectRow,
  toRupees, usageOf, withGst, ZERO,
} from './metaAds.js';

const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

describe('config', () => {
  it('is off without a token and never needs the account id', () => {
    expect(metaAdsConfig({}).enabled).toBe(false);
    const c = metaAdsConfig({ META_ADS_TOKEN: '"abc"', META_AD_ACCOUNT_ID: 'act_42' });
    expect(c).toMatchObject({ enabled: true, token: 'abc', accountId: '42', graphVersion: 'v23.0', baseUrl: 'https://graph.facebook.com' });
    expect(metaAdsConfig({ META_ADS_TOKEN: 'x' }).accountId).toBe('1045135878411956');
    expect(metaAdsConfig({ META_ADS_TOKEN: 'x', META_ADS_ENABLED: 'false' }).enabled).toBe(false);
  });
});

describe('numbers Meta sends', () => {
  it('spend is rupees with two decimals, as sent', () => {
    expect(toRupees('19145.40')).toBe(19145.4);
    expect(toRupees('12.725')).toBe(12.73);
    expect(toRupees(undefined)).toBe(0);
    expect(toRupees('abc')).toBe(0);
  });
  it('budgets and lifetime spend come in the smallest unit and are turned into rupees once', () => {
    expect(budgetToRupees('150000')).toBe(1500);
    expect(budgetToRupees('3276321')).toBe(32763.21);
    expect(budgetToRupees(null)).toBeNull();
    expect(budgetToRupees('0')).toBeNull();
  });
  it('installs and registrations take the first matching action and never add overlapping ones', () => {
    const actions = [{ action_type: 'omni_app_install', value: '12' }, { action_type: 'mobile_app_install', value: '10' }, { action_type: 'link_click', value: '99' }];
    expect(installsOf(actions)).toBe(10);
    expect(installsOf([{ action_type: 'omni_app_install', value: '7' }])).toBe(7);
    expect(installsOf(undefined)).toBe(0);
    expect(registrationsOf([{ action_type: 'app_custom_event.fb_mobile_complete_registration', value: '3' }])).toBe(3);
  });
  it('a daily row needs a day and the full campaign > ad set > ad path', () => {
    const r = toDailyRow({ date_start: '2026-11-20', campaign_id: '1', adset_id: '2', ad_id: '3', ad_name: 'A', spend: '100.5', impressions: '1000', clicks: '20', inline_link_clicks: '15', actions: [{ action_type: 'mobile_app_install', value: '8' }] });
    expect(r).toMatchObject({ date: '2026-11-20', campaignId: '1', adsetId: '2', adId: '3', spend: 100.5, impressions: 1000, clicks: 20, linkClicks: 15, installs: 8, registrations: 0 });
    expect(toDailyRow({ date_start: '2026-11-20', campaign_id: '1', adset_id: '2' })).toBeNull();
    expect(toDailyRow({ campaign_id: '1', adset_id: '2', ad_id: '3' })).toBeNull();
  });
});

describe('breakdowns', () => {
  it('reads each kind, fills unknown keys and merges repeats', () => {
    const a = toBreakdownRow('age_gender', { date_start: '2026-11-20', campaign_id: 'c', adset_id: 's', age: '25-34', gender: 'female', spend: '10', impressions: '100' })!;
    expect(a).toMatchObject({ key1: '25-34', key2: 'female', spend: 10 });
    const b = toBreakdownRow('region', { date_start: '2026-11-20', campaign_id: 'c', adset_id: 's', spend: '5' })!;
    expect(b).toMatchObject({ key1: 'unknown', key2: '' });
    const merged = mergeBreakdownRows([a, { ...a, spend: 2.5, impressions: 10 }]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ spend: 12.5, impressions: 110 });
  });
  it('labels in plain words', () => {
    expect(breakdownLabel('age_gender', '25-34', 'female')).toBe('Women, 25-34');
    expect(breakdownLabel('placement', 'instagram', 'instagram_reels')).toBe('Instagram · Reels');
    expect(breakdownLabel('device', 'android_smartphone', '')).toBe('Android phone');
    expect(breakdownLabel('region', 'Telangana', '')).toBe('Telangana');
  });
});

describe('objects and status', () => {
  it('campaigns, ad sets and ads keep their parents and budgets in rupees', () => {
    expect(toObjectRow('campaign', { id: '9', name: 'C', effective_status: 'ACTIVE', daily_budget: '150000' })).toMatchObject({ campaignId: '9', adsetId: null, dailyBudget: 1500 });
    expect(toObjectRow('ad', { id: '3', name: 'A', campaign_id: '9', adset_id: '5' })).toMatchObject({ campaignId: '9', adsetId: '5' });
    expect(toObjectRow('adset', {})).toBeNull();
  });
  it('status words', () => {
    expect(statusInWords('ACTIVE')).toEqual({ label: 'Running', tone: 'green' });
    expect(statusInWords('CAMPAIGN_PAUSED')).toMatchObject({ tone: 'grey' });
    expect(statusInWords('DISAPPROVED').tone).toBe('red');
    expect(statusInWords(null, 'PAUSED').label).toBe('Off');
  });
});

describe('days', () => {
  it('India time zone check', () => {
    expect(isIndiaTimeZone('Asia/Kolkata')).toBe(true);
    expect(isIndiaTimeZone('Asia/Calcutta')).toBe(true);
    expect(isIndiaTimeZone('America/Los_Angeles')).toBe(false);
  });
  it('day in a zone', () => {
    const at = new Date('2026-12-03T20:00:00Z'); // 01:30 on 4 Dec in India
    expect(dayIn('Asia/Kolkata', at)).toBe('2026-12-04');
    expect(dayIn('America/Los_Angeles', at)).toBe('2026-12-03');
    expect(dayIn('Not/AZone', at)).toBe('2026-12-04');
  });
  it('chunks', () => {
    expect(chunkDays('2026-11-01', '2026-11-05', 2)).toEqual([
      { since: '2026-11-01', until: '2026-11-02' }, { since: '2026-11-03', until: '2026-11-04' }, { since: '2026-11-05', until: '2026-11-05' },
    ]);
    expect(chunkDays('2026-11-05', '2026-11-01', 2)).toEqual([]);
  });
  it('plans backfill, then a nightly restate, then short regular runs that catch up after a gap', () => {
    const base = { today: '2026-12-04', hour: 10, restatedToday: false, restateDays: 28, accountStartDay: '2026-10-26' };
    expect(planSync({ ...base, firstStoredDay: null })).toEqual({ kind: 'backfill', since: '2026-10-26', until: '2026-12-04' });
    expect(planSync({ ...base, firstStoredDay: '2026-10-26' })).toEqual({ kind: 'restate', since: '2026-11-07', until: '2026-12-04' });
    expect(planSync({ ...base, firstStoredDay: '2026-10-26', hour: 2 })).toMatchObject({ kind: 'regular', since: '2026-12-02' });
    expect(planSync({ ...base, firstStoredDay: '2026-10-26', restatedToday: true })).toMatchObject({ kind: 'regular', since: '2026-12-02' });
    expect(planSync({ ...base, firstStoredDay: '2026-10-26', restatedToday: true, lastOkUntil: '2026-11-25' })).toMatchObject({ since: '2026-11-25' });
    expect(planSync({ ...base, firstStoredDay: '2026-10-26', restatedToday: true, lastOkUntil: '2025-01-01' })).toMatchObject({ since: '2026-10-29' });
  });
  it('reach periods mean what the chips say', () => {
    expect(reachRange('7d', '2026-12-04', '2026-10-26')).toEqual({ since: '2026-11-28', until: '2026-12-04' });
    expect(reachRange('yesterday', '2026-12-04', '2026-10-26')).toEqual({ since: '2026-12-03', until: '2026-12-03' });
    expect(reachRange('all', '2026-12-04', '2026-10-26')).toEqual({ since: '2026-10-26', until: '2026-12-04' });
  });
});

describe('rate limits and errors', () => {
  it('reads the highest use across Meta headers', () => {
    const u = usageOf(headers({
      'x-business-use-case-usage': JSON.stringify({ '1045': [{ type: 'ads_insights', call_count: 12, total_cputime: 80, total_time: 30, estimated_time_to_regain_access: 0 }] }),
      'x-app-usage': JSON.stringify({ call_count: 5 }),
    }));
    expect(u.pct).toBe(80);
    expect(usageOf(headers({})).pct).toBe(0);
    expect(usageOf(headers({ 'x-ad-account-usage': 'not json' })).pct).toBe(0);
  });
  it('error text never carries a token', () => {
    expect(syncErrorText({ code: 190 })).toMatch(/access token/);
    expect(syncErrorText({ code: 17 })).toMatch(/slow down/);
    expect(syncErrorText({ message: 'bad url ?access_token=SECRET&x=1' })).not.toContain('SECRET');
  });
});

describe('totals and ratios', () => {
  it('adds and divides safely', () => {
    const t = addTotals(addTotals(ZERO, { spend: 19145.4, impressions: 83038, clicks: 1200, installs: 1505 }), { spend: 13617.81, impressions: 47106, clicks: 800, installs: 900 });
    expect(t.spend).toBe(32763.21);
    const r = ratiosOf(t);
    expect(r.cpi).toBe(13.62);
    expect(r.cpm).toBe(251.75); // 32763.21 ÷ 130144 × 1000 = 251.746
    expect(r.ctr).toBe(1.54);
    expect(ratiosOf(ZERO)).toEqual({ cpi: null, cpm: null, cpc: null, ctr: null, cpr: null });
    expect(ratiosOf({ ...ZERO, impressions: 1, clicks: 5 }).ctr).toBe(100);
  });
  it('GST, change and the spend check', () => {
    expect(withGst(1000, 18)).toBe(1180);
    expect(changeText(150, 100)).toEqual({ text: '50% more than the period before', dir: 'up' });
    expect(changeText(300, 100)?.text).toBe('3 times the period before');
    expect(changeText(50, 100)).toEqual({ text: '50% less than the period before', dir: 'down' });
    expect(changeText(5, 0)?.text).toBe('Nothing in the period before');
    expect(changeText(5, null)).toBeNull();
    expect(spendTally(32763.21, 32763.21)).toEqual({ matches: true, gap: 0, notBilledYet: 0 });
    expect(spendTally(32700, 32763.21)).toEqual({ matches: false, gap: 63.21, notBilledYet: 0 });
    expect(spendTally(1, null)).toEqual({ matches: null, gap: null, notBilledYet: 0 });
  });
  it("Meta's account total trails today's live spend (real numbers, 4 Dec 2026)", () => {
    expect(spendTally(33178.96, 32763.83, 415.13)).toEqual({ matches: true, gap: -415.13, notBilledYet: 415.13 });
    expect(spendTally(33178.96, 32900, 415.13)).toEqual({ matches: true, gap: -278.96, notBilledYet: 278.96 });
    // more missing than today's spend = a real gap
    expect(spendTally(33178.96, 32000, 415.13).matches).toBe(false);
  });
});

describe('metaResults (every Meta result under one plain key)', () => {
  it('picks one alias per result and never adds overlapping ones', async () => {
    const { metaResults } = await import('./metaAds.js');
    const r = metaResults([
      { action_type: 'mobile_app_install', value: '2975' }, { action_type: 'omni_app_install', value: 2975 },
      { action_type: 'app_custom_event.fb_mobile_content_view', value: 263 }, { action_type: 'view_content', value: 263 },
      { action_type: 'initiate_checkout', value: 155 }, { action_type: 'app_store_visit', value: 1053 }, { action_type: 'post', value: 14 },
    ]);
    expect([r.installs, r.offersViewed, r.applyTaps, r.storeVisits, r.shares, r.signUps]).toEqual([2975, 263, 155, 1053, 14, 0]);
  });
});
