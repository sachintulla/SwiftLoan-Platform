'use client';

import { useEffect, useState } from 'react';
import { Landmark } from 'lucide-react';
import { useCopy } from '@/lib/i18n';
import { applyOffersCopy } from '@/i18n/apply-offers';

/** What the server reports about the running Revasure search (GET /api/applications/:id → revasureOffers). */
export interface RevasureSearchInfo {
  startedAt?: string;
  lendersAsked?: number;
  offerCount?: number;
}

const EXPECTED_MS = 75_000;

/** Progress shown on the bar: grows with time, never reaches the end while still searching (same as the app). */
export function searchProgress(elapsedMs: number): number {
  if (!(elapsedMs > 0)) return 0.05;
  return Math.min(0.95, 0.05 + (elapsedMs / EXPECTED_MS) * 0.9);
}

/**
 * "Finding more offers for you" while Revasure's lenders are still being asked: spinner, live counts,
 * a progress bar and a placeholder card where the new offers will appear (they are listed first).
 */
export function RevasureSearchCard({ info }: { info: RevasureSearchInfo | null }) {
  const t = useCopy(applyOffersCopy);
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const started = info?.startedAt ? Date.parse(info.startedAt) : NaN;
  const elapsed = now - (Number.isFinite(started) ? Math.min(started, mountedAt) : mountedAt);
  const pct = Math.round(searchProgress(elapsed) * 100);
  const found = info?.offerCount ?? 0;
  const asked = info?.lendersAsked ?? 0;
  const line = found > 0 ? t.rsFound(found) : asked > 0 ? t.rsChecked(asked) : t.rsAsking;

  return (
    <div className="border-primary bg-accent flex flex-col gap-3 rounded-2xl border-[1.5px] border-dashed p-4" role="status" aria-busy="true">
      <div className="flex items-center gap-3">
        <span className="bg-card grid h-10 w-10 shrink-0 place-items-center rounded-full">
          <span className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
        </span>
        <div>
          <div className="text-[15px] font-extrabold">{t.rsTitle}</div>
          <div className="text-primary mt-0.5 text-xs font-semibold">{line}</div>
        </div>
      </div>
      <div className="bg-card h-1.5 overflow-hidden rounded-full">
        <div className="bg-primary h-1.5 rounded-full transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-muted-foreground text-xs">{t.rsTakes}</p>
      <div className="bg-card flex animate-pulse items-center gap-3 rounded-xl p-3" aria-hidden="true">
        <span className="bg-muted text-muted-foreground grid h-10 w-10 place-items-center rounded-xl">
          <Landmark className="h-4 w-4" />
        </span>
        <div className="flex flex-1 flex-col gap-2">
          <span className="bg-muted h-2.5 w-1/2 rounded" />
          <span className="bg-muted h-2.5 w-4/5 rounded" />
          <span className="bg-muted h-2.5 w-1/3 rounded" />
        </div>
      </div>
    </div>
  );
}
