'use client';
// The ONE date filter of the admin. A single button; click it for quick choices and two calendars side by side, each
// with its own arrows, month list and year list. Click a start day, then an end day: onChange fires on that second
// click (and on a quick choice), with no Apply button. Days are India days (YYYY-MM-DD). Rules: lib/dateRange.ts.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  buttonText, CUSTOM, dayState, FIRST_YEAR, formatDay, isYmd, istToday, monthIndex, monthOf, monthShape, moveMonth, MONTH_NAMES, MONTH_SHORT,
  openingView, orderDays, presetRange, WEEKDAYS, yearOf, ymdOf, type CalendarView, type DatePreset, type DateRangeValue,
} from '@/lib/dateRange';
import './dateRange.css';

export type { DatePreset, DateRangeValue } from '@/lib/dateRange';

interface Props {
  value: DateRangeValue;
  /** Called when a quick choice is clicked, when the second day of a range is clicked, and when the dates are cleared. */
  onChange: (value: DateRangeValue) => void;
  /** The quick choices, in order. "Custom dates" is the calendar itself and is not listed here. */
  presets: DatePreset[];
  /** The quick choice the × button goes back to (and for which no × is shown). Default: the first one. */
  defaultPreset?: string;
  /** Today's India day, when the server gave one. Default: worked out in the browser. */
  today?: string;
  /** The days a quick choice covers, for the grey text on the button, when the page's keys are its own. */
  rangeOf?: (key: string, today: string) => { from: string; to: string } | null;
  /** First year in the year list. */
  firstYear?: number;
  className?: string;
  ariaLabel?: string;
}

type Menu = { side: 'left' | 'right'; kind: 'month' | 'year' } | null;

const Caret = () => (
  <svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 1l4 4 4-4" /></svg>
);

