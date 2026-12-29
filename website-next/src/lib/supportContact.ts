'use client';

// The support phone number. It is set in ONE place, the server's SUPPORT_PHONE env, and reaches the
// website through GET /api/config/features. No number is written in the website: until the server
// gives one (or if it gives none), the phone line is simply not shown.

import { useEffect, useState } from 'react';
import { fetchFeatures, resetFeaturesCache } from './features';

export interface SupportPhone {
  /** As shown: "+91 80654 81266". */
  display: string;
  /** For a tel: link: "+918065481266". */
  tel: string;
}

/** Fetched once per page load (lib/features.ts); any failure means "no phone line". */
export function fetchSupportPhone(): Promise<SupportPhone | null> {
  return fetchFeatures().then((f) => f.supportPhone);
}

/** Test seam: forget the cached answer. */
export function resetSupportPhoneCache() {
  resetFeaturesCache();
}

export function useSupportPhone(): SupportPhone | null {
  const [phone, setPhone] = useState<SupportPhone | null>(null);
  useEffect(() => {
    let alive = true;
    fetchSupportPhone().then((p) => { if (alive) setPhone(p); });
    return () => { alive = false; };
  }, []);
  return phone;
}
