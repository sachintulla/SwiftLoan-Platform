import { describe, it, expect } from 'vitest';
import { createCipheriv, randomBytes } from 'node:crypto';
import { parseMetaReferrer, referrerKey, adDetailsFromPayload, decodeAdReferrer, buildAdBreakdown, type CountedAdInstalls } from './metaInstallReferrer.js';

/* A referrer built the way Meta builds one: AES-256-GCM, the 16-byte tag at the end of `data`, everything in hex,
   and utm_content URL-encoded inside the Play text (the shape the app really sent on 25 Nov 2026). */
const KEY_HEX = 'a1'.repeat(32);
const KEY = Buffer.from(KEY_HEX, 'hex');
const PAYLOAD = {
  ad_id: '120210000000000001', adgroup_id: '120210000000000001', adgroup_name: 'Video 1 - instant loan',
  campaign_id: '120210000000000002', campaign_name: 'Salaried 25-40 Hyderabad',
  campaign_group_id: '120210000000000003', campaign_group_name: 'SL_PAN_IN_CPI_051126_C2',
  account_id: '1045135878411956', ad_objective_name: 'APP_INSTALLS',
};
function metaReferrer(payload: unknown, key: Buffer = KEY, source = 'apps.facebook.com'): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const data = Buffer.concat([body, cipher.getAuthTag()]).toString('hex');
  const content = JSON.stringify({ app: 1669156655221818, t: 1795580005, source: { data, nonce: nonce.toString('hex') } });
  return `utm_source=${source}&utm_campaign=fb4a&utm_content=${encodeURIComponent(content)}`;
}

describe('reading the Play text', () => {
  it('finds the encrypted part of a Meta ad referrer', () => {
    const p = parseMetaReferrer(metaReferrer(PAYLOAD))!;
    expect(p.appId).toBe('1669156655221818');
    expect(p.at).toBe(1795580005);
    expect(p.nonce).toHaveLength(24);
    expect(p.data.length).toBeGreaterThan(32);
  });
  it('reads the app id under either spelling Meta documents', () => {
    const content = JSON.stringify({ a: 42, source: { data: 'ab'.repeat(20), nonce: 'cd'.repeat(12) } });
    expect(parseMetaReferrer(`utm_content=${encodeURIComponent(content)}`)).toMatchObject({ appId: '42', at: null });
  });
  it('is null for anything that is not a Meta ad referrer', () => {
    expect(parseMetaReferrer(null)).toBeNull();
    expect(parseMetaReferrer('')).toBeNull();
    expect(parseMetaReferrer('utm_source=google-play&utm_medium=organic')).toBeNull();
    expect(parseMetaReferrer('gclid=abc123&utm_source=google')).toBeNull();
    expect(parseMetaReferrer('utm_content=not-json')).toBeNull();
    expect(parseMetaReferrer(`utm_content=${encodeURIComponent('{"source":{"data":"zz","nonce":"00"}}')}`)).toBeNull(); // not hex
    expect(parseMetaReferrer(`utm_content=${encodeURIComponent('{"source":{"data":"abcd","nonce":"abcd"}}')}`)).toBeNull(); // too short to hold the tag
    expect(parseMetaReferrer(`utm_content=${encodeURIComponent('{"app":1}')}`)).toBeNull();
  });
});

describe("Meta's key", () => {
  it('is used only when it is 64 hex characters', () => {
    expect(referrerKey({ META_INSTALL_REFERRER_KEY: KEY_HEX })).toEqual(KEY);
    expect(referrerKey({ META_INSTALL_REFERRER_KEY: `  ${KEY_HEX.toUpperCase()} ` })).toEqual(KEY);
    expect(referrerKey({})).toBeNull();
    expect(referrerKey({ META_INSTALL_REFERRER_KEY: '' })).toBeNull();
    expect(referrerKey({ META_INSTALL_REFERRER_KEY: 'abc123' })).toBeNull();
    expect(referrerKey({ META_INSTALL_REFERRER_KEY: `${KEY_HEX}M` })).toBeNull();
  });
});

