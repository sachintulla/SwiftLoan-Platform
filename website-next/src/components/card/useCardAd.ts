'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCardOffer } from '@/lib/cardOffer';
import { isDismissed, rememberDismissed } from '@/lib/cardOfferLogic';

function storageOf(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Whether a card advertisement is on screen: the offer is on (server flag) AND the visitor has not
 * closed it. Both are only known in the browser, so it starts hidden and opens once they are known.
 */
export function useCardAd(opts: { key: string; storage: 'session' | 'local'; ttlMs?: number }): { show: boolean; close: () => void } {
  const { ready, cardOffer } = useCardOffer();
  // null = not looked yet (hidden); the storage is read after mount so the server's HTML matches.
  const [closed, setClosed] = useState<boolean | null>(null);
  const { key, storage, ttlMs } = opts;
  useEffect(() => {
    setClosed(isDismissed(storageOf(storage), key, Date.now(), ttlMs));
  }, [key, storage, ttlMs]);
  const close = useCallback(() => {
    rememberDismissed(storageOf(storage), key, Date.now());
    setClosed(true);
  }, [key, storage]);
  return { show: ready && cardOffer && closed === false, close };
}
