// Deleted-account backup, end to end: the REAL routes over HTTP against a THROWAWAY database (nothing real is sent).
// Checks: the app and website delete save a sealed copy first; an admin erasure does too; the copy holds the person's
// records with secrets stripped; only super admins can list/read; only the PAN is masked; views are audited;
// a copy that cannot be saved stops the delete. Run with: cd server && bash scripts/journey/run-deleted-account.sh
import net from 'node:net';
import http from 'node:http';

(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;
  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };

  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAccess } = await import(`${SRC}/lib/jwt.js`);
  const { signAdminAccess } = await import(`${SRC}/lib/adminJwt.js`);
  const { encryptPan } = await import(`${SRC}/lib/pii.js`);
  const { refreshTimings } = await import(`${SRC}/lib/timingsStore.js`);
  await refreshTimings();

  const api = http.createServer(createApp());
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}`;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) as any };
  };

  // ── people: one app user with records everywhere, one website user, one CRM-only customer an admin erases
  const asha = await prisma.user.create({ data: {
    phone: '9000000081', fullName: 'ASHA RAO', email: 'asha@example.com', panEnc: encryptPan('ABCDE1234F'), panOnFile: true,
    passwordHash: 'secret-hash', aurixToken: 'secret-token', addressLine1: '12 MG Road', city: 'Pune', creditScore: 712,
  } });
  const ashaC = await prisma.customer.create({ data: { phone: asha.phone, userId: asha.id, name: 'Asha R' } });
  await prisma.journeyEvent.create({ data: { customerId: ashaC.id, name: 'otp_verified', channel: 'app' } as any }).catch((e: Error) => console.log('note: journey event', e.message.split('\n')[0]));
  const app1 = await prisma.loanApplication.create({ data: { userId: asha.id, ref: 'SL-900081', amount: 50000, status: 'offers_ready' } as any });
  const partner = await prisma.lenderPartner.create({ data: { name: 'Test Lender', baseApr: 18 } as any }).catch((e: Error) => { console.log('note: partner', e.message.split('\n')[0]); return null; });
  await prisma.offer.create({ data: { applicationId: app1.id, partnerId: partner?.id, amount: 50000, apr: 18, tenureMonths: 12, emi: 4600, processingFee: 999 } as any }).catch((e: Error) => console.log('note: offer', e.message.split('\n')[0]));
  await prisma.consent.create({ data: { userId: asha.id, type: 'terms', granted: true } });
  await prisma.callAttempt.create({ data: { phone: asha.phone, customerId: ashaC.id, channel: 'phone_outbound' } as any }).catch((e: Error) => console.log('note: call', e.message.split('\n')[0]));
  await prisma.lead.create({ data: { phone: asha.phone, name: 'Asha', token: 'lead-token-0081' } as any }).catch((e: Error) => console.log('note: lead', e.message.split('\n')[0]));

  const ravi = await prisma.user.create({ data: { phone: '9000000082', fullName: 'Ravi Kumar' } });
  const meenaC = await prisma.customer.create({ data: { phone: '9000000083', name: 'Meena CRM' } });

  const superA = await prisma.adminUser.create({ data: { email: 'boss@swiftloan.ai', passwordHash: 'x', name: 'Boss', role: 'super_admin' } });
  const plainA = await prisma.adminUser.create({ data: { email: 'agent@swiftloan.ai', passwordHash: 'x', name: 'Agent', role: 'admin' } });
  const superTok = signAdminAccess({ sub: superA.id, email: superA.email, role: 'super_admin' });
  const plainTok = signAdminAccess({ sub: plainA.id, email: plainA.email, role: 'admin' });

  // ── 1. app delete (no body)
  let r = await call('DELETE', '/api/users/me', signAccess({ sub: asha.id, phone: asha.phone }));
  check('app delete answers 200', r.status === 200, JSON.stringify(r.body));
  check('app account is gone', !(await prisma.user.findUnique({ where: { id: asha.id } })));
  check('its CRM customer is gone', !(await prisma.customer.findUnique({ where: { id: ashaC.id } })));
  const copies = await prisma.deletedAccount.findMany({ omit: { dataEnc: false } });
  check('one copy saved', copies.length === 1);
  const c1 = copies[0];
  check('copy says app, no reason', c1?.source === 'app' && c1.reasonCode === null);
  check('list columns: name + phone + last 4', c1?.displayName === 'ASHA RAO' && c1.phone === '9000000081' && c1.phoneLast4 === '0081');
  check('status at deletion saved', c1?.statusKey === 'offers_ready' && !!c1.statusLabel, `${c1?.statusKey} / ${c1?.statusLabel} / ${c1?.statusDetail}`);
  check('where they left off saved', c1?.leftOffKey === 'offers_not_applied' && c1.leftOffLabel === 'Had offers, did not apply', `${c1?.leftOffKey} / ${c1?.leftOffLabel}`);
  check('latest application saved', c1?.lastAppRef === 'SL-900081' && c1.lastAppAmount === 50000 && c1.lastAppStatus === 'offers_ready');
  check('the PAN is not in the clear columns', !JSON.stringify({ ...c1, dataEnc: undefined }).includes('ABCDE1234F'));
  check('the copy itself is encrypted', !!c1?.dataEnc?.startsWith('v1.') && !c1.dataEnc.includes('ASHA'));
  check('had an application', c1?.hadApplication === true);
  check('counts list the application', (c1?.counts as any)?.applications === 1, JSON.stringify(c1?.counts));

  // ── 2. website delete with a reason
  r = await call('DELETE', '/api/users/me', signAccess({ sub: ravi.id, phone: ravi.phone }), { reason: 'privacy', source: 'website' });
  check('website delete answers 200', r.status === 200);
  const c2 = await prisma.deletedAccount.findFirst({ where: { formerUserId: ravi.id } });
  check('website copy keeps source + reason', c2?.source === 'website' && c2.reasonCode === 'privacy');

  // ── 3. admin erasure of a CRM-only customer
  r = await call('DELETE', `/api/admin/customers/${meenaC.id}`, superTok);
  check('admin erasure answers 200', r.status === 200, JSON.stringify(r.body));
  const c3 = await prisma.deletedAccount.findFirst({ where: { source: 'admin' } });
  check('admin copy names who deleted it', c3?.deletedBy === 'boss@swiftloan.ai' && c3.displayName === 'Meena CRM');

  // ── 4. who can see it
  r = await call('GET', '/api/admin/deleted-accounts', plainTok);
  check('a plain admin is refused the list', r.status === 403, String(r.status));
  r = await call('GET', `/api/admin/deleted-accounts/${c1.id}`, plainTok);
  check('a plain admin is refused a copy', r.status === 403);

  r = await call('GET', '/api/admin/deleted-accounts', superTok);
  check('super admin lists all 3, newest first', r.status === 200 && r.body.data.rows.length === 3 && r.body.data.rows[0].source === 'admin');
  check('totals per source', JSON.stringify(r.body.data.totals) === JSON.stringify({ all: 3, app: 1, website: 1, admin: 1, unpaidLoan: 0, last30: 3 }), JSON.stringify(r.body.data.totals));
  check('the list never carries the copy', !('dataEnc' in r.body.data.rows[0]));
  r = await call('GET', '/api/admin/deleted-accounts?search=9000000081', superTok);
  check('search by full number', r.body.data.rows.length === 1 && r.body.data.rows[0].id === c1.id);
  r = await call('GET', '/api/admin/deleted-accounts?search=0082', superTok);
  check('search by last 4', r.body.data.rows.length === 1 && r.body.data.rows[0].id === c2!.id);
  r = await call('GET', '/api/admin/deleted-accounts?search=asha', superTok);
  check('search by name', r.body.data.rows.length === 1);
  r = await call('GET', '/api/admin/deleted-accounts?source=website', superTok);
  check('filter by source', r.body.data.rows.length === 1 && r.body.data.rows[0].source === 'website');

  // ── 5. the copy, masked and revealed
  r = await call('GET', `/api/admin/deleted-accounts/${c1.id}`, superTok);
  const masked = r.body.data;
  const mText = JSON.stringify(masked.snapshot);
  check('PAN is masked', masked.snapshot.profile.pan === 'XXXXXX234F', masked.snapshot.profile.pan);
  check('everything else is shown', masked.snapshot.profile.phone === '9000000081' && masked.snapshot.profile.email === 'asha@example.com'
    && masked.snapshot.profile.addressLine1 === '12 MG Road', JSON.stringify(masked.snapshot.profile));
  check('the full PAN appears nowhere in the view', !mText.includes('ABCDE1234F'));
  check('masked view keeps name, city, score', masked.snapshot.profile.fullName === 'ASHA RAO' && masked.snapshot.profile.city === 'Pune' && masked.snapshot.profile.creditScore === 712);
  check('secrets were never saved', !mText.includes('secret-hash') && !mText.includes('secret-token') && !('panEnc' in masked.snapshot.profile));
  check('application, offer and consent are in the copy', masked.snapshot.applications?.[0]?.ref === 'SL-900081' && masked.snapshot.applications[0].offers?.length === 1 && masked.snapshot.consents?.length === 1);
  check('call and website lead are in the copy', masked.snapshot.calls?.length === 1 && masked.snapshot.leads?.length === 1, JSON.stringify(masked.counts));
  check('CRM customer is in the copy', masked.snapshot.customers?.[0]?.name === 'Asha R');
  r = await call('POST', `/api/admin/deleted-accounts/${c1.id}/reveal`, superTok);
  check('there is no way to unmask the PAN', r.status === 404, String(r.status));
  await new Promise((res) => setTimeout(res, 200));
  const audits = await prisma.adminAuditLog.findMany({ where: { entityId: c1.id }, orderBy: { createdAt: 'asc' } });
  check('opening it is in the Audit Log', audits.some((a: any) => a.method === 'GET' && a.status === 200), audits.map((a: any) => a.action).join(','));
  r = await call('GET', '/api/admin/deleted-accounts/00000000-0000-0000-0000-000000000000', superTok);
  check('unknown id is 404', r.status === 404);

  // ── 6. no copy, no delete
  const ken = await prisma.user.create({ data: { phone: '9000000084', fullName: 'Ken' } });
  // Make the copy impossible to save for this one person (a table rule), then try to delete them.
  await prisma.$executeRawUnsafe(`ALTER TABLE "DeletedAccount" ADD CONSTRAINT block_ken CHECK ("phoneLast4" IS DISTINCT FROM '0084')`);
  r = await call('DELETE', '/api/users/me', signAccess({ sub: ken.id, phone: ken.phone }));
  check('when the copy cannot be saved, the delete fails', r.status >= 500, String(r.status));
  check('...and the account is still there', !!(await prisma.user.findUnique({ where: { id: ken.id } })));
  await prisma.$executeRawUnsafe(`ALTER TABLE "DeletedAccount" DROP CONSTRAINT block_ken`);

  // ── 7. no self-deletion once a loan is approved (agreement stage) or disbursed
  const pay = await prisma.user.create({ data: { phone: '9000000085', fullName: 'Paid Out' } });
  const payApp = await prisma.loanApplication.create({ data: { userId: pay.id, ref: 'SL-900085', amount: 80000, status: 'offers_ready' } as any });
  const payOffer = await prisma.offer.create({ data: { applicationId: payApp.id, partnerId: partner!.id, amount: 80000, apr: 18, tenureMonths: 12, emi: 7300, processingFee: 999 } as any });
  await prisma.lenderApplication.create({ data: { applicationId: payApp.id, offerId: payOffer.id, amount: 80000, status: 'disbursed' } as any });
  const before = await prisma.deletedAccount.count();
  r = await call('GET', '/api/users/me/deletion-check', signAccess({ sub: pay.id, phone: pay.phone }));
  check('pre-check says not allowed (disbursed)', r.status === 200 && r.body.allowed === false && r.body.reason === 'disbursed', JSON.stringify(r.body));
  r = await call('DELETE', '/api/users/me', signAccess({ sub: pay.id, phone: pay.phone }), { reason: 'privacy', source: 'website' });
  check('a disbursed loan blocks the delete (423 + message)', r.status === 423 && /cannot be deleted/.test(r.body?.error ?? ''), `${r.status} ${JSON.stringify(r.body)}`);
  check('...the account is still there and no copy was made', !!(await prisma.user.findUnique({ where: { id: pay.id } })) && (await prisma.deletedAccount.count()) === before);
  const sign = await prisma.user.create({ data: { phone: '9000000086', fullName: 'Signing Now' } });
  const signApp = await prisma.loanApplication.create({ data: { userId: sign.id, ref: 'SL-900086', amount: 60000, status: 'rejected' } as any });
  await prisma.partnerReferral.create({ data: { userId: sign.id, applicationId: signApp.id, clientReferralId: 'SL-test-0086', lastStatus: 'AGREEMENT_SIGNED', appliedAt: new Date() } as any })
    .then(async () => {
      const rr = await call('DELETE', '/api/users/me', signAccess({ sub: sign.id, phone: sign.phone }));
      check('a Yubi agreement-signed referral blocks the delete', rr.status === 423 && rr.body?.reason === 'agreement', `${rr.status} ${JSON.stringify(rr.body)}`);
    })
    .catch((e: Error) => console.log('note: yubi referral seed', e.message.split('\n').pop()));
  const free = await prisma.user.create({ data: { phone: '9000000087', fullName: 'Early Stage' } });
  r = await call('GET', '/api/users/me/deletion-check', signAccess({ sub: free.id, phone: free.phone }));
  check('an early-stage person may still delete', r.body?.allowed === true && r.body?.reason === null, JSON.stringify(r.body));

  api.close();
  await prisma.$disconnect();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
