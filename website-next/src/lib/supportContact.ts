'use client';

// The support phone number. It is set in ONE place, the server's SUPPORT_PHONE env, and reaches the
// website through GET /api/config/features. No number is written in the website: until the server
// gives one (or if it gives none), the phone line is simply not shown.

import { useEffect, useState } from 'react';
import { apiBase } from './leads';

export interface SupportPhone {
  /** As shown: "+91 80654 81266". */
  display: string;
  /** For a tel: link: "+918065481266". */
  tel: string;
}

let cached: Promise<SupportPhone | null> | null = null;

/** Fetched once per page load; any failure means "no phone line". */
export function fetchSupportPhone(): Promise<SupportPhone | null> {
  if (!cached) {
    cached = (async () => {
      try {
        const base = apiBase();
        if (!base) return null;
        const res = await fetch(`${base}/api/config/features`);
        if (!res.ok) return null;
        const p = (await res.json().catch(() => ({})))?.data?.supportPhone;
        return p && typeof p.display === 'string' && typeof p.tel === 'string' && p.display && p.tel ? { display: p.display, tel: p.tel } : null;
      } catch {
        return null;
      }
    })();
  }
  return cached;
}

/** Test seam: forget the cached answer. */
export function resetSupportPhoneCache() {
  cached = null;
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
