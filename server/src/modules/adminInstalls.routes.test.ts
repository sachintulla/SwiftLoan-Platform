import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const db = vi.hoisted(() => ({
  downloads: vi.fn(),
  downloadCounts: vi.fn(),
  outbound: vi.fn(),
  reminders: vi.fn(),
  nudges: vi.fn(),
  leads: vi.fn(),
  customers: vi.fn(),
  loans: vi.fn(),
  users: vi.fn(),
  admins: vi.fn(),
}));

vi.mock('../lib/prisma.js', () => ({
  prisma: {
    appDownload: { findMany: db.downloads, groupBy: db.downloadCounts },
    outboundRequest: { findMany: db.outbound },
    journeyReminder: { findMany: db.reminders },
    lenderNudge: { findMany: db.nudges },
    lead: { findMany: db.leads },
    customer: { findMany: db.customers },
    loanApplication: { findMany: db.loans },
    user: { findMany: db.users },
    adminUser: { findMany: db.admins },
  },
}));

vi.mock('../middleware/adminAuth.js', async () => {
  const actual = await vi.importActual<typeof import('../middleware/adminAuth.js')>('../middleware/adminAuth.js');
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    ...actual,
    requireAdmin: (req: any, _res: unknown, next: () => void) => {
      req.admin = { sub: 'admin-1', email: 'ops@example.com', role: 'analyst' };
      next();
    },
    requireActiveAdmin: pass,
  };
});

const { adminInstallsRouter } = await import('./adminInstalls.routes.js');
const { errorHandler } = await import('../middleware/error.js');

