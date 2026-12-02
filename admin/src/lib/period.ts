// Shared date-range period filter (Any time / Today / Yesterday / Last 7 / Last
// 30 / custom). Every period is in INDIA calendar days (Asia/Kolkata, UTC+05:30,
// no DST), whatever the viewer's own timezone, the same as the Dashboard and App
// Downloads (server dashboardGraphs.ts dailyWindow / installAnalytics.ts installWindow):
// "Last 7 days" = today and the 6 India days before it, from India midnight.
// Ranges are sent to the API as ISO instants; the server filters `gte from` / `lte to`.
// Periods that run up to now (today, 7d, 30d) have NO `to`, so a page that stays
// open and refreshes keeps picking up new rows instead of stopping at a frozen "now".

export type Period = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export const PERIODS: { key: Period; label: string }[] = [
  { key: 'all', label: 'Any time' },
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'custom', label: 'Date range' },
];

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** India midnight (as a UTC instant in ms) of the India day `daysBack` days before the one `now` falls in. */
function istMidnight(now: Date, daysBack = 0): number {
  const istDayStart = Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
  return istDayStart - IST_OFFSET_MS - daysBack * DAY_MS;
}

/** A date input value (YYYY-MM-DD) as India midnight of that day, in ms; null if invalid. */
function ymdIstStart(ymd: string): number | null {
  if (!YMD.test(ymd)) return null;
  const t = Date.parse(`${ymd}T00:00:00.000+05:30`);
  return Number.isNaN(t) ? null : t;
}

const iso = (ms: number) => new Date(ms).toISOString();

export function computeRange(period: Period, cFrom = '', cTo = ''): { from?: string; to?: string } {
  const now = new Date();
  if (period === 'all') return {};
  if (period === 'today') return { from: iso(istMidnight(now)) };
  if (period === 'yesterday') return { from: iso(istMidnight(now, 1)), to: iso(istMidnight(now) - 1) };
  if (period === '7d') return { from: iso(istMidnight(now, 6)) };
  if (period === '30d') return { from: iso(istMidnight(now, 29)) };
  const out: { from?: string; to?: string } = {};
  const f = ymdIstStart(cFrom);
  const t = ymdIstStart(cTo);
  if (f != null) out.from = iso(f);
  if (t != null) out.to = iso(t + DAY_MS - 1);
  return out;
}
