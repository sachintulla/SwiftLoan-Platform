// WhatsApp Campaigns: wording and small sums for the admin screens (pure; tested in campaigns.test.ts).
// The server decides everything that matters (lib/waCampaign.ts); this file only says it in plain words.
import type { StatusTone } from '@/lib/format';

export type CampaignStatus = 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';
export type RecipientStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';

export interface Counts { pending: number; sending: number; sent: number; failed: number; skipped: number }

export interface Campaign {
  id: string; name: string; description: string | null; templateName: string; language: string; category: string | null; templateBody: string | null;
  variableCount: number; status: CampaignStatus; intervalSeconds: number; concurrency: number; respectCallingHours: boolean;
  scheduledAt: string | null; startedAt: string | null; completedAt: string | null; nextSendAt: string | null; pausedReason: string | null;
  fileName: string | null; totalCount: number; createdBy: string | null; createdAt: string;
  counts: Counts; progress: number; perMinute: number; secondsLeft: number; waitingForHours: boolean;
}

export const PACE_LIMITS = { intervalMin: 1, intervalMax: 3600, concurrencyMin: 1, concurrencyMax: 50 } as const;
export const DEFAULT_PACE = { intervalSeconds: 10, concurrency: 1 } as const;

export const STATUS_LABEL: Record<CampaignStatus, string> = {
  draft: 'Draft', scheduled: 'Scheduled', running: 'Sending', paused: 'Paused', completed: 'Finished', cancelled: 'Cancelled',
};
// Same colours as the rest of the dashboard: in progress blue, waiting amber, done green, stopped red, not started grey.
export const STATUS_TONE: Record<CampaignStatus, StatusTone> = {
  draft: 'grey', scheduled: 'amber', running: 'blue', paused: 'amber', completed: 'green', cancelled: 'red',
};
export const STATUS_FILTERS: { key: '' | CampaignStatus; label: string }[] = [
  { key: '', label: 'All' }, { key: 'draft', label: 'Drafts' }, { key: 'scheduled', label: 'Scheduled' }, { key: 'running', label: 'Sending' },
  { key: 'paused', label: 'Paused' }, { key: 'completed', label: 'Finished' }, { key: 'cancelled', label: 'Cancelled' },
];

export const RECIPIENT_LABEL: Record<RecipientStatus, string> = { pending: 'Waiting', sending: 'Sending', sent: 'Sent', failed: 'Failed', skipped: 'Left out' };
export const RECIPIENT_TONE: Record<RecipientStatus, StatusTone> = { pending: 'grey', sending: 'blue', sent: 'green', failed: 'red', skipped: 'amber' };
export const RECIPIENT_FILTERS: { key: '' | RecipientStatus; label: string }[] = [
  { key: '', label: 'Everyone' }, { key: 'pending', label: 'Waiting' }, { key: 'sent', label: 'Sent' }, { key: 'failed', label: 'Failed' }, { key: 'skipped', label: 'Left out' },
];

/** What WhatsApp said after we handed the message over. Null = no report yet. */
export function deliveryLabel(status: string | null | undefined): { label: string; tone: StatusTone } | null {
  switch (status) {
    case 'read': return { label: 'Read', tone: 'green' };
    case 'delivered': return { label: 'Delivered', tone: 'green' };
    case 'failed': return { label: 'Not delivered', tone: 'red' };
    case 'sent': return { label: 'On its way', tone: 'blue' };
    case 'queued': return { label: 'Accepted', tone: 'grey' };
    default: return null;
  }
}

/** 330 → "5 min 30 sec"; 45 → "45 sec"; 7200 → "2 hr"; 0 → "no time". */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s === 0) return 'no time';
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  const parts = [h ? `${h} hr` : '', m ? `${m} min` : '', !h && r ? `${r} sec` : ''].filter(Boolean);
  return parts.join(' ');
}

export function perMinute(intervalSeconds: number, concurrency: number): number {
  return (60 / Math.max(1, intervalSeconds)) * Math.max(1, concurrency);
}

