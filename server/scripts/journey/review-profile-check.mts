// Review profile for a test number (lib/reviewProfile.ts + lib/reviewNumbers.ts): the REAL save and sign-in path in a
// THROWAWAY database, with a FAKE lookup server on localhost to prove no lookup is made for such a number.
// Run with: cd server && bash scripts/journey/run-review-profile.sh
import http from 'node:http';

(async () => {
  const S = new URL('../../src/lib', import.meta.url).pathname;
  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };

  const lookups: string[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      lookups.push(JSON.parse(raw || '{}').mobile_no);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ http_response_code: 200, request_id: 'r', result_code: 102, message: 'no record found', result: null }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  process.env.DIGITAP_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const { prisma } = await import(`${S}/prisma.js`);
  const { refreshTimings } = await import(`${S}/timingsStore.js`);
  const { verifyOtpAndLogin, createOtp } = await import(`${S}/authSession.js`);
  const { startMobilePrefill, mobilePrefillSettled, usePrefillForApplication } = await import(`${S}/mobilePrefill.js`);
  const { refreshReviewNumbers, saveProfileFromCustomer, saveTypedProfile, clearProfile } = await import(`${S}/reviewNumbers.js`);
  const { isReviewPhone, hasReviewProfilePhone } = await import(`${S}/reviewLogin.js`);
  const { loadPan, userPanData } = await import(`${S}/storedPan.js`);
  const { encryptJson } = await import(`${S}/pii.js`);
  const { redactBody } = await import(`${S}/adminSecurity.js`);
  await refreshTimings();

  const PAN = 'CXXPD1234H';
  const CODE = '424242';
  const P = { owner: '9000000071', review: '9000000072', typed: '9000000073', real: '9000000074', off: '9000000075', bare: '9000000076' };
  const signIn = async (phone: string) => {
    const u = await prisma.user.upsert({ where: { phone }, create: { phone }, update: {} });
    await createOtp(phone, u.id);
    startMobilePrefill(u);
    await mobilePrefillSettled(u.id);
    await verifyOtpAndLogin({ phone, code: CODE, sessionId: null, refreshTtlMs: 60_000, source: 'app' });
    await mobilePrefillSettled(u.id);
    return prisma.user.findUnique({ where: { id: u.id }, omit: { creditScore: false, panEnc: false } }) as Promise<any>;
  };

  // ── the customer whose details are copied: an account with a PAN on file + looked-up details
  const owner = await prisma.user.create({
    data: { phone: P.owner, phoneVerified: true, firstName: 'Veera', lastName: 'Reddy', fullName: 'Veera Reddy', dob: new Date('1990-06-15T00:00:00Z'), gender: 'male', email: 'owner@example.com', ...userPanData(PAN) },
  });
  await prisma.mobilePrefill.create({
    data: { userId: owner.id, status: 'found', hasPan: true, dataEnc: encryptJson({ details: { pan: PAN, email: 'owner@example.com', creditScore: 790, alternateMobile: '9000000099', addressLine1: '12 Lake Road', city: 'Pune', state: 'Maharashtra', pincode: '411014', employment: 'salaried', incomeMax: 55000 }, raw: null }) },
  });

  const row = (phone: string, data: Record<string, unknown> = {}) => prisma.testLoginNumber.create({ data: { phone, ...data } });
  const review = await row(P.review, { sandbox: true, label: 'App Store review' });

  // ── 1. saving a profile copied from the customer
  const bad = await saveProfileFromCustomer(review.id, '9000000000');
  check('copy from a number with no account is refused', bad.ok === false);
  const saved = await saveProfileFromCustomer(review.id, P.owner);
  check('profile copied from the customer', saved.ok === true && saved.maskedPan === 'XXXXXX234H' && saved.name === 'Veera Reddy', JSON.stringify(saved));
  const listed: any = await prisma.testLoginNumber.findUnique({ where: { id: review.id } });
  check('the list row carries the masked PAN, the name and where it came from', listed.profileMaskedPan === 'XXXXXX234H' && listed.profileName === 'Veera Reddy' && listed.profileSource === 'copied from XXXXXX0071' && !!listed.profileAt);
  check('the encrypted profile is NOT part of an ordinary read', !('profileEnc' in listed));
  const enc: any = await prisma.testLoginNumber.findUnique({ where: { id: review.id }, omit: { profileEnc: false } });
  check('the PAN is not stored in the clear', typeof enc.profileEnc === 'string' && !enc.profileEnc.includes(PAN) && !JSON.stringify(listed).includes(PAN));
  check('sandbox + profile are known to the synchronous checks at once', isReviewPhone(P.review) && hasReviewProfilePhone(P.review));
  check('a PAN in an admin request body is redacted in the audit log', JSON.stringify(redactBody({ pan: PAN, firstName: 'A' })).includes(PAN) === false);

  // ── 2. signing in with the shared test code
  const u = await signIn(P.review);
  check('sign-in with the shared test code works', u.phoneVerified === true);
  check('no lookup by mobile number is made for a profile number', !lookups.includes(P.review), `lookups: ${lookups.join(',') || 'none'}`);
  check('the account is filled from the profile', u.firstName === 'Veera' && u.lastName === 'Reddy' && u.dob?.toISOString().slice(0, 10) === '1990-06-15' && u.gender === 'male' && u.city === 'Pune' && u.pincode === '411014' && u.employment === 'salaried' && u.monthlyIncome === 55000, JSON.stringify({ f: u.firstName, c: u.city, e: u.employment, i: u.monthlyIncome }));
  check('email, alternate number and credit score are NOT copied', u.email === null && u.alternateMobile === null && u.creditScore === null);
  check('PAN stored encrypted, "PAN on file" still off until Apply', !!u.panEnc && u.panOnFile === false);
  const mp = await prisma.mobilePrefill.findUnique({ where: { userId: u.id } });
  check('details on file are marked as a review profile', mp?.status === 'found' && mp.provider === 'review_profile' && mp.hasPan === true);
  check('no lender token is fetched for a sandbox number', (await prisma.user.findUnique({ where: { id: u.id }, select: { aurixToken: true } }))?.aurixToken == null);

  // ── 3. tapping Apply: step 1 skipped
  const peek = await usePrefillForApplication(u.id, { attach: false });
  check('peek: details found, PAN masked', peek.found === true && peek.maskedPan === 'XXXXXX234H' && peek.prefill.firstName === 'Veera' && !JSON.stringify(peek).includes(PAN));
  const used = await usePrefillForApplication(u.id, { attach: true });
  const after: any = await prisma.user.findUnique({ where: { id: u.id } });
  check('Apply: PAN attached, step 1 skipped', used.found === true && after.panOnFile === true && (await loadPan(u.id)) === PAN);

  // ── 4. works with the provider lookup switched off
  process.env.DIGITAP_ENABLED = 'false';
  await prisma.platformSetting.upsert({ where: { key: 'prefill.digitapEnabled' }, create: { key: 'prefill.digitapEnabled', value: false }, update: { value: false } });
  await refreshTimings();
  const offPeek = await usePrefillForApplication(u.id, { attach: false });
  check('still found with the provider lookup switched off', offPeek.found === true);
  check('the customer\'s own looked-up record is NOT used while the lookup is off', (await usePrefillForApplication(owner.id, { attach: false })).found === false);
  await prisma.platformSetting.update({ where: { key: 'prefill.digitapEnabled' }, data: { value: true } });
  process.env.DIGITAP_ENABLED = 'true';
  await refreshTimings();

  // ── 5. a typed profile, and replacing one
  const typedRow = await row(P.typed, { sandbox: true });
  const wrong = await saveTypedProfile(typedRow.id, { pan: 'NOPE', firstName: '', dob: '2020-01-01' });
  check('a typed profile with mistakes is refused with reasons', wrong.ok === false && wrong.errors.length === 3);
  const t = await saveTypedProfile(typedRow.id, { pan: 'abcpe1234f', firstName: 'Asha', lastName: 'Rao', dob: '1992-03-04', gender: 'female', city: 'Bengaluru', pincode: '560001' });
  check('a typed profile is saved', t.ok === true && t.maskedPan === 'XXXXXX234F');
  const tu = await signIn(P.typed);
  check('typed profile fills the account', tu.firstName === 'Asha' && tu.city === 'Bengaluru' && (await loadPan(tu.id).catch(() => '')) === 'ABCPE1234F');
  await saveTypedProfile(typedRow.id, { pan: 'abcpe1234f', firstName: 'Asha', lastName: 'Rao', dob: '1992-03-04', city: 'Mysuru', pincode: '570001' });
  await prisma.user.delete({ where: { id: tu.id } });
  const tu2 = await signIn(P.typed);
  check('a changed profile is used from the next sign-in of a fresh account', tu2.city === 'Mysuru');

  // ── 6. a real (not sandbox) test number, a switched-off one, one with no profile
  const realRow = await row(P.real, { sandbox: false });
  await saveProfileFromCustomer(realRow.id, P.owner);
  check('a profile number with "sample data only" off is NOT sandboxed', !isReviewPhone(P.real) && hasReviewProfilePhone(P.real));
  const ru = await signIn(P.real);
  check('…but still gets its profile and no lookup', ru.firstName === 'Veera' && !lookups.includes(P.real));

  const offRow = await row(P.off, { sandbox: true, active: false });
  await saveProfileFromCustomer(offRow.id, P.owner);
  check('a switched-off number is neither sandboxed nor a profile number', !isReviewPhone(P.off) && !hasReviewProfilePhone(P.off));
  let refused = false;
  try { await signIn(P.off); } catch { refused = true; }
  check('a switched-off number cannot sign in with the test code', refused);

  await row(P.bare);
  const bu = await signIn(P.bare);
  check('a test number with no profile is untouched (lookup made as before, nothing filled)', lookups.includes(P.bare) && bu.firstName === null && bu.panEnc == null);

  // ── 7. clearing
  await clearProfile(review.id);
  const cleared: any = await prisma.testLoginNumber.findUnique({ where: { id: review.id }, omit: { profileEnc: false } });
  check('clearing removes the profile', cleared.profileEnc === null && cleared.profileMaskedPan === null && cleared.profileAt === null && !hasReviewProfilePhone(P.review) && isReviewPhone(P.review));
  await prisma.testLoginNumber.update({ where: { id: review.id }, data: { sandbox: false } });
  await refreshReviewNumbers();
  check('switching "sample data only" off ends the sandbox', !isReviewPhone(P.review));

  server.close();
  await prisma.$disconnect();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
