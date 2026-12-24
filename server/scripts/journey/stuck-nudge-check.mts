// The automatic "stuck" pushes stop: only people who got stuck recently, nothing at all while Upshot is off, and an old queue is never
// sent when Upshot is switched on. Runs the real jobs in a THROWAWAY database against a fake Upshot on localhost.
// Run with: cd server && bash scripts/journey/run-stuck-nudge.sh
import http from 'node:http';
(async () => {
  const S = new URL('../../src', import.meta.url).pathname;
  const { prisma } = await import(`${S}/lib/prisma.js`);
  const { evaluateRule } = await import(`${S}/lib/stallRules.js`);
  const { runDispatchQueue } = await import(`${S}/lib/dispatch.js`);
  const { stageStallDetector } = await import(`${S}/jobs/tracking.jobs.js`);

  let fails = 0;
  const check = (name: string, ok: boolean, detail: unknown = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); };

  const got: string[] = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { got.push(b); res.setHeader('content-type', 'application/json'); res.end('{"status":"ok"}'); }); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as { port: number }).port;
  const setUpshot = async (enabled: boolean) => {
    const v = { enabled, settings: { baseUrl: `http://127.0.0.1:${port}`, appId: 'a', accountId: 'b' }, secrets: { apiKey: 'fake' } };
    await prisma.integrationConfig.upsert({ where: { provider: 'upshot' }, create: { provider: 'upshot', ...v }, update: v });
  };

  const HOUR = 3_600_000;
  const now = new Date();
  const ago = (h: number) => new Date(now.getTime() - h * HOUR);
  const mk = async (phone: string, hours: number) => {
    const u = await prisma.user.create({ data: { phone } });
    const c = await prisma.customer.create({ data: { phone, userId: u.id, firstSource: 'app', currentStage: 'registered', stageEnteredAt: ago(hours) } });
    await prisma.journeyEvent.create({ data: { customerId: c.id, channel: 'app', name: 'otp_verified', occurredAt: ago(hours) } });
    return c;
  };
  const fresh = await mk('9100000001', 1);
  const old = await mk('9100000002', 24 * 30);
  const rule = (channel: 'push' | 'sms' | 'whatsapp') => prisma.stallRule.create({ data: {
    name: `check ${channel}`, triggerEvent: 'otp_verified', expectedEvent: 'eligibility_started', delayMinutes: 5, upshotEvent: `check_${channel}`, channel, cooldownMinutes: 1440, enabled: true, surface: 'all',
  } });
  const rules = [await rule('push'), await rule('sms'), await rule('whatsapp')];
  const rows = (id: string) => prisma.outboundRequest.count({ where: { customerId: id } });
  const events = (id: string) => prisma.journeyEvent.count({ where: { customerId: id, name: { in: ['nudge_sent', 'stage_stalled'] } } });
  const everything = async () => [await prisma.outboundRequest.count(), await prisma.activityEvent.count(), await prisma.journeyEvent.count({ where: { name: { in: ['nudge_sent', 'stage_stalled'] } } })];

  // 1. Upshot off: neither job writes a single row
  await setUpshot(false);
  await stageStallDetector(now);
  for (const r of rules) await evaluateRule(r, now);
  check('Upshot off: no queue rows, activity rows or timeline events', (await everything()).every((n) => n === 0), await everything());

  // 2. Upshot on: the recent person is nudged by both jobs, the old one by neither
  await setUpshot(true);
  for (const r of rules) {
    const before = await rows(fresh.id);
    await evaluateRule(r, now);
    check(`${r.channel} rule reaches the person stuck 1 hour ago`, (await rows(fresh.id)) === before + 1);
  }
  check('no rule reaches the person stuck 30 days ago', (await rows(old.id)) === 0);
  await stageStallDetector(now);
  check('stage job nudges the person stuck 1 hour ago', (await events(fresh.id)) === 5, await events(fresh.id));
  check('stage job leaves out the person stuck 30 days ago', (await rows(old.id)) === 0 && (await events(old.id)) === 0);

  // 3. A week of ticks later, nobody is nudged for ever
  const before = await everything();
  for (let h = 48; h <= 24 * 7; h += 2) {
    const t = new Date(now.getTime() + h * HOUR);
    await stageStallDetector(t);
    for (const r of rules) await evaluateRule(r, t);
  }
  check('days later nothing more is written for them', JSON.stringify(await everything()) === JSON.stringify(before), `${before} -> ${await everything()}`);

  // 4. A queue that built up while Upshot was off is not sent; a new push is
  await prisma.outboundRequest.deleteMany({});
  const q = (key: string, createdAt: Date) => prisma.outboundRequest.create({ data: { customerId: old.id, channel: 'push', kind: 'upshot_event', idempotencyKey: key, payload: { userId: 'u', eventName: key, properties: {} }, createdAt } });
  await q('old_push', ago(72)); await q('new_push', ago(1));
  const sum = await runDispatchQueue();
  const status = async (k: string) => (await prisma.outboundRequest.findUnique({ where: { idempotencyKey: k } }))?.status;
  check('the new push is sent', (await status('new_push')) === 'sent' && got.length === 1 && got[0].includes('new_push'), JSON.stringify(sum));
  check('the 3-day-old push is never sent', (await status('old_push')) === 'pending' && !got.some((b) => b.includes('old_push')));

  srv.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
