/**
 * Which admin actions are worth an audit entry, and what to call them (owner, 2026-12-10: "important logs only: add, edit,
 * delete, remove …, with the machine's IP address and the time"). Pure, tested in auditKinds.test.ts.
 *
 * Every admin write passes through `auditAdmin` (middleware/adminAuth.ts) → `writeAuditLog` (adminSecurity.ts), which asks
 * `auditKindOf` and records NOTHING when it answers null (token refresh, previews, re-syncs …). Sign-ins, password and 2FA
 * changes are recorded by the auth routes themselves (kind `signin` / `security`), and a few sensitive reads by their route.
 */

export const AUDIT_KINDS = ['added', 'edited', 'deleted', 'sent', 'signin', 'security', 'viewed', 'exported'] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

export const AUDIT_KIND_LABEL: Record<AuditKind, string> = {
  added: 'Added',
  edited: 'Edited',
  deleted: 'Deleted',
  sent: 'Sent',
  signin: 'Sign-in',
  security: 'Security',
  viewed: 'Viewed',
  exported: 'Exported',
};

/** POST verbs that change nothing worth recording. */
const NOT_IMPORTANT = new Set(['refresh', 'parse', 'preview', 'sync', 'search', 'lookup', 'check', 'validate', 'facets', 'summary']);
/** POST verbs that send something to a customer (or the team). */
const SENDS = new Set(['send', 'reply', 'resend', 'resend-ack', 'test', 'notify', 'call', 'nudge', 'messages']);
/** POST verbs that remove something. */
const REMOVES = new Set(['remove', 'erase', 'cancel', 'revoke', 'disable']);
/** POST verbs that add something. */
const ADDS = new Set(['create', 'add', 'upload', 'import', 'duplicate', 'copy', 'seed']);

/** The verb at the end of an admin path, as `deriveAction` reads it ("create" for a POST to a collection). */
export function verbOf(action: string): string {
  return action.split('.').pop() ?? '';
}

/**
 * The kind of an admin request, or null when it is not worth recording.
 * `action` is `deriveAction`'s name (`customer.delete`, `timing.update`, `wa-campaign.start`, `support.reply` …).
 */
export function auditKindOf(method: string, action: string, path?: string): AuditKind | null {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return null; // reads: only the few routes that record themselves
  if (action.startsWith('export.')) return 'exported';
  if (action.startsWith('notify.')) return 'sent'; // POST /api/notify = Admin → Send Notification
  if (m === 'DELETE') return 'deleted';
  if (m === 'PUT' || m === 'PATCH') return 'edited';
  const verb = verbOf(action);
  // The LAST path segment too: deriveAction reads only the second one (/costs/meta/sync → "cost.meta").
  const last = (path ?? '').split('?')[0].split('/').filter(Boolean).pop() ?? '';
  if (NOT_IMPORTANT.has(verb) || NOT_IMPORTANT.has(last)) return null;
  if (ADDS.has(verb)) return 'added';
  if (REMOVES.has(verb)) return 'deleted';
  if (SENDS.has(verb)) return 'sent';
  if (action.startsWith('auth.')) return null; // sign-ins write their own entries (adminAuth.routes.ts)
  return 'edited'; // start, pause, resume, retry, reveal, reset … : a change of state
}

const ENTITY_LABEL: Record<string, string> = {
  customer: 'customer', user: 'user', lead: 'lead', loan: 'application', application: 'application', support: 'support ticket',
  timing: 'timing setting', 'test-number': 'test number', 'stall-rule': 'follow-up rule', 'stage-outreach': 'stage outreach',
  integration: 'integration', 'api-key': 'API key', 'wa-campaign': 'WhatsApp campaign', whatsapp: 'WhatsApp setting',
  'prequalifying-offer': 'pre-qualifying offer', notify: 'notification', email: 'email', 'deleted-account': 'deleted account',
  'app-config': 'app config', agent: 'voice agent', revasure: 'Revasure status sheet', 'notification-center': 'notification',
  notification: 'notification', call: 'call', conversation: 'conversation', outreach: 'outreach', 'list-action': 'list action',
  op: 'operation', export: 'export',
};

export function entityLabel(entity: string | null | undefined): string {
  if (!entity) return 'item';
  return ENTITY_LABEL[entity] ?? entity.replace(/-/g, ' ');
}

/** A body value that names what was touched (a setting key, a number, a name, a status), for the one-line summary. */
function nameFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  for (const k of ['key', 'name', 'title', 'label', 'phone', 'email', 'templateName', 'subject', 'status']) {
    const v = b[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60);
  }
  return null;
}

/** "Deleted customer", "Edited timing setting · install.schedule", "Started WhatsApp campaign". */
export function auditSummary(kind: AuditKind, action: string, entity: string | null | undefined, body?: unknown): string {
  const what = entityLabel(entity);
  const verb = verbOf(action);
  const named = nameFrom(body);
  let head: string;
  switch (kind) {
    case 'added': head = `Added ${what}`; break;
    case 'deleted': head = `${REMOVED_WORD[verb] ?? 'Deleted'} ${what}`; break;
    case 'sent': head = verb === 'reply' ? `Replied on ${what}` : `Sent ${what}`; break;
    case 'exported': head = `Exported ${action.slice('export.'.length).replace(/[-_]/g, ' ')}`; break;
    case 'edited': head = ['update', 'create', ''].includes(verb) || verb === entity ? `Edited ${what}` : `${cap(verb.replace(/-/g, ' '))} · ${what}`; break;
    default: head = `${AUDIT_KIND_LABEL[kind]} ${what}`;
  }
  return named ? `${head} · ${named}` : head;
}

const REMOVED_WORD: Record<string, string> = { remove: 'Removed', erase: 'Erased', cancel: 'Cancelled', revoke: 'Revoked', disable: 'Switched off' };
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The caller's IP address. Express's `req.ip` already honours `trust proxy` (app.ts trusts the one proxy in front), so a
 * client cannot fake it with its own X-Forwarded-For header the way reading that header directly allowed. "::ffff:1.2.3.4" → "1.2.3.4".
 */
export function clientIp(reqIp: string | undefined | null, socketIp?: string | null): string | null {
  const ip = (reqIp || socketIp || '').trim();
  if (!ip) return null;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return v4 === '::1' ? '127.0.0.1' : v4; // the machine's own loopback (local runs), written the familiar way
}