/** The first batch goes at once; each later batch one interval after the one before. */
export function secondsToSend(people: number, intervalSeconds: number, concurrency: number): number {
  if (people <= 0) return 0;
  return (Math.ceil(people / Math.max(1, concurrency)) - 1) * Math.max(1, intervalSeconds);
}

const rate = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** "1 message every 10 seconds (6 a minute)". */
export function paceText(intervalSeconds: number, concurrency: number): string {
  const what = concurrency === 1 ? '1 message' : `${concurrency} messages together`;
  const every = intervalSeconds === 1 ? 'every second' : `every ${intervalSeconds} seconds`;
  return `${what} ${every} (${rate(perMinute(intervalSeconds, concurrency))} a minute)`;
}

/** Why a pace cannot be saved, or null. */
export function paceProblem(intervalSeconds: number, concurrency: number): string | null {
  const L = PACE_LIMITS;
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < L.intervalMin || intervalSeconds > L.intervalMax) return `The gap is between ${L.intervalMin} and ${L.intervalMax} seconds.`;
  if (!Number.isInteger(concurrency) || concurrency < L.concurrencyMin || concurrency > L.concurrencyMax) return `Send between ${L.concurrencyMin} and ${L.concurrencyMax} messages at a time.`;
  return null;
}

/** How many {{n}} a template text uses (the highest n). */
export function variablesInBody(body: string): number {
  let max = 0;
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** The template text with each {{n}} filled; a missing value stays as {{n}} so the gap shows in the preview. */
export function fillTemplate(body: string, values: readonly string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n) => values[Number(n) - 1] || whole);
}

/** Where a template variable takes its value. */
export type VariableSource = { kind: 'column'; column: number } | { kind: 'fixed'; value: string };

/** A sensible first guess for each variable: {{1}} from the name column when there is one, the rest typed. */
export function defaultSources(count: number, nameColumn: number | null): VariableSource[] {
  return Array.from({ length: count }, (_, i) => (i === 0 && nameColumn !== null ? { kind: 'column', column: nameColumn } : { kind: 'fixed', value: '' }));
}

/** The values one sheet row gives the variables. */
export function valuesForRow(row: readonly string[], sources: readonly VariableSource[]): string[] {
  return sources.map((s) => (s.kind === 'fixed' ? s.value.trim() : (row[s.column] ?? '').trim()));
}

/** What still stops the wizard's step, or null. */
export function sourcesProblem(sources: readonly VariableSource[]): string | null {
  const i = sources.findIndex((s) => s.kind === 'fixed' && !s.value.trim());
  return i >= 0 ? `Type the text for {{${i + 1}}}, or take it from a column.` : null;
}

/** A local date-time field value ("2026-12-05T10:30") as an ISO instant, or null. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** One line under the status: what is happening right now. */
export function statusLine(c: Pick<Campaign, 'status' | 'counts' | 'secondsLeft' | 'waitingForHours' | 'scheduledAt' | 'pausedReason' | 'intervalSeconds' | 'concurrency'>, when: (iso: string) => string): string {
  const waiting = c.counts.pending + c.counts.sending;
  switch (c.status) {
    case 'draft': return 'Not started. Send a test, then start it or set a time.';
    case 'scheduled': return c.scheduledAt ? `Starts by itself on ${when(c.scheduledAt)}.` : 'Scheduled.';
    case 'running':
      if (c.waitingForHours) return 'Waiting for calling hours to open. It carries on by itself.';
      return waiting ? `${waiting.toLocaleString('en-IN')} to go, about ${durationText(c.secondsLeft)} left.` : 'Finishing.';
    case 'paused': return c.pausedReason || 'Paused by an admin. Nothing is going out.';
    case 'completed': return 'Everyone on the list has been dealt with.';
    case 'cancelled': return 'Stopped. People who were still waiting were not messaged.';
    default: return '';
  }
}

export const SAMPLE_CSV = 'phone,name\n9876543210,Rahul\n9123456780,Asha\n';
