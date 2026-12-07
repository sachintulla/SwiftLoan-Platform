// Rules of the shared admin date filter (components/dateRange/DateRangeFilter.tsx). Pure, tested in dateRange.test.ts.
// Every day is an INDIA calendar day written as YYYY-MM-DD, whatever the viewer's own timezone (same as lib/period.ts).
// A month is a whole number, year * 12 + month (0 = January), so "the month before" is minus one.

export interface DateRangeValue {
  /** A quick choice's key, or 'custom' when the days were picked on the calendar. */
  preset: string;
  /** First and last day (YYYY-MM-DD) of a custom range; '' for a quick choice. */
  from: string;
  to: string;
}
export interface DatePreset { key: string; label: string }

export const CUSTOM = 'custom';
export const FIRST_YEAR = 2024;

const IST_OFFSET_MS = 330 * 60_000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES: readonly string[] = MONTHS;
export const MONTH_SHORT: readonly string[] = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS: readonly string[] = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (ymd: string) => { const m = YMD.exec(ymd); return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN; };
const fromUtc = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

export const isYmd = (s: string | null | undefined): s is string => !!s && !Number.isNaN(utc(s));

/** The India day `now` falls in. */
export function istToday(now: Date = new Date()): string {
  return fromUtc(now.getTime() + IST_OFFSET_MS);
}

export function addDays(ymd: string, n: number): string {
  return fromUtc(utc(ymd) + n * 86_400_000);
}

export const ymdOf = (month: number, day: number) => `${Math.floor(month / 12)}-${pad((month % 12) + 1)}-${pad(day)}`;
export const monthOf = (ymd: string) => Number(ymd.slice(0, 4)) * 12 + Number(ymd.slice(5, 7)) - 1;
export const yearOf = (month: number) => Math.floor(month / 12);
export const monthIndex = (month: number) => month % 12;

/** Blank cells before day 1 (weeks start on Monday) and how many days the month has. */
export function monthShape(month: number): { lead: number; days: number } {
  const y = yearOf(month), m = monthIndex(month);
  return { lead: (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7, days: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() };
}

/** "7 Dec 2026" */
export function formatDay(ymd: string): string {
  return `${Number(ymd.slice(8, 10))} ${MONTH_SHORT[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;
}
const formatDayShort = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTH_SHORT[Number(ymd.slice(5, 7)) - 1]}`;

/** "1 – 7 Dec 2026" style text for a range; a single day is just that day. */
export function formatRange(from: string, to: string): string {
  if (from === to) return formatDay(from);
  return `${from.slice(0, 4) === to.slice(0, 4) ? formatDayShort(from) : formatDay(from)} – ${formatDay(to)}`;
}

/**
 * The days a well-known quick choice covers, for the small grey text on the button. Null for a key it does not know
 * (the button then shows the label alone) and for "all time".
 */
export function presetRange(key: string, today: string): { from: string; to: string } | null {
  const k = key.toLowerCase();
  if (k === 'today' || k === '1' || k === '1d') return { from: today, to: today };
  if (k === 'yesterday') { const y = addDays(today, -1); return { from: y, to: y }; }
  const n = /^(?:last)?_?(\d+)d?$/.exec(k);
  if (n && Number(n[1]) > 1) return { from: addDays(today, 1 - Number(n[1])), to: today };
  if (k === 'month' || k === 'this_month') return { from: ymdOf(monthOf(today), 1), to: today };
  if (k === 'last_month' || k === 'lastmonth') { const m = monthOf(today) - 1; return { from: ymdOf(m, 1), to: ymdOf(m, monthShape(m).days) }; }
  return null;
}

/** What the button says: the main words, and the days in grey when a quick choice has known days. */
export function buttonText(value: DateRangeValue, presets: DatePreset[], today: string, rangeOf: (key: string, today: string) => { from: string; to: string } | null = presetRange): { main: string; sub: string } {
  if (value.preset === CUSTOM) {
    if (isYmd(value.from) && isYmd(value.to)) return { main: formatRange(value.from, value.to), sub: '' };
    if (isYmd(value.from)) return { main: `From ${formatDay(value.from)}`, sub: '' };
    if (isYmd(value.to)) return { main: `Until ${formatDay(value.to)}`, sub: '' };
    return { main: 'Custom dates', sub: '' };
  }
  const p = presets.find((x) => x.key === value.preset);
  const r = rangeOf(value.preset, today);
  return { main: p?.label ?? 'Dates', sub: r ? formatRange(r.from, r.to) : '' };
}

/** Two clicked days as a range, whichever was clicked first. */
export function orderDays(a: string, b: string): { from: string; to: string } {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

export interface CalendarView { left: number; right: number }

/** The months shown when the panel opens: a range's own start and end months; otherwise last month and this month. */
export function openingView(value: DateRangeValue, today: string, first = FIRST_YEAR * 12): CalendarView {
  const last = monthOf(today);
  const clamp = (m: number) => Math.min(last, Math.max(first, m));
  if (value.preset === CUSTOM && isYmd(value.from) && isYmd(value.to) && monthOf(value.from) !== monthOf(value.to)) {
    return { left: clamp(monthOf(value.from)), right: clamp(monthOf(value.to)) };
  }
  const anchor = value.preset === CUSTOM && isYmd(value.to) ? value.to : value.preset === CUSTOM && isYmd(value.from) ? value.from : today;
  const right = Math.max(first + 1, clamp(monthOf(anchor)));
  return { left: right - 1, right };
}

/**
 * Move ONE calendar to `month`. The other stays where it is, unless the two would show the same month or cross over:
 * then it steps to the month next to the one that moved.
 */
export function moveMonth(view: CalendarView, side: 'left' | 'right', month: number, today: string, first = FIRST_YEAR * 12): CalendarView {
  const last = monthOf(today);
  const clamp = (m: number) => Math.min(last, Math.max(first, m));
  let left = side === 'left' ? clamp(month) : view.left;
  let right = side === 'right' ? clamp(month) : view.right;
  if (left >= right) {
    if (side === 'left') right = clamp(left + 1); else left = clamp(right - 1);
    if (left >= right) { if (right > first) left = right - 1; else right = left + 1; }
  }
  return { left, right };
}

/** How one day cell is drawn. `other` = the end day, or the day under the mouse while the end is not chosen yet. */
export function dayState(day: string, start: string, other: string, today: string): { start: boolean; end: boolean; inside: boolean; future: boolean; today: boolean } {
  const lo = start && other && other < start ? other : start;
  const hi = start && other && other < start ? start : other;
  return {
    start: !!lo && day === lo,
    end: (!!hi && day === hi) || (!!lo && !hi && day === lo),
    inside: !!lo && !!hi && day > lo && day < hi,
    future: day > today,
    today: day === today,
  };
}
