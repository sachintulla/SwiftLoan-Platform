'use client';
// "From ad to Apply": Meta's counts as a row of steps with simple line icons, numbers that count up, cards that fade in
// one after another, in two rows with an animated › between the steps. Motion is skipped for people who ask for reduced motion.
import { useEffect, useRef, useState } from 'react';
import { count, eachText } from '@/lib/metaCosts';

export type FlowIcon = 'eye' | 'users' | 'pointer' | 'store' | 'download' | 'phone' | 'userCheck' | 'tag' | 'send';
export interface FlowStep { label: string; n: number | null | undefined; icon: FlowIcon; key?: boolean; noCost?: boolean }

const PATHS: Record<FlowIcon, string> = {
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8',
  pointer: 'M9 9l11 4.5-4.6 1.6L13.8 20 9 9Z M5 5l2 2 M3 10h2.5 M10 3v2.5',
  store: 'M4 7h16l-1.2 12.1a2 2 0 0 1-2 1.9H7.2a2 2 0 0 1-2-1.9L4 7Z M9 10V6a3 3 0 0 1 6 0v4',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z M11 18h2',
  userCheck: 'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M16 11l2 2 4-4',
  tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z M7.5 7.5h.01',
  send: 'M22 2 11 13 M22 2l-7 20-4-9-9-4 20-7Z',
};

function Icon({ name }: { name: FlowIcon }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name].split(' M').map((d, i) => <path key={i} d={i ? `M${d}` : d} />)}
    </svg>
  );
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts from 0 up to `to` over `ms`, starting after `delay`. Jumps straight to the number with reduced motion. */
function useCountUp(to: number, delay: number, ms = 900): number {
  const [v, setV] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    if (reduced()) { setV(to); return; }
    let start = 0;
    const tick = (t: number) => {
      if (!start) start = t;
      const p = Math.min(1, (t - start) / ms);
      setV(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    const timer = setTimeout(() => { raf.current = requestAnimationFrame(tick); }, delay);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf.current); };
  }, [to, delay, ms]);
  return v;
}

function Step({ s, i, spend }: { s: FlowStep; i: number; spend: number }) {
  const shown = useCountUp(s.n ?? 0, i * 80);
  const cost = s.noCost || s.n == null ? '' : eachText(spend, s.n);
  return (
    <div className={`mf-step${s.key ? ' is-key' : ''}`} style={{ animationDelay: `${i * 80}ms` }}>
      <span className="mf-icon"><Icon name={s.icon} /></span>
      <span className="mf-label">{s.label}</span>
      <span className="mf-value">{s.n == null ? '—' : count(shown)}</span>
      <span className="mf-cost">{cost || ' '}</span>
    </div>
  );
}

/** Three chevrons, light → medium → dark, lighting up one after another towards the right. */
function Arrow() {
  return (
    <span className="mf-arrow" aria-hidden>
      {[0, 1, 2].map((k) => (
        <svg key={k} className={`mf-chev mf-chev-${k}`} viewBox="0 0 12 24" width="12" height="24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 5l6 7-6 7" />
        </svg>
      ))}
    </span>
  );
}

/** One row of steps with the three-shade arrow between them. */
export default function MetaFlow({ steps, spend }: { steps: FlowStep[]; spend: number }) {
  const rows = [steps];
  return (
    <div className="mf" aria-label="From ad to Apply, Meta's counts">
      {rows.map((part, r) => (
        <ol key={r} className="mf-row" style={{ gridTemplateColumns: `repeat(${part.length}, minmax(0, 1fr))` }}>
          {part.map((s, j) => (
            <li key={s.label} className="mf-cell">
              {j > 0 && <Arrow />}
              <Step s={s} i={r * 5 + j} spend={spend} />
            </li>
          ))}
        </ol>
      ))}
    </div>
  );
}
