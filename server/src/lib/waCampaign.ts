/**
 * WhatsApp campaigns built in the admin dashboard: the rules (pure: no database, no network; tested in waCampaign.test.ts).
 *
 * A campaign = one approved template + an uploaded list + a pace. The pace is two numbers:
 *   every `intervalSeconds`, up to `concurrency` messages go out.
 * So "one message every 10 seconds" is interval 10, concurrency 1; "5 at a time, every 10 seconds" is interval 10, concurrency 5.
 * The gap between two batches is never SHORTER than the interval (the runner sets the next slot from the moment it sends).
 *
 * DB side and the sender: waCampaignRunner.ts. API: modules/adminCampaigns.routes.ts.
 */
import * as XLSX from 'xlsx';

/* ───────────────────────────── limits ───────────────────────────── */

export const CAMPAIGN_LIMITS = Object.freeze({
  nameMax: 80,
  descriptionMax: 300,
  /** Rows read from one sheet. More than this and the upload is refused, so a wrong file cannot queue a city. */
  maxRecipients: 20_000,
  intervalMin: 1,
  intervalMax: 3_600,
  concurrencyMin: 1,
  concurrencyMax: 50,
  variableMax: 400,
  /** This many sends failing one after another pauses the campaign (a wrong template, billing, the provider down). */
  failuresBeforePause: 5,
  /** A recipient left in "sending" this long means the server stopped mid-send. It is closed as failed, never sent again. */
  stuckSendingMs: 3 * 60_000,
});

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const RECIPIENT_STATUSES = ['pending', 'sending', 'sent', 'failed', 'skipped'] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];

/* ───────────────────────────── phone numbers ───────────────────────────── */

/**
 * An Indian mobile number as digits with the country code (919876543210), or null. Accepts 9876543210, 09876543210,
 * 919876543210, +91 98765 43210, and a number a spreadsheet turned into 9.19876543210E11.
 */
export function campaignPhone(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  // Excel shows a long number as 9.19876543210E+11 when the column is narrow.
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) s = n.toFixed(0);
  }
  // "9876543210.0" from a number cell.
  s = s.replace(/\.0+$/, '');
  let d = s.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length !== 10 || !/^[6-9]/.test(d)) return null;
  return `91${d}`;
}

/* ───────────────────────────── reading the sheet ───────────────────────────── */

export interface Sheet {
  /** Column headings, as written (blank headings become "Column C"). */
  columns: string[];
  /** One array per row, same order as `columns`, every cell as trimmed text. */
  rows: string[][];
  /** The file has no heading row (its first row already holds a phone number): row numbers then start at 1. */
  headless: boolean;
}

const cellText = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const colLetter = (i: number): string => XLSX.utils.encode_col(i);

/** True when the first row looks like data (a phone number in it), i.e. the sheet has no heading row. */
function firstRowIsData(first: string[]): boolean {
  return first.some((c) => campaignPhone(c) !== null);
}

/** Read an uploaded .xlsx / .xls / .csv into headings + rows. Empty rows are dropped. Throws a plain-words Error on a bad file. */
export function parseSheet(buffer: Buffer): Sheet {
  let grid: unknown[][];
  try {
    // raw:true keeps a CSV number exactly as typed (no 9.19E+11).
    const wb = XLSX.read(buffer, { type: 'buffer', raw: true });
    const name = wb.SheetNames[0];
    if (!name) throw new Error('empty');
    grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', blankrows: false, raw: true });
  } catch {
    throw new Error('This file could not be read. Upload an Excel (.xlsx, .xls) or CSV file.');
  }
  const all = grid.map((r) => (Array.isArray(r) ? r.map(cellText) : [])).filter((r) => r.some((c) => c !== ''));
  if (!all.length) throw new Error('The file has no rows.');
  const width = Math.max(...all.map((r) => r.length));
  const pad = (r: string[]) => (r.length === width ? r : [...r, ...Array(width - r.length).fill('')]);

  const headless = firstRowIsData(all[0]);
  const columns = headless
    ? Array.from({ length: width }, (_, i) => `Column ${colLetter(i)}`)
    : pad(all[0]).map((h, i) => h || `Column ${colLetter(i)}`);
  const rows = (headless ? all : all.slice(1)).map(pad);
  if (!rows.length) throw new Error('The file has a heading row but no people under it.');
  return { columns, rows, headless };
}