describe('the ad behind an install', () => {
  it('opens the text and names the campaign, ad set and ad in Ads Manager words', () => {
    expect(decodeAdReferrer(metaReferrer(PAYLOAD), KEY)).toEqual({
      adAccountId: '1045135878411956',
      adCampaignId: '120210000000000003', adCampaignName: 'SL_PAN_IN_CPI_051126_C2',   // campaign_group_* = Campaign
      adSetId: '120210000000000002', adSetName: 'Salaried 25-40 Hyderabad',             // campaign_* = Ad set
      adId: '120210000000000001', adName: 'Video 1 - instant loan',                      // adgroup_* = Ad
    });
  });
  it('works the same for an Instagram ad', () => {
    expect(decodeAdReferrer(metaReferrer(PAYLOAD, KEY, 'apps.instagram.com'), KEY)?.adCampaignName).toBe('SL_PAN_IN_CPI_051126_C2');
  });
  it('gives nothing without a key, and nothing with the wrong key', () => {
    const raw = metaReferrer(PAYLOAD);
    expect(decodeAdReferrer(raw, null)).toBeNull();
    expect(decodeAdReferrer(raw, Buffer.from('b2'.repeat(32), 'hex'))).toBeNull();
  });
  it('gives nothing for text that was cut or changed on the way, and never throws', () => {
    const raw = metaReferrer(PAYLOAD);
    expect(decodeAdReferrer(raw.slice(0, raw.length - 40), KEY)).toBeNull();
    expect(decodeAdReferrer(raw.replace(/data%22%3A%22[0-9a-f]{4}/, 'data%22%3A%220000'), KEY)).toBeNull();
    expect(decodeAdReferrer('utm_source=google-play&utm_medium=organic', KEY)).toBeNull();
    expect(decodeAdReferrer(metaReferrer('just a string'), KEY)).toBeNull();
  });
  it('keeps what Meta sent and falls back to ad_id when the ad group id is missing', () => {
    expect(adDetailsFromPayload({ ad_id: 7, campaign_group_name: '  Diwali  ' })).toEqual({
      adAccountId: null, adCampaignId: null, adCampaignName: 'Diwali', adSetId: null, adSetName: null, adId: '7', adName: null,
    });
    expect(adDetailsFromPayload({ unrelated: true })).toBeNull();
    expect(adDetailsFromPayload(null)).toBeNull();
    expect(adDetailsFromPayload({ campaign_group_name: 'x'.repeat(500) })!.adCampaignName).toHaveLength(200);
  });
});

describe('installs by campaign, ad set and ad', () => {
  const g = (campaign: string | null, adSet: string | null, ad: string | null, n: number, over: Partial<CountedAdInstalls> = {}): CountedAdInstalls =>
    ({ campaign, adSet, ad, decoded: true, hasText: true, n, ...over });
  const rows = [
    g('SL_PAN_IN_CPI_051126_C2', 'Salaried', 'Video 1', 60),
    g('SL_PAN_IN_CPI_051126_C2', 'Salaried', 'Image 2', 25),
    g('SL_PAN_IN_CPI_051126_C2', 'Self employed', 'Video 1', 15),
    g('SL_IN_HSM_CPI_041126_C1', 'Broad', 'Video 1', 40),
    g(null, null, null, 30, { decoded: false, hasText: true }),   // stored, waiting for the key
    g(null, null, null, 110, { decoded: false, hasText: false }), // recorded before the text was kept
  ];
  it('counts every Meta ad install once: named, waiting, or never knowable', () => {
    const b = buildAdBreakdown(rows);
    expect(b).toMatchObject({ total: 280, decoded: 140, waiting: 30, untracked: 110 });
    expect(b.decoded + b.waiting + b.untracked).toBe(b.total);
  });
  it('rolls the same installs up at each level, biggest first', () => {
    const b = buildAdBreakdown(rows);
    expect(b.campaigns).toEqual([{ name: 'SL_PAN_IN_CPI_051126_C2', count: 100 }, { name: 'SL_IN_HSM_CPI_041126_C1', count: 40 }]);
    expect(b.adSets.map((a) => [a.campaign, a.name, a.count])).toEqual([
      ['SL_PAN_IN_CPI_051126_C2', 'Salaried', 85], ['SL_IN_HSM_CPI_041126_C1', 'Broad', 40], ['SL_PAN_IN_CPI_051126_C2', 'Self employed', 15],
    ]);
    // the same ad name under two campaigns stays two rows
    expect(b.ads.filter((a) => a.name === 'Video 1')).toHaveLength(3);
    for (const level of [b.campaigns, b.adSets, b.ads]) expect(level.reduce((n, r) => n + r.count, 0)).toBe(b.decoded);
  });
  it('says so when Meta sent no name, instead of dropping the install', () => {
    const b = buildAdBreakdown([g(null, null, null, 4)]);
    expect(b.decoded).toBe(4);
    expect(b.campaigns).toEqual([{ name: 'Name not sent by Meta', count: 4 }]);
  });
  it('is empty for a period with no Meta ad installs', () => {
    expect(buildAdBreakdown([])).toEqual({ total: 0, decoded: 0, waiting: 0, untracked: 0, campaigns: [], adSets: [], ads: [] });
  });
});
