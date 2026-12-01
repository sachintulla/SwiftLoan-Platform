/**
 * The ad behind an install, read from the text Google Play hands the app (pure: no database, no network).
 *
 * For an install that came from a Meta ad the Play Install Referrer is
 *   utm_source=apps.facebook.com&utm_campaign=fb4a&utm_content={"app":<our Meta app id>,"t":<seconds>,"source":{"data":"<hex>","nonce":"<hex>"}}
 * (utm_content is URL-encoded). `source.data` is the ad's details, encrypted by Meta with AES-256-GCM; the 16-byte
 * tag is the end of `data`, the nonce is 12 bytes, there is no additional data. It opens with the app's
 * "Install Referrer Decryption Key" (Meta App Dashboard > App settings > Basic > Android), a 64-character hex string
 * kept in the env variable META_INSTALL_REFERRER_KEY. No key = nothing is decoded and the text simply waits.
 * Source: developers.facebook.com/docs/app-ads/install-referrer (read 2026-11-30).
 *
 * Meta's field names are the Marketing API's old ones. In Ads Manager words:
 *   campaign_group_* = Campaign      campaign_* = Ad set      adgroup_* / ad_id = Ad
 */
import { createDecipheriv } from 'node:crypto';

export interface MetaReferrerParts { appId: string | null; at: number | null; data: string; nonce: string }

export interface AdDetails {
  adAccountId: string | null;
  adCampaignId: string | null;
  adCampaignName: string | null;
  adSetId: string | null;
  adSetName: string | null;
  adId: string | null;
  adName: string | null;
}

const HEX = /^[0-9a-f]+$/i;
const TAG_BYTES = 16;
/** Longest value kept for a name or an id: a campaign name is a line of text, never a page. */
const MAX_FIELD = 200;

/** The encrypted part of a Play referrer, or null when the text is not a Meta ad referrer we can read. Never throws. */
export function parseMetaReferrer(raw: string | null | undefined): MetaReferrerParts | null {
  if (!raw) return null;
  let content: string | null;
  try {
    content = new URLSearchParams(raw).get('utm_content');
  } catch {
    return null;
  }
  if (!content) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(content);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  const src = o.source as Record<string, unknown> | undefined;
  const data = typeof src?.data === 'string' ? src.data.trim() : '';
  const nonce = typeof src?.nonce === 'string' ? src.nonce.trim() : '';
  // Even-length hex, with room for the tag after at least one byte of text.
  if (!HEX.test(data) || !HEX.test(nonce) || data.length % 2 || nonce.length % 2 || data.length <= TAG_BYTES * 2) return null;
  const app = o.app ?? o.a; // Meta's own docs show both spellings
  const t = Number(o.t);
  return {
    appId: typeof app === 'string' || typeof app === 'number' ? String(app) : null,
    at: Number.isFinite(t) && t > 0 ? t : null,
    data,
    nonce,
  };
}

/** A usable key (64 hex characters = 32 bytes), or null. */
export function referrerKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const hex = (env.META_INSTALL_REFERRER_KEY ?? '').trim();
  return /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
}

const text = (v: unknown): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return s ? s.slice(0, MAX_FIELD) : null;
};

/** Meta's decrypted fields as the columns we keep, in Ads Manager's words. */
export function adDetailsFromPayload(payload: unknown): AdDetails | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  const d: AdDetails = {
    adAccountId: text(p.account_id),
    adCampaignId: text(p.campaign_group_id),
    adCampaignName: text(p.campaign_group_name),
    adSetId: text(p.campaign_id),
    adSetName: text(p.campaign_name),
    adId: text(p.adgroup_id) ?? text(p.ad_id),
    adName: text(p.adgroup_name),
  };
  return Object.values(d).some((v) => v !== null) ? d : null;
}

/**
 * The ad named in a Play referrer, or null: not a Meta ad referrer, no key, the wrong key, or text that was cut or
 * changed on the way (GCM refuses it). Never throws, so it can sit inside the install claim.
 */
export function decodeAdReferrer(raw: string | null | undefined, key: Buffer | null): AdDetails | null {
  if (!key) return null;
  const parts = parseMetaReferrer(raw);
  if (!parts) return null;
  try {
    const all = Buffer.from(parts.data, 'hex');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts.nonce, 'hex'));
    decipher.setAuthTag(all.subarray(all.length - TAG_BYTES));
    const plain = Buffer.concat([decipher.update(all.subarray(0, all.length - TAG_BYTES)), decipher.final()]).toString('utf8');
    return adDetailsFromPayload(JSON.parse(plain));
  } catch {
    return null;
  }
}

/* ───────────────────────── installs per campaign / ad set / ad ───────────────────────── */

export type AdLevel = 'campaign' | 'adSet' | 'ad';

/** One counted group from the database: Meta ad installs with the same decoded ad. */
export interface CountedAdInstalls { campaign: string | null; adSet: string | null; ad: string | null; decoded: boolean; hasText: boolean; n: number }

export interface AdBreakdown {
  /** Meta ad installs in the period (estimates left out: they are not reports from a phone). */
  total: number;
  /** Of those, the ones whose campaign is known. */
  decoded: number;
  /** The text is stored but not opened yet: Meta's key is missing or wrong. */
  waiting: number;
  /** Recorded before the text was kept, so the campaign can never be known. */
  untracked: number;
  campaigns: { name: string; count: number }[];
  adSets: { name: string; campaign: string; count: number }[];
  ads: { name: string; adSet: string; campaign: string; count: number }[];
}

const NAMELESS = 'Name not sent by Meta';

export function buildAdBreakdown(rows: CountedAdInstalls[]): AdBreakdown {
  const out: AdBreakdown = { total: 0, decoded: 0, waiting: 0, untracked: 0, campaigns: [], adSets: [], ads: [] };
  const campaigns = new Map<string, number>();
  const adSets = new Map<string, { name: string; campaign: string; count: number }>();
  const ads = new Map<string, { name: string; adSet: string; campaign: string; count: number }>();
  for (const r of rows) {
    const n = Number.isFinite(Number(r.n)) && Number(r.n) > 0 ? Math.round(Number(r.n)) : 0;
    if (!n) continue;
    out.total += n;
    if (!r.decoded) { if (r.hasText) out.waiting += n; else out.untracked += n; continue; }
    out.decoded += n;
    const campaign = r.campaign || NAMELESS;
    const adSet = r.adSet || NAMELESS;
    const ad = r.ad || NAMELESS;
    campaigns.set(campaign, (campaigns.get(campaign) ?? 0) + n);
    const sk = `${campaign}\u0000${adSet}`;
    const s = adSets.get(sk) ?? { name: adSet, campaign, count: 0 };
    s.count += n; adSets.set(sk, s);
    const ak = `${sk}\u0000${ad}`;
    const a = ads.get(ak) ?? { name: ad, adSet, campaign, count: 0 };
    a.count += n; ads.set(ak, a);
  }
  const order = <T extends { name: string; count: number }>(list: T[]) => list.sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
  out.campaigns = order([...campaigns.entries()].map(([name, count]) => ({ name, count })));
  out.adSets = order([...adSets.values()]);
  out.ads = order([...ads.values()]);
  return out;
}