/** Which column most likely holds the mobile number / the name: by heading first, then by what the cells look like. */
export function guessColumns(sheet: Sheet): { phone: number | null; name: number | null } {
  const head = sheet.columns.map((c) => c.toLowerCase());
  const byHead = (re: RegExp) => { const i = head.findIndex((h) => re.test(h)); return i >= 0 ? i : null; };
  const sample = sheet.rows.slice(0, 50);
  let phone = byHead(/phone|mobile|number|whatsapp|msisdn|contact/);
  if (phone === null || !sample.some((r) => campaignPhone(r[phone as number]))) {
    let best = -1; let bestHits = 0;
    sheet.columns.forEach((_, i) => {
      const hits = sample.filter((r) => campaignPhone(r[i])).length;
      if (hits > bestHits) { best = i; bestHits = hits; }
    });
    phone = best >= 0 ? best : null;
  }
  let name = byHead(/^(first.?name|name|customer.?name|full.?name|customer)$/);
  if (name === null) name = byHead(/name/);
  if (name === phone) name = null;
  return { phone, name };
}

/* ───────────────────────────── from sheet to recipients ───────────────────────────── */

/** Where one template variable ({{1}}, {{2}}…) takes its value: a column of the sheet, or the same typed text for everyone. */
export type VariableSource = { kind: 'column'; column: number } | { kind: 'fixed'; value: string };

export interface Mapping {
  phoneColumn: number;
  /** Optional: only used to show a name beside the number in the dashboard. */
  nameColumn: number | null;
  /** One entry per template variable, in order. */
  variables: VariableSource[];
}

export interface RecipientDraft { rowNumber: number; phone: string; name: string | null; variables: string[] }
export type RowProblem = 'missing_phone' | 'invalid_phone' | 'duplicate' | 'empty_variable';
export interface RowIssue { rowNumber: number; phone: string; problem: RowProblem; detail: string }

export interface BuildResult { recipients: RecipientDraft[]; issues: RowIssue[] }

const PROBLEM_TEXT: Record<RowProblem, string> = {
  missing_phone: 'No mobile number in this row',
  invalid_phone: 'Not a valid Indian mobile number',
  duplicate: 'This number is already in the list (kept once)',
  empty_variable: 'A value the message needs is empty',
};

/**
 * Turn the sheet into the people to message. A row is left out (and listed in `issues`) when its number is missing or invalid,
 * when the number was already seen, or when a variable the template needs would be blank (WhatsApp refuses an empty variable).
 * `rowNumber` is the row as the admin sees it in Excel (heading = 1), and is the sending order.
 */
export function buildRecipients(sheet: Sheet, mapping: Mapping): BuildResult {
  const recipients: RecipientDraft[] = [];
  const issues: RowIssue[] = [];
  const seen = new Set<string>();
  const offset = sheet.headless ? 1 : 2;
  sheet.rows.forEach((row, i) => {
    const rowNumber = i + offset;
    const rawPhone = cellText(row[mapping.phoneColumn]);
    const issue = (problem: RowProblem, detail = PROBLEM_TEXT[problem]) => issues.push({ rowNumber, phone: rawPhone, problem, detail });
    if (!rawPhone) return issue('missing_phone');
    const phone = campaignPhone(rawPhone);
    if (!phone) return issue('invalid_phone');
    if (seen.has(phone)) return issue('duplicate');
    const variables = mapping.variables.map((v) => (v.kind === 'fixed' ? v.value.trim() : cellText(row[v.column])).slice(0, CAMPAIGN_LIMITS.variableMax));
    const blank = variables.findIndex((v) => v === '');
    if (blank >= 0) return issue('empty_variable', `Nothing to put in {{${blank + 1}}} for this row`);
    seen.add(phone);
    const name = mapping.nameColumn === null ? null : cellText(row[mapping.nameColumn]).slice(0, 120) || null;
    recipients.push({ rowNumber, phone, name, variables });
  });
  return { recipients, issues };
}

/* ───────────────────────────── settings ───────────────────────────── */

export interface CampaignInput {
  name?: unknown; description?: unknown; templateName?: unknown; language?: unknown; category?: unknown; templateBody?: unknown;
  variableCount?: unknown; intervalSeconds?: unknown; concurrency?: unknown; respectCallingHours?: unknown; mapping?: unknown;
}
export interface CampaignSettings {
  name: string; description: string | null; templateName: string; language: string; category: string | null; templateBody: string | null;
  variableCount: number; intervalSeconds: number; concurrency: number; respectCallingHours: boolean; mapping: Mapping;
}
export type SettingsResult = { ok: true; settings: CampaignSettings } | { ok: false; errors: Record<string, string> };

