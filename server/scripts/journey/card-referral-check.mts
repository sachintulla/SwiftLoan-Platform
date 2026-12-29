// Card offer + card referral programme, end to end: the REAL routes over HTTP against a THROWAWAY database.
// Run with: cd server && bash scripts/journey/run-card-referral.sh
import net from 'node:net';
import http from 'node:http';

(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;
  let fails = 0;
  let n = 0;
  const check = (name: string, ok: boolean, detail = '') => { n++; if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  → ' + detail : ''}`); };

  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAccess } = await import(`${SRC}/lib/jwt.js`);
  const { signAdminAccess } = await import(`${SRC}/lib/adminJwt.js`);
  const { refreshTimings } = await import(`${SRC}/lib/timingsStore.js`);
  await refreshTimings();

  const api = http.createServer(createApp());
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}`;
  const call = async (method: string, path: string, token?: string | null, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, location: r.headers.get('location'), body: await r.json().catch(() => null) as any };
  };

  let phoneSeq = 9100000000;
  const person = async (fullName: string, daysOld = 0) => {
    const u = await prisma.user.create({ data: { phone: String(++phoneSeq), fullName, phoneVerified: true, createdAt: new Date(Date.now() - daysOld * 86_400_000) } as any });
    return { ...u, token: signAccess({ sub: u.id, phone: u.phone }) };
  };
  const superA = await prisma.adminUser.create({ data: { email: 'boss@swiftloan.ai', passwordHash: 'x', name: 'Boss', role: 'super_admin' } });
  const plainA = await prisma.adminUser.create({ data: { email: 'agent@swiftloan.ai', passwordHash: 'x', name: 'Agent', role: 'admin' } });
  const boss = signAdminAccess({ sub: superA.id, email: superA.email, role: 'super_admin' });
  const agent = signAdminAccess({ sub: plainA.id, email: plainA.email, role: 'admin' });
  const setting = async (changes: Record<string, unknown>, token = boss) => call('PUT', '/api/admin/timings', token, { changes });

  const asha = await person('ASHA RAO');      // the referrer
  const ravi = await person('ravi kumar');    // first friend

  // ── 1. everything is off by default
  let r = await call('GET', '/api/config/features');
  check('1 flags are off by default', r.body.data.cardOffer === false && r.body.data.cardReferral === false && r.body.data.cardPopup === false, JSON.stringify(r.body.data));
  r = await call('POST', '/api/card/click', asha.token, { placement: 'home_banner' });
  check('1 Apply is refused while the offer is off', r.status === 404);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('1 no code is given while the programme is off', r.status === 200 && r.body.data.programmeOn === false && r.body.data.code === null);
  r = await call('POST', '/api/card/referrals/code', ravi.token, { code: 'ABCDEFGH' });
  check('1 a code is refused while the programme is off', r.status === 409 && r.body.data.refusal === 'programme_off');
  r = await call('GET', '/api/card/referrals/me');
  check('1 the referral screen needs a login', r.status === 401);

  // ── 2. switches: only a super admin; referral needs the offer
  r = await setting({ 'card.referralEnabled': true }, agent);
  check('2 a plain admin cannot change a switch', r.status === 403);
  await setting({ 'card.referralEnabled': true });
  r = await call('GET', '/api/config/features');
  check('2 referral alone stays off (it needs the card offer)', r.body.data.cardReferral === false && r.body.data.cardOffer === false);
  r = await setting({ 'card.offerEnabled': true });
  check('2 a super admin switches the offer on', r.status === 200, JSON.stringify(r.body));
  r = await call('GET', '/api/config/features');
  check('2 both are on now, with the pop-up', r.body.data.cardOffer === true && r.body.data.cardReferral === true && r.body.data.cardPopup === true && r.body.data.cardPopupEveryDays === 7, JSON.stringify(r.body.data));
  r = await call('GET', '/api/card/offer');
  check('2 the public offer carries the reward numbers', r.body.data.rewardPerFriend === 100 && r.body.data.friendsPerPayout === 5 && r.body.data.payoutAmount === 500);

  // ── 3. the referrer's code and link
  r = await call('GET', '/api/card/referrals/me', asha.token);
  const code: string = r.body.data.code;
  check('3 the referrer gets a code and a link', /^[A-Z0-9]{8}$/.test(code) && r.body.data.link === `https://api.example.test/dl?ref=${code}`, JSON.stringify(r.body.data));
  check('3 nothing earned yet', r.body.data.progress.towardNext === 0 && r.body.data.progress.friendsToGo === 5 && r.body.data.canRequest === false && r.body.data.cannotReason === 'not_enough_friends');
  const again = await call('GET', '/api/card/referrals/me', asha.token);
  check('3 the code never changes', again.body.data.code === code);

  // ── 4. the link goes to the Play Store and the install hands the code to the app
  const ANDROID = { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' };
  r = await call('GET', `/dl?ref=${code}`, null, undefined, ANDROID);
  check('4 the referral link redirects to the Play Store', r.status === 302 && !!r.location?.startsWith('https://play.google.com/store/apps/details?id=ai.swiftloan.app'), `${r.status} ${r.location}`);
  const click = await prisma.appClick.findFirst({ where: { ref: code }, orderBy: { createdAt: 'desc' } });
  check('4 the Play link carries the click and the code', !!click && !!r.location?.includes(encodeURIComponent(`click_id=${click.token}`)));
  check('4 the link tap is counted for the referrer', (await prisma.cardReferralCode.findUnique({ where: { code } }))?.linkOpens === 1);
  r = await call('POST', '/api/attribution/claim', null, { platform: 'android', install_referrer: `click_id=${click!.token}&ref=${code}` });
  check('4 the install claim returns the friend\'s code', r.status === 200 && r.body.data.card_referral_code === code && r.body.data.referral === null, JSON.stringify(r.body.data));
  r = await call('POST', '/api/attribution/claim', null, { platform: 'android', install_referrer: 'utm_source=google-play&utm_medium=organic' });
  check('4 an ordinary install returns no code', r.body.data.card_referral_code === null);

  // ── 5. who may join with the code
  r = await call('POST', '/api/card/referrals/code', asha.token, { code });
  check('5 your own code is refused', r.status === 400 && r.body.data.refusal === 'own_code');
  r = await call('POST', '/api/card/referrals/code', ravi.token, { code: 'ZZZZZZZZ' });
  check('5 an unknown code is refused', r.status === 400 && r.body.data.refusal === 'invalid_code' && /not valid/.test(r.body.message));
  const old = await person('Old Timer', 60);
  r = await call('POST', '/api/card/referrals/code', old.token, { code });
  check('5 an old account cannot be referred', r.status === 400 && r.body.data.refusal === 'account_too_old');
  r = await call('GET', '/api/card/referrals/me', ravi.token);
  check('5 a new user is offered the code box', r.body.data.canEnterCode === true && r.body.data.referredBy === null);
  r = await call('POST', '/api/card/referrals/code', ravi.token, { code: ` ${code.toLowerCase()} `, via: 'link' });
  check('5 the friend joins with the code (typed in lower case)', r.status === 200 && r.body.data.referrerName === 'Asha R.', JSON.stringify(r.body));
  r = await call('POST', '/api/card/referrals/code', ravi.token, { code });
  check('5 a second code is refused', r.status === 400 && r.body.data.refusal === 'already_referred');
  r = await call('GET', '/api/card/referrals/me', ravi.token);
  const raviCode: string = r.body.data.code;
  check('5 the friend sees who referred them, and no code box', r.body.data.referredBy?.name === 'Asha R.' && r.body.data.canEnterCode === false);
  r = await call('POST', '/api/card/referrals/code', asha.token, { code: raviCode });
  check('5 two people cannot refer each other', r.status === 400 && r.body.data.refusal === 'mutual');
  r = await call('GET', '/api/card/referrals/me', asha.token);
  const f0 = r.body.data.friends[0];
  check('5 the referrer sees the friend by first name only', r.body.data.friends.length === 1 && f0.name === 'Ravi K.' && f0.status === 'joined' && f0.daysLeft === 30 && !JSON.stringify(r.body.data).includes(ravi.phone), JSON.stringify(f0));

  // ── 6. the friend taps Apply
  r = await call('POST', '/api/card/click', ravi.token, { placement: 'card_screen' });
  const lead = await prisma.cardLead.findUnique({ where: { userId: ravi.id } });
  check('6 Apply returns the partner link with our click ID', r.status === 200 && r.body.data.url === `https://partner.test/apply/?utm_org_code=TEST&sub_id=${lead?.clickId}`, JSON.stringify(r.body.data));
  r = await call('POST', '/api/card/click', null, { placement: 'web_card_page' }, { 'x-swiftloan-surface': 'website' });
  check('6 a visitor who is not signed in gets the plain link', r.status === 200 && r.body.data.url === 'https://partner.test/apply/?utm_org_code=TEST');
  await call('POST', '/api/card/click', ravi.token, { placement: 'home_banner' });
  check('6 a second tap is counted, not duplicated', (await prisma.cardLead.findUnique({ where: { userId: ravi.id } }))?.clicks === 2 && (await prisma.cardLead.count()) === 1);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('6 the friend moves to "applied", still no reward', r.body.data.friends[0].status === 'applied' && r.body.data.progress.earned === 0);

  // ── 7. only "card issued" approves
  r = await call('PATCH', `/api/admin/card/applications/${ravi.id}`, agent, { status: 'applied' });
  check('7 an admin records "applied"', r.status === 200 && r.body.data.referral === null);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('7 "applied" earns nothing', r.body.data.progress.earned === 0 && r.body.data.totals.approved === 0);
  r = await call('PATCH', `/api/admin/card/applications/${ravi.id}`, agent, { status: 'issued' });
  check('7 "card issued" approves the referral', r.status === 200 && r.body.data.referral?.status === 'approved' && /approved/.test(r.body.message), JSON.stringify(r.body));
  r = await call('PATCH', `/api/admin/card/applications/${ravi.id}`, agent, { status: 'applied' });
  check('7 a card status never goes backwards', r.status === 409);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('7 the referrer has ₹100 and 1 of 5', r.body.data.progress.earned === 100 && r.body.data.progress.towardNext === 1 && r.body.data.progress.friendsToGo === 4 && r.body.data.friends[0].status === 'approved' && r.body.data.friends[0].reward === 100);
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asha@upi' });
  check('7 no payout before 5 friends', r.status === 409 && r.body.data.refusal === 'not_enough_friends');

  // ── 8. the partner's status sheet brings four more friends
  const friends = [] as Awaited<ReturnType<typeof person>>[];
  for (const name of ['Sneha Patel', 'Arjun Mehta', 'Kiran T', 'Pooja Verma']) {
    const f = await person(name);
    await call('POST', '/api/card/referrals/code', f.token, { code });
    friends.push(f);
  }
  const sheet = ['Customer,Mobile,Status', ...friends.map((f) => `${f.fullName},+91 ${f.phone},Card Issued`), 'Nobody,9999999999,Card Issued', 'Odd,' + ravi.phone + ',banana', 'NoNumber,,Card Issued'].join('\n');
  r = await call('POST', '/api/admin/card/applications/sheet', agent, { text: sheet });
  check('8 the sheet preview changes nothing', r.status === 200 && r.body.data.applied === false && r.body.data.counts.change === 4 && r.body.data.counts.unknownPerson === 1 && r.body.data.counts.unknownStatus === 1 && r.body.data.counts.noNumber === 1 && (await prisma.cardReferral.count({ where: { status: 'approved' } })) === 1, JSON.stringify(r.body.data.counts));
  r = await call('POST', '/api/admin/card/applications/sheet', agent, { text: sheet, apply: true });
  check('8 applying the sheet approves four friends', r.status === 200 && r.body.data.counts.change === 4 && r.body.data.counts.referralsApproved === 4, JSON.stringify(r.body.data.counts));
  r = await call('POST', '/api/admin/card/applications/sheet', agent, { text: sheet, apply: true });
  check('8 the same sheet again changes nothing', r.body.data.counts.change === 0 && r.body.data.counts.noChange === 4);
  r = await call('POST', '/api/admin/card/applications/sheet', agent, { text: 'just one line' });
  check('8 an unreadable sheet is explained', r.status === 400 && /heading row/.test(r.body.error));

  // ── 9. the ₹500 payout
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('9 five friends: ₹500 is ready', r.body.data.progress.ready === true && r.body.data.progress.nextPayout === 500 && r.body.data.progress.earned === 500 && r.body.data.canRequest === true);
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'not a upi' });
  check('9 a bad UPI ID is refused', r.status === 400 && r.body.data.refusal === 'bad_upi');
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  const payoutId: string = r.body.data?.id;
  check('9 the reward is requested', r.status === 200 && r.body.data.amount === 500 && r.body.data.summary.progress.earned === 0 && r.body.data.summary.totals.inRequest === 500 && r.body.data.summary.payouts[0].status === 'requested', JSON.stringify(r.body));
  check('9 the UPI ID is masked on the customer side', r.body.data.summary.payouts[0].upi !== 'asharao@okhdfcbank' && r.body.data.summary.payouts[0].upi.endsWith('@okhdfcbank'));
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  check('9 a second request is refused while one is open', r.status === 409 && ['open_request', 'not_enough_friends'].includes(r.body.data.refusal));
  r = await call('GET', '/api/admin/card/payouts?status=waiting', agent);
  check('9 the admin sees the request with its five friends', r.body.data.length === 1 && r.body.data[0].referrals.length === 5 && r.body.data[0].upiId === 'asharao@okhdfcbank' && r.body.data[0].taxCheck === false && r.body.pagination.total === 1);
  r = await call('PATCH', `/api/admin/card/payouts/${payoutId}`, agent, { status: 'paid', reference: 'UTR1' });
  check('9 a plain admin cannot pay', r.status === 403);
  r = await call('PATCH', `/api/admin/card/payouts/${payoutId}`, boss, { status: 'paid' });
  check('9 paying needs the bank reference', r.status === 400 && /reference/.test(r.body.error));
  r = await call('PATCH', `/api/admin/card/payouts/${payoutId}`, boss, { status: 'checking' });
  check('9 a super admin starts checking', r.status === 200);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('9 the customer sees "checking"', r.body.data.payouts[0].status === 'checking' && r.body.data.cannotReason !== null);
  r = await call('PATCH', `/api/admin/card/payouts/${payoutId}`, boss, { status: 'paid', reference: 'UTR123456' });
  check('9 a super admin marks it paid', r.status === 200);
  r = await call('PATCH', `/api/admin/card/payouts/${payoutId}`, boss, { status: 'rejected', reason: 'oops' });
  check('9 a paid payout cannot be changed', r.status === 409);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('9 ₹500 paid, and the count starts again', r.body.data.totals.paid === 500 && r.body.data.payouts[0].status === 'paid' && r.body.data.progress.towardNext === 0 && r.body.data.progress.friendsToGo === 5 && r.body.data.friends.every((f: any) => f.paid === true));
  const audit = await prisma.adminAuditLog.count({ where: { adminEmail: 'boss@swiftloan.ai' } }).catch(() => -1);
  check('9 the admin actions are in the audit log', audit > 0, String(audit));

  // ── 10. it repeats: friends 6-10, a rejected request gives the friends back, a cancelled card takes a reward back
  const second = [] as Awaited<ReturnType<typeof person>>[];
  for (const name of ['Imran A', 'Deepa R', 'Meena S', 'Vikram N', 'Farah K']) {
    const f = await person(name);
    await call('POST', '/api/card/referrals/code', f.token, { code });
    await call('PATCH', `/api/admin/card/applications/${f.id}`, agent, { status: 'issued' });
    second.push(f);
  }
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'wrong@upi' });
  const p2: string = r.body.data?.id;
  check('10 the next five friends unlock another ₹500', r.status === 200 && r.body.data.amount === 500);
  r = await call('PATCH', `/api/admin/card/payouts/${p2}`, boss, { status: 'rejected' });
  check('10 rejecting needs a reason', r.status === 400);
  r = await call('PATCH', `/api/admin/card/payouts/${p2}`, boss, { status: 'rejected', reason: 'The UPI ID is not in your name.' });
  check('10 a super admin rejects with a reason', r.status === 200);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('10 the customer sees the reason and can ask again', r.body.data.payouts[0].status === 'rejected' && r.body.data.payouts[0].reason === 'The UPI ID is not in your name.' && r.body.data.canRequest === true && r.body.data.progress.earned === 500);
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  const p3: string = r.body.data?.id;
  check('10 they ask again', r.status === 200);
  r = await call('PATCH', `/api/admin/card/applications/${second[0].id}`, agent, { status: 'cancelled' });
  check('10 a friend\'s card is cancelled before the payout', r.status === 200 && r.body.data.referral?.status === 'not_approved');
  r = await call('GET', '/api/card/referrals/me', asha.token);
  const cancelled = r.body.data.friends.find((f: any) => f.name === 'Imran A.');
  check('10 that reward is taken back and the request is closed', cancelled?.status === 'not_approved' && cancelled.reason === 'card_cancelled' && r.body.data.payouts[0].id === p3 && r.body.data.payouts[0].status === 'rejected' && r.body.data.progress.earned === 400 && r.body.data.progress.towardNext === 4 && r.body.data.canRequest === false, JSON.stringify(r.body.data.progress));
  r = await call('PATCH', `/api/admin/card/applications/${ravi.id}`, agent, { status: 'cancelled' });
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('10 a reward that was already paid is never taken back', r.body.data.friends.find((f: any) => f.name === 'Ravi K.')?.status === 'approved' && r.body.data.totals.paid === 500);

  // ── 11. the deadline
  const late = await person('Late Lata');
  await call('POST', '/api/card/referrals/code', late.token, { code });
  await prisma.cardReferral.updateMany({ where: { refereeId: late.id }, data: { expiresAt: new Date(Date.now() - 86_400_000) } });
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('11 a friend past the deadline shows as expired', r.body.data.friends.find((f: any) => f.name === 'Late L.')?.status === 'expired');
  r = await call('PATCH', `/api/admin/card/applications/${late.id}`, agent, { status: 'issued' });
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('11 a card issued after the deadline earns nothing', r.body.data.friends.find((f: any) => f.name === 'Late L.')?.status === 'expired' && r.body.data.progress.earned === 400);
  const lateRef = await prisma.cardReferral.findFirst({ where: { refereeId: late.id } });
  r = await call('PATCH', `/api/admin/card/referrals/${lateRef!.id}`, agent, { status: 'approved', reason: 'Partner confirmed the date' });
  check('11 a plain admin cannot approve by hand', r.status === 403);
  r = await call('PATCH', `/api/admin/card/referrals/${lateRef!.id}`, boss, { status: 'approved', reason: 'Partner confirmed the date' });
  check('11 a super admin approves by hand, with a reason', r.status === 200);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('11 that makes five again', r.body.data.progress.earned === 500 && r.body.data.progress.ready === true);

  // ── 12. switching one person off
  r = await call('POST', '/api/admin/card/blocks', agent, { phone: asha.phone, reason: 'Looks like fake friends' });
  check('12 a plain admin cannot switch a person off', r.status === 403);
  r = await call('POST', '/api/admin/card/blocks', boss, { phone: '9999999999', reason: 'x y z' });
  check('12 an unknown number is explained', r.status === 404);
  r = await call('POST', '/api/admin/card/blocks', boss, { phone: `+91${asha.phone}`, reason: 'Looks like fake friends' });
  check('12 a super admin switches the person off', r.status === 200);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('12 that person has no code, and rewards are held', r.body.data.blocked === true && r.body.data.programmeOn === false && r.body.data.code === null && r.body.data.link === null && r.body.data.canRequest === false && r.body.data.cannotReason === 'blocked' && r.body.data.progress.earned === 500);
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  check('12 their payout request is refused', r.status === 409 && r.body.data.refusal === 'blocked');
  const newbie = await person('New Bie');
  r = await call('POST', '/api/card/referrals/code', newbie.token, { code });
  check('12 their code stops working (and does not say why)', r.status === 400 && r.body.data.refusal === 'referrer_blocked' && /not valid/.test(r.body.message));
  r = await call('GET', '/api/card/referrals/me', ravi.token);
  check('12 everyone else is unaffected', r.body.data.programmeOn === true && !!r.body.data.code);
  r = await call('GET', '/api/admin/card/blocks', agent);
  check('12 the admin list shows who is switched off', r.body.data.length === 1 && r.body.data[0].phone === asha.phone && r.body.data[0].reason === 'Looks like fake friends' && r.body.data[0].blockedBy === 'boss@swiftloan.ai');
  r = await call('DELETE', `/api/admin/card/blocks/${asha.id}`, boss);
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('12 switching back on restores the code and the held rewards', r.body.data.blocked === false && r.body.data.code === code && r.body.data.canRequest === true && r.body.data.progress.earned === 500);

  // ── 13. pausing payouts, and switching the programme off for everyone
  await setting({ 'card.payoutsPaused': true });
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  check('13 "pause payouts" refuses requests but keeps the rewards', r.status === 409 && r.body.data.refusal === 'paused' && /safe/.test(r.body.message));
  await setting({ 'card.payoutsPaused': false, 'card.referralEnabled': false });
  r = await call('GET', '/api/config/features');
  check('13 programme off: the flag is off, the card offer stays', r.body.data.cardReferral === false && r.body.data.cardOffer === true);
  const waiting = await person('Waiting Wasim');
  r = await call('POST', '/api/card/referrals/code', waiting.token, { code });
  check('13 programme off: no new friends', r.status === 409 && r.body.data.refusal === 'programme_off');
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('13 programme off: no code to share, but the rewards and friends are still shown', r.body.data.programmeOn === false && r.body.data.code === null && r.body.data.progress.earned === 500 && r.body.data.friends.length > 5 && r.body.data.canRequest === true);
  const inProgress = await prisma.cardReferral.findFirst({ where: { referrerId: ravi.id } });
  check('13 (setup) nobody was referred by the friend', inProgress === null);
  r = await call('POST', '/api/card/referrals/payouts', asha.token, { upiId: 'asharao@okhdfcbank' });
  check('13 programme off: a reward already earned is still paid', r.status === 200 && r.body.data.amount === 500);
  await setting({ 'card.referralEnabled': true });
  const mid = await person('Mid Way');
  await call('POST', '/api/card/referrals/code', mid.token, { code });
  await setting({ 'card.referralEnabled': false });
  r = await call('PATCH', `/api/admin/card/applications/${mid.id}`, agent, { status: 'issued' });
  check('13 programme off: a friend already in progress still counts', r.body.data.referral?.status === 'approved');
  await setting({ 'card.offerEnabled': false });
  r = await call('POST', '/api/card/click', ravi.token, {});
  check('13 offer off: Apply is refused again', r.status === 404);
  await setting({ 'card.offerEnabled': true, 'card.referralEnabled': true });

  // ── 14. rules can be changed without a deploy
  r = await setting({ 'card.rewardPerFriend': 0 });
  check('14 a bad value is refused', r.status === 400);
  await setting({ 'card.rewardPerFriend': 150, 'card.friendsPerPayout': 2 });
  const [g1, g2] = [await person('Gita One'), await person('Gita Two')];
  for (const g of [g1, g2]) { await call('POST', '/api/card/referrals/code', g.token, { code: raviCode }); await call('PATCH', `/api/admin/card/applications/${g.id}`, agent, { status: 'issued' }); }
  r = await call('GET', '/api/card/referrals/me', ravi.token);
  check('14 new numbers apply to new approvals', r.body.data.rules.rewardPerFriend === 150 && r.body.data.rules.payoutAmount === 300 && r.body.data.progress.ready === true && r.body.data.progress.nextPayout === 300, JSON.stringify(r.body.data.progress));
  await setting({ 'card.rewardPerFriend': 100, 'card.friendsPerPayout': 5 });
  r = await call('GET', '/api/card/referrals/me', ravi.token);
  check('14 earned rewards keep the amount they were approved at', r.body.data.progress.earned === 300 && r.body.data.progress.ready === false);

  // ── 15. admin lists and one person's view
  r = await call('GET', '/api/admin/card/summary', agent);
  const s = r.body.data;
  check('15 the summary adds up', r.status === 200 && s.switches.live.cardReferral === true && s.switches.linkConfigured === true && s.referrals.total === (await prisma.cardReferral.count()) && s.referrals.total === s.referrals.joined + s.referrals.applied + s.referrals.approved + s.referrals.expired + s.referrals.notApproved && s.payouts.paidAmount === 500 && s.payouts.paidCount === 1 && s.payouts.waiting === 1 && s.referrals.linkOpens === 1, JSON.stringify({ ...s, labels: undefined }));
  r = await call('GET', '/api/admin/card/referrals?status=not_approved', agent);
  check('15 referrals filter by status', r.body.data.length === 1 && r.body.data[0].friend.name === 'Imran A' && r.body.data[0].reason === 'card_cancelled' && r.body.data[0].friend.cardStatus === 'cancelled');
  r = await call('GET', `/api/admin/card/referrals?search=${ravi.phone}`, agent);
  check('15 referrals search by the friend\'s or referrer\'s mobile', r.body.data.some((x: any) => x.friend.phone === ravi.phone) && r.body.data.some((x: any) => x.referrer.phone === ravi.phone));
  r = await call('GET', '/api/admin/card/referrals?pageSize=3&page=2', agent);
  check('15 lists are paged', r.body.data.length === 3 && r.body.pagination.page === 2 && r.body.pagination.total > 6);
  r = await call('GET', '/api/admin/card/applications?status=issued', agent);
  check('15 card applications list', r.body.data.length > 5 && r.body.data.every((x: any) => x.status === 'issued') && !!r.body.data[0].referral?.code);
  r = await call('GET', `/api/admin/card/people/${asha.id}`, agent);
  check('15 one person\'s card and referrals', r.status === 200 && r.body.data.code === code && r.body.data.friends.length > 5 && r.body.data.payouts.length === 4 && r.body.data.block === null && r.body.data.card === null);
  r = await call('GET', '/api/admin/card/summary');
  check('15 the admin API needs an admin', r.status === 401);
  r = await call('GET', '/api/admin/card/summary', asha.token);
  check('15 a customer token is not an admin token', r.status === 401 || r.status === 403);

  // ── 16. deleting accounts
  await prisma.user.delete({ where: { id: second[1].id } });
  r = await call('GET', '/api/card/referrals/me', asha.token);
  check('16 a friend who deletes their account still counts for the referrer', r.body.data.friends.some((f: any) => f.name === 'Deepa R.' && f.status === 'approved'));
  r = await call('GET', '/api/admin/card/referrals?status=approved&pageSize=50', agent);
  check('16 the admin sees that friend as deleted', r.body.data.some((x: any) => x.friend.id === null && /account deleted/.test(x.friend.name)));
  await prisma.user.delete({ where: { id: asha.id } });
  check('16 deleting the referrer removes their code, referrals and payouts', (await prisma.cardReferralCode.count({ where: { userId: asha.id } })) === 0 && (await prisma.cardReferral.count({ where: { referrerId: asha.id } })) === 0 && (await prisma.cardReferralPayout.count({ where: { userId: asha.id } })) === 0);

  // ── 17. two requests at the same moment
  const racer = await person('Race Car');
  const rc = (await call('GET', '/api/card/referrals/me', racer.token)).body.data.code;
  for (let i = 0; i < 5; i++) { const f = await person(`Racer Friend${i}`); await call('POST', '/api/card/referrals/code', f.token, { code: rc }); await call('PATCH', `/api/admin/card/applications/${f.id}`, agent, { status: 'issued' }); }
  const both = await Promise.all([call('POST', '/api/card/referrals/payouts', racer.token, { upiId: 'race@upi' }), call('POST', '/api/card/referrals/payouts', racer.token, { upiId: 'race@upi' })]);
  check('17 two taps at once make ONE payout', both.filter((b) => b.status === 200).length === 1 && (await prisma.cardReferralPayout.count({ where: { userId: racer.id } })) === 1, both.map((b) => b.status).join(','));

  console.log(`\n${n - fails} of ${n} checks passed`);
  await new Promise<void>((res) => api.close(() => res()));
  await prisma.$disconnect();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
