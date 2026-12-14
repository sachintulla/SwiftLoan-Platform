'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { ApplyShell } from '@/components/apply/ApplyShell';
import { useAccountUser } from '@/hooks/useAccountUser';
import { useApply } from '@/lib/applyContext';
import { prequalifyWithSearch } from '@/lib/applyApi';
import { fetchAltOffersEnabled, requestAltOffer } from '@/lib/altOffers';
import { AUTO_CONTINUE_KEY, FALLBACK_POPUP_MS, shouldContinueToAltOffers } from '@/lib/offersFallback';
import { useCopy } from '@/lib/i18n';
import { applyFlowCopy } from '@/i18n/apply-flow';

const MIN_DISPLAY_MS = 2600;

/**
 * Same composition as the app's finding.tsx: an orbiting dashed ring + pulsing
 * halo + twinkling sparkles around a centre mark, a progress bar animating
 * 6% -> 100% over the same ~2.6s minimum the real prequalify() wait uses, a
 * "checking your eligibility" step row, and the soft-enquiry safe-data card.
 */
export default function FindingPage() {
  const router = useRouter();
  const t = useCopy(applyFlowCopy).finding;
  const { applicationId, sessionReady } = useApply();
  // Same account sidebar as every other signed-in step; without it the loader swapped it for the brand pitch.
  const accountUser = useAccountUser();
  const [error, setError] = useState<string | null>(null);
  const [fillWidth, setFillWidth] = useState('6%');
  // The prequalify() call for this visit, shared across effect re-runs.
  const requestRef = useRef<Promise<void> | null>(null);
  // How many offers came back (0 also when the request failed) — decides the no-offers fallback.
  const offerCountRef = useRef(0);
  // Revasure's lenders are still being asked in the background (see applyApi prequalifyWithSearch).
  const revasureRef = useRef(false);
  // No offers: the "we are trying with different lenders" pop-up, then straight into the Yubi journey.
  const [fallback, setFallback] = useState(false);
  const proceedRef = useRef<() => void>(() => {});

  useEffect(() => {
    // Wait for ApplyProvider to sync applicationId in from sessionStorage —
    // otherwise this runs once on mount with the SSR-safe default (null) and
    // both redirects away AND fires prequalify(null) before the real id loads.
    if (!sessionReady) return;
    if (!applicationId) {
      router.replace('/apply/step-1');
      return;
    }
    // Start at 6% on mount, then kick to 100% next frame so the CSS
    // transition actually animates instead of snapping straight to full.
    const raf = requestAnimationFrame(() => setFillWidth('100%'));
    // Exactly ONE real prequalify() per visit, even though React Strict Mode
    // (dev) runs this effect twice — a second concurrent call once produced
    // 10 duplicate offers instead of 5 (the backend is now atomic against it
    // too). The request lives in a ref; every run of the effect re-attaches
    // its own navigation to it. (A plain "already started → return" guard
    // broke this: the first run's cleanup cancelled the only redirect, so the
    // page sat on this loader forever in dev.)
    if (!requestRef.current) {
      const start = Date.now();
      requestRef.current = prequalifyWithSearch(applicationId)
        .then(({ offers, revasureSearching }) => {
          offerCountRef.current = offers?.length ?? 0;
          revasureRef.current = revasureSearching;
        })
        .catch((e) => {
          // Mirrors finding.tsx: failure/empty results are rendered by the
          // offers screen itself (Empty state), never a separate error screen.
          setError(e instanceof Error ? e.message : null);
        })
        .then(() => new Promise<void>((r) => setTimeout(r, Math.max(0, MIN_DISPLAY_MS - (Date.now() - start)))));
    }
    let cancelled = false;
    requestRef.current.then(() => {
      // replace, not push: this loading screen is a transient gate (like
      // OTP verify), not a real page — with push, the browser's Back
      // button from Offers landed here, re-fired a real prequalify()
      // call on remount, and auto-forwarded straight back to Offers, a
      // dead loop instead of a real "back".
      if (cancelled) return;
      void continueOrShowOffers();
    });

    // No offers, for whatever reason: never stop on "not eligible". Show the pop-up while a fresh Yubi
    // link is minted, then go there (Continue goes sooner). Yubi off / unreachable → the offers page.
    async function continueOrShowOffers() {
      const enabled = await fetchAltOffersEnabled();
      if (cancelled) return;
      // Revasure's lenders are still being asked: the offers page waits for them ("Checking more
      // lenders…") before anything else, so no partner pop-up here.
      if (revasureRef.current || !shouldContinueToAltOffers({ offerCount: offerCountRef.current, altOffersEnabled: enabled, applicationId })) {
        router.replace('/apply/offers');
        return;
      }
      setFallback(true);
      const shownAt = Date.now();
      const alt = await requestAltOffer(applicationId!).catch(() => null);
      if (cancelled) return;
      const url = alt?.available ? alt.redirectUrl : null;
      if (!url) {
        router.replace('/apply/offers');
        return;
      }
      let gone = false;
      const go = () => {
        if (gone || cancelled) return;
        gone = true;
        // Back from the partner journey should land on the offers page (Retry / Get more offers),
        // not on this loader, which would run the check again and bounce straight back.
        window.history.replaceState(window.history.state, '', '/apply/offers');
        try {
          sessionStorage.setItem(AUTO_CONTINUE_KEY, '1'); // back at /partner/return: no "Did you proceed?" question
        } catch {
          /* private mode — the return page simply asks as before */
        }
        window.location.assign(url);
      };
      proceedRef.current = go;
      setTimeout(go, Math.max(0, FALLBACK_POPUP_MS - (Date.now() - shownAt)));
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [sessionReady, applicationId, router]);

  return (
    <ApplyShell stepLabel={t.stepLabel} center accountUser={accountUser}>
      <div className="flex flex-col items-center gap-6">
        <div className="relative flex h-[220px] w-[220px] items-center justify-center">
          <svg viewBox="0 0 260 260" className="animate-spin-slow absolute inset-0 h-full w-full">
            <circle cx="130" cy="130" r="116" fill="none" stroke="var(--mint)" strokeOpacity="0.4" strokeWidth="2" strokeDasharray="1 10" strokeLinecap="round" />
            <circle cx="130" cy="14" r="5" fill="var(--mint)" />
          </svg>
          <span className="animate-soft-ping bg-mint/15 absolute h-40 w-40 rounded-full" aria-hidden />
          <div className="bg-brand-gradient relative grid h-24 w-24 place-items-center rounded-3xl text-3xl font-extrabold text-white shadow-[var(--shadow-float)]">
            S
          </div>
          <span className="animate-twinkle text-mint absolute top-3 right-6 text-lg" aria-hidden>
            ✨
          </span>
          <span className="animate-twinkle text-primary absolute bottom-10 left-2 text-sm" style={{ animationDelay: '500ms' }} aria-hidden>
            ✦
          </span>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold">{t.title}</h1>
          <p className="text-muted-foreground mt-2 text-sm">{t.subtitle}</p>
        </div>

        <div className="bg-border h-2 w-[86%] max-w-xs overflow-hidden rounded-full">
          <div className="bg-brand-gradient h-full rounded-full transition-[width] duration-[2400ms] ease-out" style={{ width: fillWidth }} />
        </div>

        <div className="flex items-center gap-2.5">
          <span className="bg-mint grid h-7 w-7 place-items-center rounded-full text-white">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <span className="text-sm font-bold">{t.checking}</span>
        </div>

        {error && !fallback && <p className="text-danger text-xs font-semibold">{error}</p>}

        <div className="bg-accent mt-4 flex w-full items-center gap-3.5 rounded-2xl p-4 text-left">
          <span className="bg-mint/20 grid h-10 w-10 shrink-0 place-items-center rounded-full">
            <LockKeyhole className="text-primary h-4 w-4" />
          </span>
          <div>
            <div className="text-sm font-bold">{t.safeTitle}</div>
            <div className="text-muted-foreground text-xs">{t.safeBody}</div>
          </div>
        </div>
      </div>

      {fallback && (
        <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(10,63,65,0.45)] px-5" role="dialog" aria-modal="true" aria-labelledby="offers-fallback-title" aria-busy="true">
          <div className="bg-background flex w-full max-w-sm flex-col items-center rounded-3xl px-6 py-7 text-center shadow-[var(--shadow-float)]">
            <Loader2 className="text-primary h-9 w-9 animate-spin" aria-hidden />
            <h2 id="offers-fallback-title" className="mt-4 text-lg leading-snug font-extrabold">
              {t.fallbackTitle}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">{t.fallbackSub}</p>
            <button
              type="button"
              onClick={() => proceedRef.current()}
              className="bg-primary mt-5 w-full rounded-full py-3 text-sm font-bold text-white"
            >
              {t.fallbackContinue}
            </button>
          </div>
        </div>
      )}
    </ApplyShell>
  );
}
