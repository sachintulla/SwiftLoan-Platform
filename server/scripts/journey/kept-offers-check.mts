// "Keep the first real offers" for a test number (lib/keptOffers.ts), through the REAL eligibility route, in a
// THROWAWAY database with the mock lender. Whether the lender was asked again is told from its answer: the mock
// lender's rate is changed between checks, so a fresh answer carries the new rate and a kept one the old.
// Run with: cd server && bash scripts/journey/run-kept-offers.sh
(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;
  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAccess } = await import(`${SRC}/lib/jwt.js`);
  const { refreshReviewNumbers } = await import(`${SRC}/lib/reviewNumbers.js`);
  const { forgetKeptOffers } = await import(`${SRC}/lib/keptOffers.js`);

  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };

  const api = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => api.once('listening', r));
  const BASE = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    let d: any = null; try { d = await r.json(); } catch { /* empty */ }
    return { s: r.status, d };
  };

  const LENDER = 'Mock Bank One';
  const setRate = (apr: number) => prisma.lenderPartner.upsert({ where: { name: LENDER }, update: { baseApr: apr, active: true, provider: 'mock' }, create: { name: LENDER, baseApr: apr, provider: 'mock', active: true } });
  await setRate(14);

  let n = 0;
  const person = async (phone: string) => {
    await prisma.user.deleteMany({ where: { phone } });
    const u = await prisma.user.create({ data: {
      phone, phoneVerified: true, fullName: 'Asha Rao', firstName: 'Asha', lastName: 'Rao', email: `asha.${phone}.${++n}@example.com`, gender: 'female',
      dob: new Date('1992-05-10T00:00:00Z'), pincode: '560001', employment: 'salaried', monthlyIncome: 50000, company: 'Test Pvt Ltd',
      addressLine1: '12 Test Road', city: 'Bengaluru', state: 'Karnataka', maritalStatus: 'unmarried',
    } });
    return { id: u.id, phone, token: signAccess({ sub: u.id, phone }) };
  };
  /** A new application of this amount, then the eligibility check. Returns the answer and how long it took. */
  const checkOffers = async (p: { token: string }, amount: number) => {
    const a = await call(p.token, 'POST', '/api/applications', { loanType: 'personal', amount, tenureMonths: 12 });
    const id = a.d?.application?.id;
    const t0 = Date.now();
    const r = await call(p.token, 'POST', `/api/applications/${id}/prequalify`);
    return { id, ms: Date.now() - t0, s: r.s, offers: (r.d?.offers ?? []) as any[], reused: r.d?.reused === true };
  };
  const row = (phone: string) => prisma.testLoginNumber.findUnique({ where: { phone }, omit: { savedOffers: false } }) as Promise<any>;

  const P = { keep: '9000000081', plain: '9000000082', sample: '9000000083', off: '9000000084', nobody: '9000000085' };
  await prisma.testLoginNumber.createMany({ data: [
    { phone: P.keep, keepOffers: true, label: 'review, real offers kept' },
    { phone: P.plain, keepOffers: false },
    { phone: P.sample, keepOffers: true, sandbox: true },
    { phone: P.off, keepOffers: true, active: false },
  ] });
  await refreshReviewNumbers();

  // ── 1. the first check asks the lender and the answer is saved
  let k = await person(P.keep);
  const first = await checkOffers(k, 100000);
  check('first check: real offers from the lender', first.s === 200 && first.offers.length === 1 && first.offers[0].apr === 14 && first.offers[0].amount === 100000, JSON.stringify(first.offers.map((o) => [o.apr, o.amount])));
  let r = await row(P.keep);
  check('the answer is saved on the test number', r.savedOffersCount === 1 && !!r.savedOffersAt && Array.isArray(r.savedOffers) && r.savedOffers[0].partnerName === LENDER && r.savedOffers[0].raw.apr === 14);
  const savedAt = r.savedOffersAt.getTime();
  const listed: any = await prisma.testLoginNumber.findUnique({ where: { phone: P.keep } });
  check('the saved offers are not part of an ordinary read of the list', !('savedOffers' in listed) && listed.savedOffersCount === 1);

  // ── 2. every later check shows the saved offers; the lender is not asked
  await setRate(21);
  const second = await checkOffers(k, 250000);
  check('second check (new application, different amount): the SAME kept offers, lender not asked', second.s === 200 && second.offers.length === 1 && second.offers[0].apr === 14 && second.offers[0].amount === 100000, JSON.stringify(second.offers.map((o) => [o.apr, o.amount])));
  check('it takes a moment, so the app shows its "finding offers" step', second.ms >= 380, `${second.ms} ms`);
  check('each check gets its own offer rows (ids differ, same content)', second.offers[0].id !== first.offers[0].id && second.offers[0].applicationId === second.id);
  check('the saved copy is not rewritten by a reuse', (await row(P.keep)).savedOffersAt.getTime() === savedAt);
  const app2: any = await prisma.loanApplication.findUnique({ where: { id: second.id } });
  check('the application reads "offers ready"', app2.status === 'offers_ready');

  // ── 3. clearing the account does not lose them
  await prisma.user.delete({ where: { id: k.id } });
  k = await person(P.keep);
  const third = await checkOffers(k, 60000);
  check('after the account is deleted and made again: still the kept offers', third.offers.length === 1 && third.offers[0].apr === 14 && third.offers[0].amount === 100000);

  // ── 4. applying uses the kept offer like any other
  const ap = await call(k.token, 'POST', `/api/applications/${third.id}/offers/${third.offers[0].id}/apply`);
  check('Apply on a kept offer goes through the normal apply step', ap.s >= 200 && ap.s < 300, `HTTP ${ap.s}`);

  // ── 5. "Forget saved offers" → the next check asks the lender again and saves the new answer
  await forgetKeptOffers(r.id);
  r = await row(P.keep);
  check('forgetting clears the saved copy', r.savedOffers === null && r.savedOffersCount === null && r.savedOffersAt === null && r.keepOffers === true);
  await prisma.user.delete({ where: { id: k.id } });
  k = await person(P.keep);
  const fresh = await checkOffers(k, 80000);
  check('next check asks the lender again (new rate, new amount)', fresh.offers.length === 1 && fresh.offers[0].apr === 21 && fresh.offers[0].amount === 80000, JSON.stringify(fresh.offers.map((o) => [o.apr, o.amount])));
  check('…and that answer is saved in turn', (await row(P.keep)).savedOffers?.[0]?.raw?.apr === 21);

  // ── 6. a test number without the switch: every check asks the lender
  await setRate(15);
  const pl = await person(P.plain);
  const a1 = await checkOffers(pl, 100000);
  await setRate(17);
  const a2 = await checkOffers(pl, 120000);
  check('switch off: each check with changed details asks the lender', a1.offers[0]?.apr === 15 && a2.offers[0]?.apr === 17 && a2.offers[0]?.amount === 120000);
  check('…and nothing is saved for it', (await row(P.plain)).savedOffersCount === null);

  // ── 7. "sample data only" wins over the switch
  const sm = await person(P.sample);
  const s1 = await checkOffers(sm, 100000);
  check('sample data on: sample offers, lender not asked', s1.offers.length === 3 && s1.offers.every((o) => /^Sample Lender/.test(o.lenderName)));
  check('…and no real offers are saved for it', (await row(P.sample)).savedOffersCount === null);

  // ── 8. a switched-off number, and an ordinary customer, are untouched
  const of = await person(P.off);
  const o1 = await checkOffers(of, 100000);
  check('a switched-off test number behaves like any customer', o1.offers[0]?.apr === 17 && (await row(P.off)).savedOffersCount === null);
  const nb = await person(P.nobody);
  const n1 = await checkOffers(nb, 90000);
  check('an ordinary customer gets a fresh answer and nothing is saved anywhere', n1.offers[0]?.apr === 17 && n1.offers[0]?.amount === 90000 && n1.ms < 380, `${n1.ms} ms`);

  // ── 9. copying a customer's real offers onto a number the lender will not make offers to
  const { copyKeptOffersFrom } = await import(`${SRC}/lib/keptOffers.js`);
  // Give the ordinary customer's offer a lender link and code, as a real lender's offer has.
  await prisma.offer.updateMany({ where: { applicationId: n1.id }, data: { redirectionUrl: 'https://pt.aurix-partner.com/?utm_code=UTM-OWNER&offer_code=OFF-OWNER', offerCode: 'OFF-OWNER', lenderName: 'Real Lender Ltd', offerType: 'Organic' } });
  const target = await prisma.testLoginNumber.create({ data: { phone: '9000000086', label: 'already registered at the lender' } });
  check('copy from a number with no account is refused', (await copyKeptOffersFrom(target.id, '9000000000')).ok === false);
  check('copy from a customer who only has sample offers is refused', (await copyKeptOffersFrom(target.id, P.sample)).ok === false);
  const cp = await copyKeptOffersFrom(target.id, P.nobody);
  check('real offers copied from the customer', cp.ok === true && cp.count === 1 && cp.lenders[0] === 'Real Lender Ltd', JSON.stringify(cp));
  const trow = await row('9000000086');
  check('the switch is turned on and nothing of the owner is stored', trow.keepOffers === true && trow.savedOffersCount === 1 && !JSON.stringify(trow.savedOffers).includes('OWNER'));
  await setRate(25);
  const tp = await person('9000000086');
  const t1 = await checkOffers(tp, 300000);
  check('the test number sees the copied offer, lender not asked', t1.offers.length === 1 && t1.offers[0].lenderName === 'Real Lender Ltd' && t1.offers[0].apr === 17 && t1.offers[0].amount === 90000, JSON.stringify(t1.offers.map((o) => [o.lenderName, o.apr, o.amount])));
  check('the copied offer has no lender link and no offer code', t1.offers[0].redirectionUrl === null && t1.offers[0].offerCode === null);
  const src: any = await prisma.offer.findFirst({ where: { applicationId: n1.id } });
  check('the customer\'s own offer is untouched', src.redirectionUrl?.includes('OFF-OWNER') && src.offerCode === 'OFF-OWNER');

  api.close();
  await prisma.$disconnect();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
