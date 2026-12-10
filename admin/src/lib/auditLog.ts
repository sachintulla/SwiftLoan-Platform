// Words and colours for Admin → Audit Log (super admins only). Pure, tested in auditLog.test.ts.
// The server decides what is recorded (server/src/lib/auditKinds.ts): important actions only, with IP and time.
import type { IconName } from '@/components/Icon';

export type AuditKind = 'added' | 'edited' | 'deleted' | 'sent' | 'signin' | 'security' | 'viewed' | 'exported';
type Tone = 'green' | 'blue' | 'amber' | 'red' | 'grey' | 'teal';

export const KIND_META: Record<AuditKind, { label: string; tone: Tone; icon: IconName }> = {
  added: { label: 'Added', tone: 'green', icon: 'sparkle' },
  edited: { label: 'Edited', tone: 'blue', icon: 'sliders' },
  deleted: { label: 'Deleted', tone: 'red', icon: 'archive' },
  sent: { label: 'Sent', tone: 'teal', icon: 'send' },
  signin: { label: 'Sign-in', tone: 'grey', icon: 'userCircle' },
  security: { label: 'Security', tone: 'amber', icon: 'shield' },
  viewed: { label: 'Viewed', tone: 'grey', icon: 'search' },
  exported: { label: 'Exported', tone: 'amber', icon: 'download' },
};
export const KIND_ORDER: AuditKind[] = ['added', 'edited', 'deleted', 'sent', 'signin', 'security', 'viewed', 'exported'];

export function kindMeta(kind: string | null | undefined) {
  return KIND_META[(kind ?? '') as AuditKind] ?? { label: kind || 'Action', tone: 'grey' as Tone, icon: 'scroll' as IconName };
}

/** "Chrome on macOS" from a browser's user-agent text; "Unknown device" when it says nothing useful. */
export function deviceText(ua: string | null | undefined): string {
  const u = String(ua ?? '');
  if (!u) return 'Unknown device';
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox'
    : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /curl|node|axios|undici/i.test(u) ? 'Script' : 'Browser';
  const os = /iPhone|iPad/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'macOS'
    : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

/** "Done" for 2xx/3xx, "Failed (403)" otherwise. */
export function resultText(status: number | null | undefined): { ok: boolean; text: string } {
  if (status == null) return { ok: true, text: '—' };
  return status < 400 ? { ok: true, text: 'Done' } : { ok: false, text: `Failed (${status})` };
}

/** "10 Dec 2026, 12:31:05 pm" in India time, to the second (an audit time must be exact). */
export function exactTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '—';
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
}