const CATEGORIES = ['UTILITY', 'MARKETING', 'AUTHENTICATION'];
const int = (v: unknown): number | null => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isInteger(n) ? n : null; };

/** How many {{n}} a template text uses (the highest n). */
export function variablesInBody(body: string): number {
  let max = 0;
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** The template text with each {{n}} replaced; a missing value stays as {{n}} so the gap is visible. */
export function fillTemplate(body: string, values: readonly string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n) => values[Number(n) - 1] || whole);
}

export function paceProblem(intervalSeconds: unknown, concurrency: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  const L = CAMPAIGN_LIMITS;
  const iv = int(intervalSeconds);
  const cc = int(concurrency);
  if (iv === null || iv < L.intervalMin || iv > L.intervalMax) errors.intervalSeconds = `Choose between ${L.intervalMin} and ${L.intervalMax} seconds.`;
  if (cc === null || cc < L.concurrencyMin || cc > L.concurrencyMax) errors.concurrency = `Choose between ${L.concurrencyMin} and ${L.concurrencyMax} messages at a time.`;
  return errors;
}

/** Check everything the admin chose (not the sheet itself). `columnCount` = how many columns the uploaded sheet has. */
export function validateCampaign(input: CampaignInput, columnCount: number): SettingsResult {
  const errors: Record<string, string> = {};
  const L = CAMPAIGN_LIMITS;
  const name = cellText(input.name);
  if (!name) errors.name = 'Give the campaign a name.';
  else if (name.length > L.nameMax) errors.name = `Keep the name under ${L.nameMax} characters.`;
  const description = cellText(input.description);
  if (description.length > L.descriptionMax) errors.description = `Keep the description under ${L.descriptionMax} characters.`;
  const templateName = cellText(input.templateName);
  if (!templateName) errors.templateName = 'Choose a template.';
  else if (!/^[a-z0-9_]{1,512}$/.test(templateName)) errors.templateName = 'A template name has only small letters, numbers and underscores (for example explore_lenders_steps_hi).';
  const language = cellText(input.language) || 'en';
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language)) errors.language = 'Use a language code such as en, hi or te.';
  const categoryRaw = cellText(input.category).toUpperCase();
  const category = categoryRaw ? (CATEGORIES.includes(categoryRaw) ? categoryRaw : null) : null;
  if (categoryRaw && !category) errors.category = 'Category is Utility, Marketing or Authentication.';
  const templateBody = cellText(input.templateBody) || null;
  const variableCount = int(input.variableCount);
  if (variableCount === null || variableCount < 0 || variableCount > 20) errors.variableCount = 'A template has between 0 and 20 variables.';
  else if (templateBody && variablesInBody(templateBody) !== variableCount) errors.variableCount = `The template text uses ${variablesInBody(templateBody)} variable(s), not ${variableCount}.`;
  Object.assign(errors, paceProblem(input.intervalSeconds, input.concurrency));

  const m = (input.mapping ?? {}) as Record<string, unknown>;
  const col = (v: unknown) => { const n = int(v); return n !== null && n >= 0 && n < columnCount ? n : null; };
  const phoneColumn = col(m.phoneColumn);
  if (phoneColumn === null) errors.phoneColumn = 'Choose the column that holds the mobile number.';
  const nameColumn = m.nameColumn === null || m.nameColumn === undefined || m.nameColumn === '' ? null : col(m.nameColumn);
  const variables: VariableSource[] = [];
  const rawVars = Array.isArray(m.variables) ? m.variables : [];
  if (variableCount !== null && rawVars.length !== variableCount) errors.variables = `Say where each of the ${variableCount} variable(s) comes from.`;
  rawVars.forEach((raw, i) => {
    const v = (raw ?? {}) as Record<string, unknown>;
    if (v.kind === 'column') {
      const c = col(v.column);
      if (c === null) errors[`variable${i + 1}`] = `Choose a column for {{${i + 1}}}.`;
      else variables.push({ kind: 'column', column: c });
    } else if (v.kind === 'fixed') {
      const value = cellText(v.value);
      if (!value) errors[`variable${i + 1}`] = `Type the text for {{${i + 1}}}.`;
      else if (value.length > L.variableMax) errors[`variable${i + 1}`] = `Keep {{${i + 1}}} under ${L.variableMax} characters.`;
      else variables.push({ kind: 'fixed', value });
    } else {
      errors[`variable${i + 1}`] = `Say where {{${i + 1}}} comes from.`;
    }
  });

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      name, description: description || null, templateName, language, category, templateBody,
      variableCount: variableCount as number, intervalSeconds: int(input.intervalSeconds) as number, concurrency: int(input.concurrency) as number,
      respectCallingHours: input.respectCallingHours !== false && input.respectCallingHours !== 'false',
      mapping: { phoneColumn: phoneColumn as number, nameColumn, variables },
    },
  };
}