let server: Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use('/api/admin/installs', adminInstallsRouter);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/installs`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

const download = (i: number) => ({
  id: `dl-${i}`, platform: 'android', source: 'link', campaignId: null, referrer: `ABCD${2000 + i}`,
  matchedUserId: `user-${i}`, matchMethod: 'referrer_token', installedAt: new Date(`2026-10-${10 + i}T10:00:00Z`),
});

beforeEach(() => {
  for (const fn of Object.values(db)) (fn as ReturnType<typeof vi.fn>).mockReset();
  for (const fn of [db.outbound, db.reminders, db.nudges, db.leads, db.customers, db.loans, db.users, db.admins]) fn.mockResolvedValue([]);
  db.downloads.mockResolvedValue([download(1), download(2), download(3), download(4), download(5)]);
  db.downloadCounts.mockResolvedValue([]);
});

/** A plain install: no link reference, no account. */
const plain = (i: number) => ({
  id: `plain-${i}`, platform: 'android', source: 'campaign', campaignId: 'meta_instagram', referrer: null,
  matchedUserId: null, matchMethod: null, installedAt: new Date(`2026-11-${10 + i}T10:00:00Z`),
});

describe('GET /api/admin/installs', () => {
  it('runs each lookup once, however many installs are returned', async () => {
    const res = await fetch(base);
    expect(res.status).toBe(200);
    // Two reads of the installs (the list, and the ones tied to a link or an account) and one count of the rest.
    expect(db.downloads).toHaveBeenCalledTimes(2);
    expect(db.downloadCounts).toHaveBeenCalledTimes(1);
    expect(db.outbound).toHaveBeenCalledTimes(1);
    expect(db.customers).toHaveBeenCalledTimes(1);
    expect(db.loans).toHaveBeenCalledTimes(1);
    expect(db.customers.mock.calls[0][0].where.userId.in).toHaveLength(5);
    for (const fn of [db.reminders, db.nudges, db.leads, db.users, db.admins]) {
      expect(fn.mock.calls.length).toBeLessThanOrEqual(1);
    }
  });

  it('only reads install links that were actually sent', async () => {
    await fetch(base);
    const where = db.outbound.mock.calls[0][0].where;
    expect(where).toMatchObject({ kind: 'install_link', status: 'sent' });
    expect(where.idempotencyKey.in.length).toBeGreaterThan(0);
  });

  it('shows no sender for an install whose link row was not returned (a cancelled send)', async () => {
    // The query filters on status, so a cancelled row never comes back; the install must not claim a sender.
    db.outbound.mockResolvedValue([]);
    const res = await fetch(base);
    const body = await res.json();
    expect(JSON.stringify(body.data.rows)).not.toContain('WhatsApp by');
  });

  it('counts the whole period in the tiles and charts when the list is cut short', async () => {
    // The period holds 3 linked installs + 3,800 plain ones; the list read returns only its newest rows.
    db.downloads.mockImplementation(async (args: { where?: { OR?: unknown } }) =>
      args.where?.OR ? [download(1), download(2), download(3)] : [plain(1), plain(2), download(1)]);
    db.downloadCounts.mockResolvedValue([
      { platform: 'android', source: 'campaign', campaignId: 'meta_instagram', _count: { _all: 2400 } },
      { platform: 'android', source: 'organic', campaignId: null, _count: { _all: 1353 } },
      { platform: 'ios', source: 'organic', campaignId: null, _count: { _all: 47 } },
    ]);
    const body = await (await fetch(base)).json();
    expect(body.data.stats.total).toBe(3803);
    expect(body.data.funnel.installs).toBe(3803);
    expect(body.data.stats.notSignedIn).toBe(3800);
    expect(body.data.byPlatform).toEqual([{ platform: 'android', count: 3756 }, { platform: 'ios', count: 47 }]);
    expect(body.data.bySource).toEqual([{ source: 'campaign', count: 2403 }, { source: 'organic', count: 1400 }]);
    // The list itself is only what was read, and the page is told it is cut short.
    expect(body.data.rows).toHaveLength(3);
    expect(body.pagination.total).toBe(3);
    expect(body.data.truncated).toBe(true);
    // A linked install outside the list is still looked up once with the others, never twice.
    expect(db.customers).toHaveBeenCalledTimes(1);
    expect(db.customers.mock.calls[0][0].where.userId.in).toHaveLength(3);
  });

  it('counts only installs with none of our links in the database, inside the same dates', async () => {
    await fetch(`${base}?from=2026-11-01T00:00:00.000Z`);
    const counted = db.downloadCounts.mock.calls[0][0];
    expect(counted.by).toEqual(['platform', 'source', 'campaignId']);
    expect(counted.where).toMatchObject({ clickId: null, referrer: null });
    expect(counted.where.matchedUserId).toBeUndefined();
    expect(counted.where.installedAt.gte).toEqual(new Date('2026-11-01T00:00:00.000Z'));
    const linkedRead = db.downloads.mock.calls.map((c) => c[0]).find((a) => a.where.OR);
    expect(linkedRead.where.installedAt.gte).toEqual(new Date('2026-11-01T00:00:00.000Z'));
  });

  it('is not marked as cut short when the list holds every install', async () => {
    const body = await (await fetch(base)).json();
    expect(body.data.stats.total).toBe(5);
    expect(body.data.truncated).toBe(false);
  });

  it('lists only installs that can be tied to a person when asked (linked=1), and counts nothing else', async () => {
    const res = await fetch(`${base}?linked=1`);
    expect(res.status).toBe(200);
    for (const call of db.downloads.mock.calls) expect(call[0].where.OR).toEqual([{ clickId: { not: null } }, { referrer: { not: null } }]);
    expect(db.downloadCounts).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.data.rows).toHaveLength(5);
    expect(body.data.truncated).toBe(false);
  });

  it('covers the page\'s India-day period when one is given, not the from/to instants', async () => {
    await fetch(`${base}?period=custom&from=2026-11-18&to=2026-11-26&linked=1`);
    const at = db.downloads.mock.calls[0][0].where.installedAt;
    expect(at.gte).toEqual(new Date('2026-11-17T18:30:00.000Z')); // 18 Nov, 00:00 India time
    expect(at.lt).toEqual(new Date('2026-11-26T18:30:00.000Z'));  // the end of 26 Nov, India time
    expect(at.lte).toBeUndefined();
  });
});
