// GET /api/config/features, asked ONCE per page load and shared by everything that reads a flag
// (alternative offers, the support phone number, the novio card offer). Any failure means
// "everything off": no button, no phone line, no card advertisement.

import { apiBase } from './leads';

export interface FeaturePhone {
  /** As shown: "+91 80654 81266". */
  display: string;
  /** For a tel: link: "+918065481266". */
  tel: string;
}

export interface Features {
  altOffers: boolean;
  supportPhone: FeaturePhone | null;
  /** The novio credit card offer is shown at all. */
  cardOffer: boolean;
  /** Friend referrals for the card are on (the website only points to the app). */
  cardReferral: boolean;
}

export const FEATURES_OFF: Features = { altOffers: false, supportPhone: null, cardOffer: false, cardReferral: false };

/** Pure: the server's `data` object → flags. A missing or odd key is "off" (older servers have no card keys). */
export function parseFeatures(data: unknown): Features {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const p = d.supportPhone as { display?: unknown; tel?: unknown } | null | undefined;
  const supportPhone =
    p && typeof p.display === 'string' && typeof p.tel === 'string' && p.display && p.tel ? { display: p.display, tel: p.tel } : null;
  const cardOffer = d.cardOffer === true;
  return {
    altOffers: d.altOffers === true,
    supportPhone,
    cardOffer,
    // Referral is part of the card offer: with the offer off nothing about the card is shown.
    cardReferral: cardOffer && d.cardReferral === true,
  };
}

let cached: Promise<Features> | null = null;

export function fetchFeatures(): Promise<Features> {
  if (!cached) {
    cached = (async () => {
      try {
        const base = apiBase();
        if (!base) return FEATURES_OFF;
        const res = await fetch(`${base}/api/config/features`);
        if (!res.ok) return FEATURES_OFF;
        const body = await res.json().catch(() => ({}));
        return parseFeatures(body?.data);
      } catch {
        return FEATURES_OFF;
      }
    })();
  }
  return cached;
}

/** Test seam: forget the cached answer. */
export function resetFeaturesCache() {
  cached = null;
}