export default function DateRangeFilter({ value, onChange, presets, defaultPreset, today: todayProp, rangeOf = presetRange, firstYear = FIRST_YEAR, className, ariaLabel = 'Choose dates' }: Props) {
  const today = isYmd(todayProp) ? todayProp : istToday();
  const first = firstYear * 12;
  const fallback = defaultPreset ?? presets[0]?.key ?? 'all';

  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(''); // first clicked day, while the end day is not chosen yet
  const [hover, setHover] = useState('');
  const [menu, setMenu] = useState<Menu>(null);
  const [view, setView] = useState<CalendarView>(() => openingView(value, today, first));
  const [side, setSide] = useState<'left' | 'right'>('left');
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const close = () => { setOpen(false); setStart(''); setHover(''); setMenu(null); };
  const toggle = () => {
    if (open) return close();
    setView(openingView(value, today, first)); setStart(''); setHover(''); setMenu(null); setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const down = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (menu) setMenu(null); else close(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, menu]);

  // Keep the panel on screen: hang it from the button's right edge when the left-hung panel would run off the page.
  useLayoutEffect(() => {
    if (!open || !root.current || !pop.current) return;
    const btn = root.current.getBoundingClientRect();
    const width = pop.current.offsetWidth;
    setSide(btn.left + width > window.innerWidth - 8 && btn.right - width >= 8 ? 'right' : 'left');
  }, [open]);

  const pickDay = (day: string) => {
    setMenu(null);
    if (!start) { setStart(day); setHover(''); return; }
    const r = orderDays(start, day);
    close();
    onChange({ preset: CUSTOM, from: r.from, to: r.to });
  };
  const pickPreset = (key: string) => { close(); onChange({ preset: key, from: '', to: '' }); };

  // What is shaded: the range being picked, else the applied one (a quick choice's own days when they are known).
  const shown = start
    ? { from: start, to: hover }
    : value.preset === CUSTOM
      ? { from: isYmd(value.from) ? value.from : '', to: isYmd(value.to) ? value.to : '' }
      : (rangeOf(value.preset, today) ?? { from: '', to: '' });

  const text = buttonText(value, presets, today, rangeOf);
  const cleared = value.preset === fallback;
  const lastMonth = monthOf(today);

  const calendar = (which: 'left' | 'right') => {
    const month = view[which];
    const { lead, days } = monthShape(month);
    const y = yearOf(month), m = monthIndex(month);
    const isOpen = (kind: 'month' | 'year') => menu?.side === which && menu.kind === kind;
    const flip = (kind: 'month' | 'year') => setMenu(isOpen(kind) ? null : { side: which, kind });
    const go = (to: number) => { setView((v) => moveMonth(v, which, to, today, first)); setMenu(null); };
    const years: number[] = [];
    for (let yy = yearOf(lastMonth); yy >= firstYear; yy -= 1) years.push(yy);
    return (
      <div className="dr-month" key={which}>
        <div className="dr-head">
          <button type="button" className="dr-nav" disabled={month <= first} aria-label="Previous month" onClick={() => go(month - 1)}>‹</button>
          <div className="dr-pick">
            <button type="button" className={`dr-sel${isOpen('month') ? ' on' : ''}`} aria-label="Choose month" aria-expanded={isOpen('month')} onClick={() => flip('month')}>{MONTH_NAMES[m]}<Caret /></button>
            <button type="button" className={`dr-sel${isOpen('year') ? ' on' : ''}`} aria-label="Choose year" aria-expanded={isOpen('year')} onClick={() => flip('year')}>{y}<Caret /></button>
          </div>
          <button type="button" className="dr-nav" disabled={month >= lastMonth} aria-label="Next month" onClick={() => go(month + 1)}>›</button>
        </div>
        {isOpen('month') && (
          <div className="dr-menu" role="listbox" aria-label="Month">
            <div className="dr-menu-title">Month</div>
            {MONTH_SHORT.map((name, i) => (
              <button type="button" key={name} role="option" aria-selected={i === m} className={`dr-opt${i === m ? ' on' : ''}`} disabled={y * 12 + i > lastMonth || y * 12 + i < first} onClick={() => go(y * 12 + i)}>{name}</button>
            ))}
          </div>
        )}
        {isOpen('year') && (
          <div className="dr-menu" role="listbox" aria-label="Year">
            <div className="dr-menu-title">Year</div>
            {years.map((yy) => (
              <button type="button" key={yy} role="option" aria-selected={yy === y} className={`dr-opt${yy === y ? ' on' : ''}`} onClick={() => go(yy * 12 + m)}>{yy}</button>
            ))}
          </div>
        )}
        <div className="dr-grid" onMouseLeave={() => setHover('')}>
          {WEEKDAYS.map((d) => <div className="dr-dow" key={d}>{d}</div>)}
          {Array.from({ length: lead }, (_, i) => <span className="dr-day blank" key={`b${i}`} />)}
          {Array.from({ length: days }, (_, i) => {
            const day = ymdOf(month, i + 1);
            const s = dayState(day, shown.from, shown.to, today);
            const cls = ['dr-day', s.future && 'future', s.today && 'today', s.start && 'start', s.end && 'end', s.inside && 'in'].filter(Boolean).join(' ');
            return (
              <button type="button" key={day} className={cls} disabled={s.future} aria-label={formatDay(day)} aria-pressed={s.start || s.end}
                onClick={() => pickDay(day)} onMouseEnter={() => { if (start && !menu) setHover(day); }}>
                <span>{i + 1}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className={`dr${className ? ` ${className}` : ''}`} ref={root}>
      <button type="button" className="dr-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`${ariaLabel}: ${text.main}`} onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></svg>
        <span className="dr-main-text">{text.main}</span>
        {text.sub && <span className="dr-sub">{text.sub}</span>}
        {cleared
          ? <span className="dr-caret"><Caret /></span>
          : <span className="dr-clear" role="button" tabIndex={0} title="Clear dates" aria-label="Clear dates"
              onClick={(e) => { e.stopPropagation(); pickPreset(fallback); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pickPreset(fallback); } }}>×</span>}
      </button>
      {open && (
        <div className={`dr-pop${side === 'right' ? ' right' : ''}`} role="dialog" aria-label={ariaLabel} ref={pop}>
          <div className="dr-presets">
            <div className="dr-presets-title">Quick choices</div>
            {presets.map((p) => (
              <button type="button" key={p.key} className={`dr-preset${!start && value.preset === p.key ? ' on' : ''}`} onClick={() => pickPreset(p.key)}>{p.label}</button>
            ))}
          </div>
          <div className="dr-main">
            <div className="dr-months">{calendar('left')}{calendar('right')}</div>
            <div className="dr-hint">{start ? 'Now click the end day' : 'Click a start day, then an end day'} · India time</div>
          </div>
        </div>
      )}
    </div>
  );
}
