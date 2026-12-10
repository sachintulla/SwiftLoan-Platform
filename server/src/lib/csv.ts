const IST_OFFSET_MS = 330 * 60_000;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A date as India time, "2026-12-10 12:31:05" (SL-116, 2026-12-10): every admin screen shows India time, and the CSV
 * used to write UTC (`toISOString`), so an export disagreed with the page it came from. This form also sorts as text and
 * Excel/Sheets read it as a date and time.
 */
export function istDateTime(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`;
}

/** RFC 4180 escaping, plus a guard against spreadsheet formula injection. Dates are written in India time. */
export function csvCell(v: unknown): string {
  if (v == null) return '';
  let s = v instanceof Date ? istDateTime(v) : String(v);
  // A cell starting =, +, - or @ is executed as a formula by Excel/Sheets when
  // the file is opened — a lead named "=cmd|..." would run on the operator's
  // machine. Prefixing a quote neutralises it.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
}
