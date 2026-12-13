// Revasure (AryseFin ONDC) offers, end to end, against FAKE Revasure + AryseFin + lender servers on localhost
// and a THROWAWAY database: the lead (new field list, every outcome), offers saved as Offer rows and listed
// first, offer ids staying stable while the search saves again, the "choose your amount" step (answered from
// our database, sent to the lender, every failure), and Apply (first time, repeat). Nothing real is contacted.
// Run with: cd server && bash scripts/journey/run-revasure-offers.sh
import http from 'node:http';

(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;

  // ── fake Revasure + AryseFin + lender, one server ──
  type Json = Record<string, any>;
  const leads: Json[] = [];
  const answers = new Map<string, Json[]>(); // mobile → getFirstPageData reply
  const steps = new Map<string, Json>(); // `${txn}|${bpp}` → the lender's latest on_select
  const calls = { firstPage: 0, context: 0, form: [] as Json[], select: [] as Json[] };
  const mode = { revasureDown: false, formFail: false, selectNack: false, silent: false };
  let stamp = 0;
  const ts = () => new Date(Date.UTC(2026, 11, 12, 10, 0, stamp++)).toISOString();

  const tag = (code: string, value: string) => ({ descriptor: { code }, value });
  const onSearch = (bpp: string, txn: string, min: string) => ({
    context: { action: 'on_search', bpp_id: bpp, transaction_id: txn, timestamp: ts() },
    message: { catalog: { providers: [{ items: [{ tags: [{ descriptor: { code: 'GENERAL_INFO' }, list: [tag('MIN_LOAN_AMOUNT', min)] }] }] }] } },
  });
  const onSelect = (port: number, bpp: string, txn: string, name: string, o: { principal: number; rate: string; months: number; headings: string[]; cur: number; form: string }) => {
    const interest = Math.round(o.principal * 0.05);
    const fee = Math.round(o.principal * 0.02);
    const total = o.principal + interest;
    return {
      context: { action: 'on_select', bpp_id: bpp, bpp_uri: `http://127.0.0.1:${port}/bpp/${bpp}`, transaction_id: txn, timestamp: ts(), version: '2.0.1' },
      message: {
        order: {
          provider: { id: `prov-${bpp}`, descriptor: { name, images: [{ url: `https://${bpp}/logo.png` }] } },
          items: [{
            id: `item-${bpp}`,
            price: { currency: 'INR', value: String(total) },
            tags: [{ descriptor: { code: 'LOAN_INFO' }, list: [
              tag('INTEREST_RATE', o.rate), tag('TERM', `${o.months} Months`), tag('INSTALLMENT_AMOUNT', String(Math.round(total / o.months))),
              tag('ANNUAL_PERCENTAGE_RATE', '22.5%'), tag('NUMBER_OF_INSTALLMENTS_OF_REPAYMENT', String(o.months)),
              tag('FORECLOSURE_FEE', '4% + GST'), tag('DELAY_PENALTY_FEE', '2% (p.m.)'), tag('KFS_LINK', `https://${bpp}/kfs`),
            ] }],
            xinput: { head: { headings: o.headings, index: { min: 0, cur: o.cur, max: o.headings.length - 1 } }, form: { id: `form-${bpp}-${o.cur}`, url: `http://127.0.0.1:${port}/lenderform/get/${o.form}/${bpp}` } },
          }],
          quote: { price: { value: String(total) }, breakup: [
            { title: 'PRINCIPAL', price: { value: String(o.principal) } }, { title: 'INTEREST', price: { value: String(interest) } },
            { title: 'PROCESSING_FEE', price: { value: String(fee) } }, { title: 'NET_DISBURSED_AMOUNT', price: { value: String(o.principal - fee) } },
          ] },
        },
      },
    };
  };

  const CFL = 'cfl.lenderbridge.uat.ignosis.ai';
  const BFL = 'bfl.lenderbridge.uat.ignosis.ai';
  const MPK = 'preprod.credit.ondc.mpokket.aarthiklabs.com';
  const TRF = 'preprod.credit.ondc.truefund.aarthiklabs.com';
  const AMT = ['Set Loan Amount', 'Know your Customer'];
  let port = 0;
  /** Seed what the lenders "answered" for a mobile. */
  const seedAnswers = (mobile: string, txn: string, lenders: Array<[string, string, number]>) => {
    const out: Json[] = [];
    for (const [bpp, name, principal] of lenders) {
      out.push(onSearch(bpp, txn, bpp === MPK ? '2000' : '10000'));
      const sel = bpp === BFL
        ? onSelect(port, bpp, txn, name, { principal, rate: '16%', months: 6, headings: ['JOURNEY_OFFLINE'], cur: 0, form: 'kyc' })
        : onSelect(port, bpp, txn, name, { principal, rate: bpp === TRF ? '1% per day' : '12%', months: bpp === TRF ? 1 : 10, headings: AMT, cur: 0, form: 'offer-update' });
      out.push(sel);
      steps.set(`${txn}|${bpp}`, sel);
    }
    answers.set(mobile, out);
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = req.url || '';
      const json = (code: number, body: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
      const form = () => {
        const ct = String(req.headers['content-type'] || '');
        if (ct.includes('multipart/form-data')) {
          const out: Json = {};
          for (const m of raw.matchAll(/name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g)) out[m[1]] = m[2];
          return out;
        }
        return Object.fromEntries(new URLSearchParams(raw));
      };
      if (url === '/api/inbound/leads') {
        const body = JSON.parse(raw || '{}');
        leads.push({ body, auth: req.headers.authorization });
        if (mode.revasureDown) return json(500, { status: false, message: 'Internal server error' });
        if (Number(body.monthlyIncome) >= 200000) return json(422, { status: false, result: 'rejected', message: 'Lead rejected by provider', lead_id: 'lead_rej', source_lead_id: body.source_lead_id });
        if (Number(body.residentialPincode) !== 411014) return json(409, { status: false, result: 'not_eligible', message: 'try again after 30 days', lead_id: 'lead_ne', source_lead_id: body.source_lead_id });
        return json(201, { status: true, lead_id: `lead_${leads.length}`, source_lead_id: body.source_lead_id, offer_url: `http://127.0.0.1:${port}/ondc?mobilenumber=${body.mobilenumber}` });
      }
      if (url === '/getFirstPageData') { calls.firstPage++; return json(200, answers.get(form().mobileNumber) ?? []); }
      if (url === '/setFrontendContext') {
        calls.context++;
        const f = form();
        const m = steps.get(`${f.transactionId}|${f.bppId}`);
        return m ? json(200, { api: '/on_select', content: JSON.stringify(m) }) : json(404, {});
      }
      if (url.startsWith('/lenderform/post/')) {
        const f = form();
        calls.form.push({ url, ...f });
        if (mode.formFail) return json(500, { error: 'lender down' });
        return json(200, { submission_id: `sub-${calls.form.length}` });
      }
      if (url === '/select') {
        const body = JSON.parse(raw || '{}');
        calls.select.push({ body, auth: req.headers.authorization });
        if (mode.selectNack) return json(200, { gateway_response: { message: { ack: { status: 'NACK' } } } });
        if (!mode.silent) {
          const prev = steps.get(`${body.transactionId}|${body.bppId}`)!;
          const name = prev.message.order.provider.descriptor.name;
          steps.set(`${body.transactionId}|${body.bppId}`, onSelect(port, body.bppId, body.transactionId, name, { principal: Number(body.loanAmount), rate: '12%', months: 10, headings: AMT, cur: 1, form: 'kyc' }));
        }
        return json(200, { transaction_id: body.transactionId, gateway_response: { message: { ack: { status: 'ACK' } } } });
      }
      json(200, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as { port: number }).port;

  // ── environment for the code under test (read at call time) ──
  Object.assign(process.env, {
    REVASURE_ENABLED: 'true', REVASURE_TOKEN: 'test-revasure-token', REVASURE_BASE_URL: `http://127.0.0.1:${port}`, REVASURE_BASKET_ID: 'b_test',
    REVASURE_OFFERS_API: `http://127.0.0.1:${port}`, REVASURE_BROWSER_PATH: 'none', REVASURE_OFFERS_ENABLED: 'true',
    ARYSEFIN_BASIC_AUTH: 'dGVzdDp0ZXN0', LENDER_PROVIDER: 'mock',
  });

  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAccess } = await import(`${SRC}/lib/jwt.js`);
  const { saveRevasureOffers, revasureSearchStatus } = await import(`${SRC}/lib/revasureOfferSearch.js`);
  const { parseRevasureOffers } = await import(`${SRC}/lib/revasureOffers.js`);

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
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // ── seed: two mock (Aurix-style) partners and the test people ──
  for (const [name, apr] of [['Mock Bank One', 14.5], ['Mock Bank Two', 16]] as const) {
    await prisma.lenderPartner.upsert({ where: { name }, update: { active: true, provider: 'mock' }, create: { name, baseApr: apr, provider: 'mock', active: true } });
  }
  const person = async (phone: string, over: Json = {}) => {
    const u = await prisma.user.create({ data: {
      phone, phoneVerified: true, fullName: 'Asha Rao', firstName: 'Asha', lastName: 'Rao', email: `asha.${phone}@example.com`, gender: 'female',
      dob: new Date('1992-05-10T00:00:00Z'), pincode: '411014', employment: 'salaried', monthlyIncome: 50000, company: 'Test Pvt Ltd',
      addressLine1: '12 Test Road', city: 'Pune', state: 'Maharashtra', maritalStatus: 'unmarried', ...over,
    } });
    return { id: u.id, phone, token: signAccess({ sub: u.id, phone }) };
  };
  const apply = async (p: { token: string }) => {
    const a = await call(p.token, 'POST', '/api/applications', { loanType: 'personal', amount: 100000, tenureMonths: 12 });
    const id = a.d?.application?.id as string;
    const pre = await call(p.token, 'POST', `/api/applications/${id}/prequalify`, {});
    return { id, pre };
  };
  const settle = async (p: { token: string }, id: string) => {
    for (let i = 0; i < 40; i++) {
      const g = await call(p.token, 'GET', `/api/applications/${id}`);
      if (g.d?.revasureOffers?.state !== 'searching') return g;
      await sleep(250);
    }
    return call(p.token, 'GET', `/api/applications/${id}`);
  };
  const rev = (g: any) => ((g.d?.application?.offers ?? []) as any[]).filter((o) => o.offerType === 'revasure_ondc');

  // ════ 1. Happy path: lead, offers, order ════
  const A = await person('9000000101');
  seedAnswers(A.phone, 'txn-A', [[CFL, 'Chinmay Finlease Limited', 89000], [BFL, 'Bajaj Finserv Limited', 88000], [MPK, 'mPokket', 50000]]);
  const a1 = await apply(A);
  check('1.1 prequalify answers 200 with the mock lender offers', a1.pre.s === 200 && a1.pre.d.offers.length >= 1, `status ${a1.pre.s}, offers ${a1.pre.d?.offers?.length}`);
  check('1.2 the Revasure lead was created (201)', a1.pre.d?.revasure?.status === 'success' && a1.pre.d.revasure.httpStatus === 201, JSON.stringify(a1.pre.d?.revasure));
  const leadA = leads[leads.length - 1];
  check('1.3 the lead carries the bearer token and the new field names', leadA.auth === 'Bearer test-revasure-token' && leadA.body.mobilenumber === A.phone && leadA.body.nameAsPerPan === 'Asha Rao' && leadA.body.gender === '2' && leadA.body.employmentType === '1' && leadA.body.residentialPincode === 411014 && leadA.body.fatherName === 'Not Provided' && !('mobile_number' in leadA.body) && !('otp' in leadA.body), JSON.stringify(Object.keys(leadA.body)));
  const g1 = await settle(A, a1.id);
  const r1 = rev(g1);
  check('1.4 the search ended "done" and saved one offer per lender', g1.d.revasureOffers.state === 'done' && r1.length === 3, `state ${g1.d?.revasureOffers?.state}, offers ${r1.length}`);
  const offs = g1.d.application.offers as any[];
  check('1.5 Revasure offers are listed FIRST (application)', offs.slice(0, 3).every((o) => o.offerType === 'revasure_ondc') && offs.slice(3).every((o) => o.offerType !== 'revasure_ondc'), offs.map((o) => o.offerType || 'mock').join(','));
  const list = await call(A.token, 'GET', '/api/applications');
  const lo = (list.d.applications.find((x: any) => x.id === a1.id)?.offers ?? []) as any[];
  check('1.6 Revasure offers are listed first in the applications list too', lo.length === offs.length && lo.slice(0, 3).every((o) => o.offerType === 'revasure_ondc'));
  const only = await call(A.token, 'GET', `/api/applications/${a1.id}/offers`);
  check('1.7 …and in the offers list', (only.d.offers as any[]).slice(0, 3).every((o) => o.offerType === 'revasure_ondc'));
  const cfl = r1.find((o) => o.externalPartnerId === CFL);
  const bfl = r1.find((o) => o.externalPartnerId === BFL);
  const mpk = r1.find((o) => o.externalPartnerId === MPK);
  check('1.8 an offer has the lender name, logo, amount, rate, EMI option and the one-lender link', cfl?.lenderName === 'Chinmay Finlease Limited' && cfl.amount === 89000 && cfl.apr === 12 && cfl.emiOptions?.length === 1 && cfl.emiOptions[0].tenureMonths === 10 && /\/ondc\/loanapprovefetch\?/.test(cfl.redirectionUrl) && cfl.redirectionUrl.includes(`mobileNumber=${A.phone}`) && !!cfl.lenderLogoUrl, JSON.stringify({ n: cfl?.lenderName, a: cfl?.amount, apr: cfl?.apr, u: cfl?.redirectionUrl }));
  check('1.9 the saved offer records who needs an amount: Chinmay yes, Bajaj (offline) no, mPokket (sent by their page) no', cfl.rawOffer.needsAmount === true && bfl.rawOffer.needsAmount === false && mpk.rawOffer.needsAmount === false, `${cfl.rawOffer.needsAmount}/${bfl.rawOffer.needsAmount}/${mpk.rawOffer.needsAmount}`);
  check('1.10 the application is offers_ready', g1.d.application.status === 'offers_ready');
  const leadRow = await prisma.revasureLead.findFirst({ where: { userId: A.id } });
  check('1.11 the stored lead request never holds a full PAN', !/[A-Z]{5}[0-9]{4}[A-Z]/.test(JSON.stringify(leadRow?.requestBody ?? {})), JSON.stringify((leadRow?.requestBody as any)?.pan));

  // ════ 2. Offer ids stay stable while the search saves again ════
  const idsBefore = Object.fromEntries(r1.map((o) => [o.externalPartnerId, o.id]));
  seedAnswers(A.phone, 'txn-A', [[CFL, 'Chinmay Finlease Limited', 90000], [BFL, 'Bajaj Finserv Limited', 88000], [MPK, 'mPokket', 50000], [TRF, 'TrueFund', 37000]]);
  await saveRevasureOffers(a1.id, parseRevasureOffers(answers.get(A.phone)), `http://127.0.0.1:${port}/ondc?mobilenumber=${A.phone}`, A.phone);
  const r2 = rev(await call(A.token, 'GET', `/api/applications/${a1.id}`));
  check('2.1 a later save keeps every lender\'s offer id', [CFL, BFL, MPK].every((b) => r2.find((o) => o.externalPartnerId === b)?.id === idsBefore[b]));
  check('2.2 …updates the changed terms in place', r2.find((o) => o.externalPartnerId === CFL)?.amount === 90000);
  check('2.3 …and adds the lender that answered later', r2.length === 4 && !!r2.find((o) => o.externalPartnerId === TRF));
  check('2.4 one EMI option per offer after the update (no leftovers)', r2.every((o) => o.emiOptions.length === 1));
  seedAnswers(A.phone, 'txn-A', [[CFL, 'Chinmay Finlease Limited', 90000], [BFL, 'Bajaj Finserv Limited', 88000], [MPK, 'mPokket', 50000]]);
  await saveRevasureOffers(a1.id, parseRevasureOffers(answers.get(A.phone)), `http://127.0.0.1:${port}/ondc?mobilenumber=${A.phone}`, A.phone);
  const r3 = rev(await call(A.token, 'GET', `/api/applications/${a1.id}`));
  check('2.5 a lender that is no longer in the answers loses its unapplied offer', r3.length === 3 && !r3.find((o) => o.externalPartnerId === TRF));

  // ════ 3. The amount step ════
  const cflId = idsBefore[CFL];
  const ctxBefore = calls.context;
  const s1 = await call(A.token, 'GET', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`);
  check('3.1 Chinmay needs an amount, with the range min → approved', s1.s === 200 && s1.d.needsAmount === true && s1.d.min === 10000 && s1.d.max === 90000, JSON.stringify(s1.d));
  check('3.2 …answered from our database (no call to AryseFin on the tap)', calls.context === ctxBefore, `${calls.context - ctxBefore} calls`);
  const s2 = await call(A.token, 'GET', `/api/applications/${a1.id}/offers/${idsBefore[MPK]}/revasure-amount`);
  const s3 = await call(A.token, 'GET', `/api/applications/${a1.id}/offers/${idsBefore[BFL]}/revasure-amount`);
  const mockOffer = offs.find((o) => o.offerType !== 'revasure_ondc');
  const s4 = await call(A.token, 'GET', `/api/applications/${a1.id}/offers/${mockOffer.id}/revasure-amount`);
  check('3.3 mPokket, Bajaj and a non-Revasure offer need no amount', s2.d.needsAmount === false && s3.d.needsAmount === false && s4.d.needsAmount === false);
  for (const [label, amount] of [['below the minimum', 9000], ['above what was approved', 90001], ['not a whole number', 50000.5], ['negative', -5]] as const) {
    const bad = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount });
    check(`3.4 an amount ${label} is refused (400) and nothing is sent`, bad.s === 400 && calls.form.length === 0, `status ${bad.s}`);
  }
  mode.formFail = true;
  const f1 = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount: 50000 });
  mode.formFail = false;
  check('3.5 the lender refusing the amount form → 502 lender_refused, select not called', f1.s === 502 && f1.d.code === 'lender_refused' && calls.select.length === 0, JSON.stringify(f1.d));
  mode.selectNack = true;
  const f2 = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount: 50000 });
  mode.selectNack = false;
  check('3.6 select not acknowledged → 502 lender_refused', f2.s === 502 && f2.d.code === 'lender_refused', JSON.stringify(f2.d));
  const still = rev(await call(A.token, 'GET', `/api/applications/${a1.id}`)).find((o) => o.id === cflId);
  check('3.7 after a refusal the offer is unchanged and still asks for an amount', still?.amount === 90000 && still.rawOffer.needsAmount === true);
  const ok = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount: 54000 });
  const sel = calls.select[calls.select.length - 1];
  const frm = calls.form[calls.form.length - 1];
  check('3.8 a valid amount → 200 with the updated offer, same id', ok.s === 200 && ok.d.offer.id === cflId && ok.d.offer.amount === 54000, `status ${ok.s}, amount ${ok.d?.offer?.amount}`);
  check('3.9 the amount went to the lender form (/get/ → /post/) with the form id', frm?.requestAmount === '54000' && frm.url.includes('/lenderform/post/offer-update/') && !!frm.formId, JSON.stringify(frm));
  check('3.10 select was called with Basic auth, stage 2 and the submission', sel?.auth === 'Basic dGVzdDp0ZXN0' && sel.body.stage === 2 && sel.body.loanAmount === '54000' && !!sel.body.submissionId && sel.body.mobileNumber === A.phone && sel.body.transactionId === 'txn-A', JSON.stringify(sel?.body));
  check('3.11 the updated offer keeps the first approved amount as the maximum, has one EMI option and no longer asks for an amount', ok.d.offer.rawOffer.approvedAmount === 90000 && ok.d.offer.rawOffer.needsAmount === false && ok.d.offer.emiOptions.length === 1 && ok.d.offer.emi > 0, JSON.stringify({ a: ok.d.offer.rawOffer.approvedAmount, n: ok.d.offer.rawOffer.needsAmount }));
  const s5 = await call(A.token, 'GET', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`);
  check('3.12 the amount screen is not offered a second time', s5.d.needsAmount === false);
  const again = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount: 54000 });
  check('3.13 sending an amount again → 409 not_needed', again.s === 409 && again.d.code === 'not_needed', JSON.stringify(again.d));

  // a second person: stale "needs amount" flag, lender silent, someone else's offer
  const B = await person('9000000102');
  seedAnswers(B.phone, 'txn-B', [[CFL, 'Chinmay Finlease Limited', 70000]]);
  const b1 = await apply(B);
  const bOffer = rev(await settle(B, b1.id))[0];
  const other = await call(B.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/revasure-amount`, { amount: 50000 });
  check('3.14 another customer cannot send an amount for this offer', other.s === 404 || other.s === 403, `status ${other.s}`);
  const missing = await call(B.token, 'POST', `/api/applications/${b1.id}/offers/00000000-0000-0000-0000-000000000000/revasure-amount`, { amount: 50000 });
  check('3.15 an unknown offer id → 404', missing.s === 404);
  // the customer chose the amount on the lender's page meanwhile: our flag is stale
  steps.set(`txn-B|${CFL}`, onSelect(port, CFL, 'txn-B', 'Chinmay Finlease Limited', { principal: 60000, rate: '12%', months: 10, headings: AMT, cur: 1, form: 'kyc' }));
  const stale = await call(B.token, 'POST', `/api/applications/${b1.id}/offers/${bOffer.id}/revasure-amount`, { amount: 50000 });
  const after = await call(B.token, 'GET', `/api/applications/${b1.id}/offers/${bOffer.id}/revasure-amount`);
  check('3.16 a lender already past the amount step → 409 not_needed, and we stop asking', stale.s === 409 && stale.d.code === 'not_needed' && after.d.needsAmount === false, `${stale.s} ${JSON.stringify(after.d)}`);

  const C = await person('9000000103');
  seedAnswers(C.phone, 'txn-C', [[CFL, 'Chinmay Finlease Limited', 70000]]);
  const c1 = await apply(C);
  const cOffer = rev(await settle(C, c1.id))[0];
  mode.silent = true;
  const t0 = Date.now();
  const quiet = await call(C.token, 'POST', `/api/applications/${c1.id}/offers/${cOffer.id}/revasure-amount`, { amount: 50000 });
  mode.silent = false;
  check('3.17 the lender never answering → 502 no_answer after the wait, offer unchanged', quiet.s === 502 && quiet.d.code === 'no_answer' && Date.now() - t0 > 20_000, `${quiet.s} ${quiet.d?.code} after ${Math.round((Date.now() - t0) / 1000)}s`);
  const savedAuth = process.env.ARYSEFIN_BASIC_AUTH;
  process.env.ARYSEFIN_BASIC_AUTH = '';
  const noAuth = await call(C.token, 'GET', `/api/applications/${c1.id}/offers/${cOffer.id}/revasure-amount`);
  process.env.ARYSEFIN_BASIC_AUTH = savedAuth;
  check('3.18 without the AryseFin setting the amount screen is not offered', noAuth.s === 200 && noAuth.d.needsAmount === false);

  // ════ 4. Apply ════
  const ap1 = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/apply`);
  check('4.1 Apply on a Revasure offer → the one-lender link', ap1.s === 200 && !ap1.d.duplicate && /\/ondc\/loanapprovefetch\?/.test(ap1.d.redirectionUrl ?? ''), JSON.stringify({ s: ap1.s, dup: ap1.d?.duplicate }));
  const ap2 = await call(A.token, 'POST', `/api/applications/${a1.id}/offers/${cflId}/apply`);
  check('4.2 Apply again → "already applied" (the app reopens the lender page for Revasure)', ap2.s === 200 && ap2.d.duplicate === true && ap2.d.lenderApplicationId === ap1.d.lenderApplicationId);
  seedAnswers(A.phone, 'txn-A', [[CFL, 'Chinmay Finlease Limited', 91000], [BFL, 'Bajaj Finserv Limited', 88000], [MPK, 'mPokket', 50000]]);
  await saveRevasureOffers(a1.id, parseRevasureOffers(answers.get(A.phone)), `http://127.0.0.1:${port}/ondc?mobilenumber=${A.phone}`, A.phone);
  const r4 = rev(await call(A.token, 'GET', `/api/applications/${a1.id}`));
  const appliedRow = r4.find((o) => o.id === cflId);
  check('4.3 a later save leaves an applied offer exactly as it was applied', !!appliedRow && appliedRow.applied === true && appliedRow.amount === 54000, JSON.stringify({ amount: appliedRow?.amount }));
  check('4.4 …and never duplicates that lender', r4.filter((o) => o.externalPartnerId === CFL).length === 1);

  // ════ 5. Lead outcomes ════
  const D = await person('9000000104', { pincode: '500034' });
  seedAnswers(D.phone, 'txn-D', [[CFL, 'Chinmay Finlease Limited', 70000]]);
  const d1 = await apply(D);
  const gD = await settle(D, d1.id);
  check('5.1 a pincode Revasure declines (409) → not eligible, no search, no Revasure offers; the other offers still come', d1.pre.s === 200 && d1.pre.d.revasure.status === 'ineligible' && d1.pre.d.offers.length >= 1 && rev(gD).length === 0 && gD.d.revasureOffers.state === 'off', JSON.stringify({ r: d1.pre.d?.revasure?.status, st: gD.d?.revasureOffers?.state }));

  const E = await person('9000000105', { monthlyIncome: 500000 });
  const e1 = await apply(E);
  check('5.2 "Lead rejected by provider" (422) → not eligible, not a technical failure', e1.pre.d.revasure.status === 'ineligible' && e1.pre.d.revasure.httpStatus === 422, JSON.stringify(e1.pre.d?.revasure));

  const F = await person('9000000106', { monthlyIncome: 6000 });
  const before = leads.length;
  const f = await apply(F);
  check('5.3 a stated income under 10,000 → saved as low income and NOT sent', f.pre.d.revasure.status === 'low_income' && leads.length === before, `${f.pre.d?.revasure?.status}, sent ${leads.length - before}`);

  const G = await person('9000000107');
  mode.revasureDown = true;
  const gq = await apply(G);
  mode.revasureDown = false;
  check('5.4 Revasure down (500) → failed, and the eligibility check still answers with the other offers', gq.pre.s === 200 && gq.pre.d.revasure.status === 'failed' && gq.pre.d.offers.length >= 1, JSON.stringify(gq.pre.d?.revasure));
  seedAnswers(G.phone, 'txn-G', [[MPK, 'mPokket', 50000]]);
  const gq2 = await call(G.token, 'POST', `/api/applications/${gq.id}/prequalify`, {});
  const gG = await settle(G, gq.id);
  check('5.5 a failed lead can be sent again: the retry succeeds and its offers arrive', gq2.d.revasure.status === 'success' && rev(gG).length === 1, `${gq2.d?.revasure?.status}, offers ${rev(gG).length}`);

  // a FRESH check (details changed) replaces the other lenders' offers but keeps Revasure's
  const gBefore = (await call(G.token, 'GET', `/api/applications/${gq.id}`)).d.application.offers as any[];
  await prisma.user.update({ where: { id: G.id }, data: { monthlyIncome: 60000 } });
  const gq3 = await call(G.token, 'POST', `/api/applications/${gq.id}/prequalify`, {});
  const gAfter = (await settle(G, gq.id)).d.application.offers as any[];
  const nonRev = (l: any[]) => l.filter((o) => o.offerType !== 'revasure_ondc');
  check('5.5b a fresh check replaces the other offers without piling them up, and keeps the Revasure offer and its id', gq3.s === 200 && !gq3.d.reused && nonRev(gAfter).length === nonRev(gBefore).length && nonRev(gAfter).every((o) => !nonRev(gBefore).some((b) => b.id === o.id)) && rev({ d: { application: { offers: gAfter } } }).length === 1 && rev({ d: { application: { offers: gAfter } } })[0].id === rev({ d: { application: { offers: gBefore } } })[0].id, `before ${gBefore.length}, after ${gAfter.length}, reused ${gq3.d?.reused}`);
  const kOnly = await prisma.offer.findMany({ where: { applicationId: gq.id, offerType: 'revasure_ondc' }, select: { recommended: true } });
  check('5.5c a Revasure offer is not marked recommended when other offers exist', kOnly.every((o) => o.recommended === false));

  const sentBefore = leads.length;
  const a2 = await call(A.token, 'POST', `/api/applications/${a1.id}/prequalify`, {});
  check('5.6 one lead per number: a second check sends nothing and is "skipped"', a2.d.revasure.status === 'skipped' && leads.length === sentBefore, `${a2.d?.revasure?.status}, sent ${leads.length - sentBefore}`);
  const gA = await settle(A, a1.id);
  check('5.7 …and the offers are still there afterwards (found again from the earlier lead)', rev(gA).length === 3, `offers ${rev(gA).length}`);
  check('5.8 …with the applied offer untouched', rev(gA).find((o) => o.id === cflId)?.amount === 54000);

  const H = await person('9000000108');
  const h1 = await apply(H); // no answers seeded, no browser
  const gH = await settle(H, h1.id);
  check('5.9 a lead with no lender answers and no browser → search ends "none", no Revasure offers', h1.pre.d.revasure.status === 'success' && gH.d.revasureOffers.state === 'none' && rev(gH).length === 0, gH.d?.revasureOffers?.state);

  process.env.REVASURE_ENABLED = 'false';
  const I = await person('9000000109');
  const i1 = await apply(I);
  process.env.REVASURE_ENABLED = 'true';
  check('5.10 Revasure switched off → "disabled", nothing sent, the check still works', i1.pre.s === 200 && i1.pre.d.revasure.status === 'disabled' && i1.pre.d.offers.length >= 1);

  process.env.REVASURE_OFFERS_ENABLED = 'false';
  const J = await person('9000000110');
  seedAnswers(J.phone, 'txn-J', [[MPK, 'mPokket', 50000]]);
  const j1 = await apply(J);
  await sleep(600);
  const gJ = await call(J.token, 'GET', `/api/applications/${j1.id}`);
  process.env.REVASURE_OFFERS_ENABLED = 'true';
  check('5.11 offers search switched off → the lead is still sent but no offers are fetched', j1.pre.d.revasure.status === 'success' && rev(gJ).length === 0 && revasureSearchStatus(j1.id).state === 'off');

  // an application Aurix said no to becomes offers_ready when Revasure has offers
  const K = await person('9000000111');
  const kApp = await prisma.loanApplication.create({ data: { userId: K.id, loanType: 'personal', amount: 100000, tenureMonths: 12, status: 'rejected', prequalifyReason: 'not_eligible', ref: 'SL-999001' } as any });
  seedAnswers(K.phone, 'txn-K', [[MPK, 'mPokket', 50000]]);
  await saveRevasureOffers(kApp.id, parseRevasureOffers(answers.get(K.phone)), `http://127.0.0.1:${port}/ondc?mobilenumber=${K.phone}`, K.phone);
  const kRow = await prisma.loanApplication.findUnique({ where: { id: kApp.id }, include: { offers: true } });
  check('5.12 an application with no other offers becomes offers_ready, and the Revasure offer is the recommended one', kRow?.status === 'offers_ready' && kRow.prequalifyReason === null && kRow.offers.length === 1 && kRow.offers[0].recommended === true, `${kRow?.status}`);

  console.log(`\n${fails === 0 ? 'ALL PASSED' : fails + ' FAILED'}`);
  api.close();
  server.close();
  await prisma.$disconnect();
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
