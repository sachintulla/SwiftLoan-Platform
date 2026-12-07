// WhatsApp campaigns: the REAL runner against a THROWAWAY database, with a fake sender and a clock we move by hand.
// Nothing is sent. Run with: cd server && bash scripts/journey/run-wa-campaign.sh
(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;
  const { prisma } = await import(`${SRC}/lib/prisma.ts`);
  const { waCampaignTick, saveRecipients, campaignCounts } = await import(`${SRC}/lib/waCampaignRunner.ts`);
  const { parseSheet, buildRecipients, CAMPAIGN_LIMITS } = await import(`${SRC}/lib/waCampaign.ts`);
  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };

  // The fake provider: remembers every send; can be told to fail or to say "too fast".
  const sent: Array<{ phone: string; at: number; placeholders: string[]; templateName: string; category?: string; referenceId?: string }> = [];
  let mode: 'ok' | 'fail' | 'throttle' = 'ok';
  let clock = Date.parse('2026-12-04T10:00:00Z');
  const now = () => new Date(clock);
  const send = async (o: any) => {
    if (mode === 'throttle') return { ok: false, throttled: true, status: 429, error: 'too fast' };
    if (mode === 'fail') return { ok: false, status: 400, error: 'Template not approved' };
    sent.push({ phone: o.phone, at: clock, placeholders: o.placeholders, templateName: o.templateName, category: o.category, referenceId: o.referenceId });
    return { ok: true, status: 200, messageId: `WCA${sent.length}` };
  };
  let hoursOpen = true;
  const tick = () => waCampaignTick({ now, send, callingHours: () => hoursOpen });
  const advance = async (seconds: number) => { clock += seconds * 1000; await tick(); };

  const make = async (name: string, people: number, extra: Record<string, unknown> = {}) => {
    const csv = 'phone,name\n' + Array.from({ length: people }, (_, i) => `98765${String(10000 + i)},P${i + 1}`).join('\n');
    const built = buildRecipients(parseSheet(Buffer.from(csv)), { phoneColumn: 0, nameColumn: 1, variables: [{ kind: 'column', column: 1 }, { kind: 'fixed', value: 'https://link' }] });
    const c = await prisma.waCampaign.create({ data: { name, templateName: 'explore_lenders_steps_hi', language: 'hi', category: 'UTILITY', variableCount: 2, totalCount: people, ...extra } });
    await saveRecipients(c.id, built.recipients);
    return c;
  };
  const start = (id: string) => prisma.waCampaign.update({ where: { id }, data: { status: 'running', startedAt: now(), nextSendAt: now() } });
  const get = (id: string) => prisma.waCampaign.findUniqueOrThrow({ where: { id } });

  // ── 1. one message every 10 seconds
  const a = await make('one every ten', 5);
  await tick();
  check('a draft sends nothing', sent.length === 0);
  await start(a.id);
  await tick();
  check('the first message goes at once when started', sent.length === 1);
  await advance(2); await advance(2); await advance(2); await advance(2);
  check('nothing more goes inside the 10 seconds (ticks at 2, 4, 6, 8 s)', sent.length === 1, `sent ${sent.length}`);
  await advance(2);
  check('the second message goes at 10 seconds', sent.length === 2);
  for (let i = 0; i < 30; i++) await advance(2);
  check('all 5 went, one at a time', sent.length === 5);
  const gaps = sent.slice(1).map((s, i) => (s.at - sent[i].at) / 1000);
  check('no two messages are closer than 10 seconds', gaps.every((g) => g >= 10), gaps.join(', '));
  check('they went in sheet order', sent.map((s) => s.placeholders[0]).join() === 'P1,P2,P3,P4,P5');
  check('each message carries its own values, the template, the category and a reference', sent[0].placeholders.join() === 'P1,https://link' && sent[0].templateName === 'explore_lenders_steps_hi' && sent[0].category === 'UTILITY' && /^wac:/.test(sent[0].referenceId ?? ''));
  check('the campaign finished by itself', (await get(a.id)).status === 'completed' && !!(await get(a.id)).completedAt);
  const ca = await campaignCounts(a.id);
  check('counts: 5 sent, none waiting', ca.sent === 5 && ca.pending === 0 && ca.sending === 0);
  const row = await prisma.waCampaignRecipient.findFirstOrThrow({ where: { campaignId: a.id }, orderBy: { rowNumber: 'asc' } });
  check('the provider message id is kept on the person', row.messageId === 'WCA1' && row.status === 'sent');

  // ── 2. several at a time
  sent.length = 0;
  const b = await make('three at a time', 7, { concurrency: 3, intervalSeconds: 10 });
  await start(b.id); await tick();
  check('3 go together in the first batch', sent.length === 3);
  await advance(10);
  check('3 more in the second batch', sent.length === 6);
  await advance(10);
  check('the last 1 in the third', sent.length === 7);
  await advance(10);
  check('finished', (await get(b.id)).status === 'completed');

  // ── 3. pause, resume, speed change
  sent.length = 0;
  const c = await make('pause', 4);
  await start(c.id); await tick();
  await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'paused' } });
  await advance(60);
  check('a paused campaign sends nothing', sent.length === 1);
  await prisma.waCampaign.update({ where: { id: c.id }, data: { status: 'running', nextSendAt: now(), intervalSeconds: 2 } });
  await tick(); await advance(2); await advance(2);
  check('resumed, at the new speed (every 2 seconds)', sent.length === 4, `sent ${sent.length}`);

  // ── 4. scheduled
  sent.length = 0;
  const d = await make('scheduled', 2);
  await prisma.waCampaign.update({ where: { id: d.id }, data: { status: 'scheduled', scheduledAt: new Date(clock + 600_000) } });
  await advance(300);
  check('a scheduled campaign waits for its time', sent.length === 0 && (await get(d.id)).status === 'scheduled');
  await advance(300);
  check('it starts by itself at the set time', sent.length === 1 && (await get(d.id)).status === 'running');
  await advance(10); await advance(10);
  check('and finishes', (await get(d.id)).status === 'completed');

  // ── 5. calling hours
  sent.length = 0;
  const e = await make('hours', 2);
  hoursOpen = false;
  await start(e.id); await tick(); await advance(600);
  check('outside calling hours it holds', sent.length === 0 && (await get(e.id)).status === 'running');
  hoursOpen = true; await tick();
  check('and carries on when they open', sent.length === 1);
  const f = await make('any hour', 1, { respectCallingHours: false });
  hoursOpen = false; sent.length = 0;
  await start(f.id); await tick();
  check('a campaign set to any hour sends outside them', sent.length === 1);
  hoursOpen = true; await advance(10); await advance(10);

  // ── 6. failures pause it; a throttled send is not a failure
  sent.length = 0; mode = 'throttle';
  const g = await make('throttle', 2);
  await start(g.id); await tick();
  let cg = await campaignCounts(g.id);
  check('"too fast" puts the person back in the queue, not in failed', cg.pending === 2 && cg.failed === 0 && cg.sending === 0);
  mode = 'ok'; await advance(10); await advance(10); await advance(10);
  cg = await campaignCounts(g.id);
  check('and they are sent on a later slot, once', cg.sent === 2 && sent.length === 2);

  mode = 'fail';
  const n = CAMPAIGN_LIMITS.failuresBeforePause;
  const h = await make('failing', n + 3, { concurrency: 1, intervalSeconds: 1 });
  await start(h.id); await tick();
  for (let i = 0; i < n + 3; i++) await advance(1);
  const hh = await get(h.id);
  const ch = await campaignCounts(h.id);
  check(`${n} failures in a row pause the campaign with the reason`, hh.status === 'paused' && /Template not approved/.test(hh.pausedReason ?? ''), hh.pausedReason ?? '');
  check('the rest of the list was not burned', ch.failed === n && ch.pending === 3, JSON.stringify(ch));
  mode = 'ok';

  // ── 7. do-not-contact, duplicates, a stopped server
  await prisma.customer.create({ data: { phone: '9876510001', currentStage: 'lost' } });
  sent.length = 0;
  const i = await make('dnc', 3);
  const ci = await campaignCounts(i.id);
  check('a do-not-contact number is saved as left out', ci.skipped === 1 && ci.pending === 2);
  await prisma.customer.create({ data: { phone: '9876510002', currentStage: 'lost' } });
  await start(i.id); await tick(); await advance(10); await advance(10); await advance(10);
  check('someone who opted out AFTER the upload is still not messaged', sent.length === 1 && sent[0].phone === '919876510000', sent.map((s) => s.phone).join());
  check('and the campaign still finishes', (await get(i.id)).status === 'completed');

  const j = await make('stuck', 2);
  await start(j.id);
  const stuck = await prisma.waCampaignRecipient.findFirstOrThrow({ where: { campaignId: j.id }, orderBy: { rowNumber: 'asc' } });
  await prisma.waCampaignRecipient.update({ where: { id: stuck.id }, data: { status: 'sending', attemptedAt: new Date(clock - 10 * 60_000) } });
  sent.length = 0; await tick();
  const after = await prisma.waCampaignRecipient.findUniqueOrThrow({ where: { id: stuck.id } });
  check('a person left mid-send by a stopped server is closed as failed, never sent again', after.status === 'failed' && !sent.some((s) => s.phone === stuck.phone));

  // ── 8. two ticks at the same moment cannot send the same slot twice
  sent.length = 0;
  const k = await make('race', 3);
  await start(k.id);
  const { waCampaignTick: again } = await import(`${SRC}/lib/waCampaignRunner.ts`);
  await Promise.all([tick(), again({ now, send, callingHours: () => true }), tick()]);
  check('overlapping ticks send one message for one slot', sent.length === 1, `sent ${sent.length}`);

  // ── 9. deleting a campaign removes its people
  await prisma.waCampaign.delete({ where: { id: k.id } });
  check('deleting a campaign removes its list', (await prisma.waCampaignRecipient.count({ where: { campaignId: k.id } })) === 0);

  console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll checks passed');
  await prisma.$disconnect();
  process.exit(fails ? 1 : 0);
})();