/* ───────────────────────────── what may happen next ───────────────────────────── */

export type CampaignAction = 'start' | 'schedule' | 'pause' | 'resume' | 'cancel' | 'delete' | 'edit_pace' | 'retry_failed';

const ALLOWED: Record<CampaignAction, readonly CampaignStatus[]> = {
  start: ['draft', 'scheduled'],
  schedule: ['draft', 'scheduled'],
  pause: ['running', 'scheduled'],
  resume: ['paused'],
  cancel: ['draft', 'scheduled', 'running', 'paused'],
  delete: ['draft', 'cancelled', 'completed'],
  edit_pace: ['draft', 'scheduled', 'running', 'paused'],
  retry_failed: ['paused', 'completed'],
};

export function canDo(action: CampaignAction, status: string): boolean {
  return (ALLOWED[action] as readonly string[]).includes(status);
}

/** Why a schedule time is refused, or null. A time must be in the future and within 30 days. */
export function scheduleProblem(at: Date, now: Date): string | null {
  if (Number.isNaN(at.getTime())) return 'That is not a date and time.';
  if (at.getTime() <= now.getTime() + 30_000) return 'Choose a time at least a minute from now, or start it now.';
  if (at.getTime() > now.getTime() + 30 * 86_400_000) return 'Choose a time within the next 30 days.';
  return null;
}

/* ───────────────────────────── pace and progress ───────────────────────────── */

/** Messages per minute at this pace. */
export function perMinute(intervalSeconds: number, concurrency: number): number {
  return (60 / Math.max(1, intervalSeconds)) * Math.max(1, concurrency);
}

/** Seconds needed to send `remaining` messages: the first batch goes at once, each later batch one interval after the one before. */
export function secondsToSend(remaining: number, intervalSeconds: number, concurrency: number): number {
  if (remaining <= 0) return 0;
  const batches = Math.ceil(remaining / Math.max(1, concurrency));
  return (batches - 1) * Math.max(1, intervalSeconds);
}

export interface Counts { pending: number; sending: number; sent: number; failed: number; skipped: number }
export const emptyCounts = (): Counts => ({ pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 });

export function countsFrom(rows: ReadonlyArray<{ status: string; n: number }>): Counts {
  const c = emptyCounts();
  for (const r of rows) if (r.status in c) (c as unknown as Record<string, number>)[r.status] += r.n;
  return c;
}

/** Everyone has been dealt with: nothing waiting and nothing mid-send. */
export function isFinished(c: Counts): boolean {
  return c.pending === 0 && c.sending === 0;
}

/** Share of the list that has been dealt with (sent, failed or skipped), 0-100, never above 100. */
export function progressPercent(c: Counts): number {
  const total = c.pending + c.sending + c.sent + c.failed + c.skipped;
  if (!total) return 0;
  return Math.min(100, Math.round(((c.sent + c.failed + c.skipped) / total) * 100));
}

/** The slot after a batch that went at `sentAt`: one full interval later, so two batches are never closer than the interval. */
export function nextSlot(sentAt: Date, intervalSeconds: number): Date {
  return new Date(sentAt.getTime() + Math.max(1, intervalSeconds) * 1000);
}

/** True when the last `failuresBeforePause` attempts all failed (newest first), so the campaign should stop and ask a person. */
export function shouldAutoPause(recentNewestFirst: readonly string[]): boolean {
  const n = CAMPAIGN_LIMITS.failuresBeforePause;
  return recentNewestFirst.length >= n && recentNewestFirst.slice(0, n).every((s) => s === 'failed');
}
