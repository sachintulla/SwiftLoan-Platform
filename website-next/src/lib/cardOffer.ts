'use client';

// The novio credit card offer on the website: the flags, the reward numbers and the one action
// (open the partner's page in a new tab). Pure rules live in lib/cardOfferLogic.ts.
// SwiftLoan never collects card details: Apply always leaves for the partner's own page.

import { useEffect, useState } from 'react';
import { apiBase } from './leads';
import { fetchFeatures } from './features';
import { authFetch, getAccessToken, refreshSession } from './session';
import {
  SURFACE_HEADER,
  cardClickUrl,
  cardOfferUrl,
  parseCardRewards,
  partnerUrlFrom,
  type CardPlacement,
  type CardRewards,
} from './cardOfferLogic';

export interface CardOfferFlags {
  /** False until the server has answered, so nothing flashes in and then out. */
  ready: boolean;
  cardOffer: boolean;
  cardReferral: boolean;
}

/** `cardOffer` / `cardReferral` from the page's one /config/features request (lib/features.ts). */
export function useCardOffer(): CardOfferFlags {
  const [flags, setFlags] = useState<CardOfferFlags>({ ready: false, cardOffer: false, cardReferral: false });
  useEffect(() => {
    let alive = true;
    fetchFeatures().then((f) => {
      if (alive) setFlags({ ready: true, cardOffer: f.cardOffer, cardReferral: f.cardReferral });
    });
    return () => { alive = false; };
  }, []);
  return flags;
}

let rewardsCached: Promise<CardRewards | null> | null = null;

/** GET /api/card/offer → the reward numbers. Asked once per page load, only by the card page's referral section. */
export function fetchCardRewards(): Promise<CardRewards | null> {
  if (!rewardsCached) {
    rewardsCached = (async () => {
      try {
        const base = apiBase();
        if (!base) return null;
        const res = await fetch(cardOfferUrl(base), { headers: { ...SURFACE_HEADER } });
        if (!res.ok) return null;
        const body = await res.json().catch(() => ({}));
        return parseCardRewards(body?.data);
      } catch {
        return null;
      }
    })();
  }
  return rewardsCached;
}

/** Test seam: forget the cached numbers. */
export function resetCardRewardsCache() {
  rewardsCached = null;
}

/** The reward numbers, or null until known / when the server gives none. Not fetched unless `enabled`. */
export function useCardRewards(enabled: boolean): CardRewards | null {
  const [rewards, setRewards] = useState<CardRewards | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchCardRewards().then((r) => { if (alive) setRewards(r); });
    return () => { alive = false; };
  }, [enabled]);
  return rewards;
}

/** POST /api/card/click → the partner's address. Signed in: through authFetch (carries the token). Throws on any failure. */
async function requestPartnerUrl(placement: CardPlacement): Promise<string> {
  const init: RequestInit = { method: 'POST', body: JSON.stringify({ placement }) };
  // A signed-in visitor on a marketing page has only the refresh cookie until something asks for a token,
  // so try once: the click is then recorded against their account. Never throws; null = signed out.
  const signedIn = !!getAccessToken() || !!(await refreshSession());
  let body: unknown;
  if (signedIn) {
    body = await authFetch('/api/card/click', init);
  } else {
    const base = apiBase();
    if (!base) throw new Error('no api base');
    const res = await fetch(cardClickUrl(base), { ...init, headers: { 'Content-Type': 'application/json', ...SURFACE_HEADER } });
    if (!res.ok) throw new Error(`card click ${res.status}`);
    body = await res.json().catch(() => ({}));
  }
  const url = partnerUrlFrom(body);
  if (!url) throw new Error('no partner url');
  return url;
}

export type OpenCardResult = { ok: true; where: 'new_tab' | 'same_tab' } | { ok: false };

/**
 * Open the partner's card page. Call it directly inside the click handler: the blank tab is opened
 * BEFORE anything is awaited, or the browser treats it as a pop-up and blocks it. If no tab could be
 * opened (pop-ups blocked, or the voice assistant pressed the button) this tab goes there instead.
 * On failure the blank tab is closed and `{ ok: false }` comes back for an inline message.
 */
export async function openCardOffer(placement: CardPlacement): Promise<OpenCardResult> {
  let tab: Window | null = null;
  try {
    tab = window.open('', '_blank');
    // The partner's page must not be able to reach back into this one.
    if (tab) tab.opener = null;
  } catch {
    tab = null;
  }
  try {
    const url = await requestPartnerUrl(placement);
    if (tab && !tab.closed) {
      tab.location.href = url;
      return { ok: true, where: 'new_tab' };
    }
    window.location.assign(url);
    return { ok: true, where: 'same_tab' };
  } catch {
    try {
      tab?.close();
    } catch {
      /* nothing to close */
    }
    return { ok: false };
  }
}
