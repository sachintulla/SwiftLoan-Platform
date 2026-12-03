// Optional email verification and the emails our team writes in the admin dashboard, end to end: the REAL routes over
// HTTP, a THROWAWAY database and a FAKE mail server on localhost that keeps every mail it is handed. Nothing real is sent.
// Run with: cd server && bash scripts/journey/run-email-verify.sh
import net from 'node:net';
import http from 'node:http';

(async () => {
  const SRC = new URL('../../src', import.meta.url).pathname;

  let fails = 0;
  const check = (name: string, ok: boolean, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`); };

  // ── a fake mail server: speaks just enough SMTP for one mail per connection, keeps the raw text
  interface Mail { from: string; to: string[]; raw: string }
  const mails: Mail[] = [];
  let smtpDown = false;
  const smtp = net.createServer((sock) => {
    let buf = '';
    let inData = false;
    let cur: Mail = { from: '', to: [], raw: '' };
    const say = (s: string) => sock.write(s + '\r\n');
    say(smtpDown ? '421 down for the test' : '220 fake.local ESMTP');
    if (smtpDown) return sock.end();
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.raw = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          mails.push(cur);
          cur = { from: '', to: [], raw: '' };
          say('250 queued');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const up = line.toUpperCase();
        if (up.startsWith('EHLO') || up.startsWith('HELO')) say('250 fake.local');
        else if (up.startsWith('MAIL FROM:')) { cur.from = line.slice(10).replace(/[<>]/g, '').split(' ')[0].trim(); say('250 ok'); }
        else if (up.startsWith('RCPT TO:')) { cur.to.push(line.slice(8).replace(/[<>]/g, '').trim()); say('250 ok'); }
        else if (up === 'DATA') { inData = true; say('354 go on'); }
        else if (up === 'QUIT') { say('221 bye'); sock.end(); }
        else say('250 ok');
      }
    });
    sock.on('error', () => undefined);
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', () => r()));
  const smtpPort = (smtp.address() as net.AddressInfo).port;

  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtpPort);
  process.env.MAIL_FROM = 'SwiftLoan Support <support@swiftloan.ai>';
  process.env.SUPPORT_NOTIFY_TO = 'desk@swiftloan.ai';
  process.env.ADMIN_DASHBOARD_URL = 'https://admin.example.test';

  const { prisma } = await import(`${SRC}/lib/prisma.js`);
  const { createApp } = await import(`${SRC}/app.js`);
  const { signAccess } = await import(`${SRC}/lib/jwt.js`);
  const { signAdminAccess } = await import(`${SRC}/lib/adminJwt.js`);
  const { refreshTimings } = await import(`${SRC}/lib/timingsStore.js`);
  await refreshTimings();

  const api = http.createServer(createApp());
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}`;

  // ── people
  const asha = await prisma.user.create({ data: { phone: '9000000071', firstName: 'ASHA', fullName: 'ASHA RAO' } });
  const ravi = await prisma.user.create({ data: { phone: '9000000072', fullName: 'Ravi Kumar', email: 'Ravi@Account.example' } });
  const meena = await prisma.user.create({ data: { phone: '9000000073', fullName: 'Meena', email: 'meena@example.com' } });
  const ashaC = await prisma.customer.create({ data: { phone: asha.phone, userId: asha.id } });
  const raviC = await prisma.customer.create({ data: { phone: ravi.phone, name: 'Ravi K' } });
  const strangerC = await prisma.customer.create({ data: { phone: '9000000079', name: 'No Account' } });
  const admin = await prisma.adminUser.create({ data: { email: 'agent@swiftloan.ai', passwordHash: 'x', name: 'Priya Agent', role: 'admin' } });
  const analyst = await prisma.adminUser.create({ data: { email: 'viewer@swiftloan.ai', passwordHash: 'x', name: 'Viewer', role: 'analyst' } });

  const userTok = (u: { id: string; phone: string }) => signAccess({ sub: u.id, phone: u.phone });
  const adminTok = signAdminAccess({ sub: admin.id, email: admin.email, role: 'admin' });
  const analystTok = signAdminAccess({ sub: analyst.id, email: analyst.email, role: 'analyst' });

  const call = async (method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json: json as any };
  };

  /** Wait until the fake mail server holds `n` mails (mail after a ticket is sent in the background). */
  const mailCount = async (n: number, ms = 4000) => {
    const until = Date.now() + ms;
    while (mails.length < n && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    return mails.length;
  };
  const header = (m: Mail, name: string) => {
    const head = m.raw.split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ');
    const line = head.split('\r\n').find((l) => l.toLowerCase().startsWith(name.toLowerCase() + ':'));
    return line ? line.slice(name.length + 1).trim() : null;
  };
  /** The readable text of a mail (quoted-printable / base64 parts undone well enough to search). */
  const textOf = (m: Mail) => {
    const qp = m.raw.replace(/=\r\n/g, '').replace(/((?:=[0-9A-F]{2})+)/g, (run) => Buffer.from(run.replace(/=/g, ''), 'hex').toString('utf8'));
    const b64 = [...m.raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g)]
      .map((x) => Buffer.from(x[1].replace(/\r\n/g, ''), 'base64').toString('utf8')).join('\n');
    return qp + '\n' + b64;
  };
  const to = (addr: string) => mails.filter((m) => m.to.includes(addr));


  const REQ = '/api/users/me/email/verify/request';
  const CONFIRM = '/api/users/me/email/verify/confirm';
  const codeIn = (m: Mail) => /Your verification code is (\d{6})\b/.exec(textOf(m))?.[1] ?? '';
  const other = (code: string) => (code === '111111' ? '222222' : '111111');
  const me = async (u: { id: string; phone: string }) => (await call('GET', '/api/users/me', userTok(u))).json?.user;
  const target = async (id: string, tok = adminTok) => (await call('GET', `/api/admin/email/customers/${id}`, tok)).json?.data;

  // ── 1. asking for a code
  const a0 = await call('POST', REQ, userTok(asha), {});
  check('1  no email on the account and none typed is refused', a0.status === 400 && a0.json?.error === 'Add an email address first.', `${a0.status} ${a0.json?.error}`);
  const a1 = await call('POST', REQ, userTok(asha), { email: 'not-an-email' });
  check('2  a wrong address is refused', a1.status === 400 && a1.json?.error === 'Please enter a valid email address.', `${a1.status} ${a1.json?.error}`);
  const a2 = await call('POST', REQ, userTok(asha), { email: 'ravi@account.example' });
  check('3  an address on another account is refused (capitals do not matter)', a2.status === 409 && a2.json?.error === 'This email is already used on another account.' && (await me(asha)).email === null, `${a2.status} ${a2.json?.error}`);
  check('4  nothing was mailed so far', mails.length === 0, `${mails.length}`);

  const a3 = await call('POST', REQ, userTok(asha), { email: ' Asha@Example.com ' });
  check('5  a good address is saved and a code is sent', a3.status === 200 && a3.json?.email === 'asha@example.com' && a3.json?.expiresInSeconds === 600, `${a3.status} ${JSON.stringify(a3.json)}`);
  await mailCount(1);
  const m1 = to('asha@example.com')[0];
  const code1 = m1 ? codeIn(m1) : '';
  check('6  exactly one mail goes to that address, with a 6-digit code', mails.length === 1 && /^\d{6}$/.test(code1), `${mails.length} mails, code "${code1}"`);
  check('7  the answer never carries the code', !JSON.stringify(a3.json).includes(code1) && Object.keys(a3.json).sort().join(',') === 'email,expiresInSeconds', JSON.stringify(a3.json));
  check('8  the mail has the subject, the greeting and is marked automatic', header(m1, 'Subject') === 'Your SwiftLoan email verification code' && textOf(m1).includes('Hi Asha,') && textOf(m1).includes('It is valid for 10 minutes.') && header(m1, 'Auto-Submitted') === 'auto-generated', `${header(m1, 'Subject')} / ${header(m1, 'Auto-Submitted')}`);
  const stored1 = await prisma.emailVerification.findFirstOrThrow({ where: { userId: asha.id } });
  check('9  only a hash of the code is stored', stored1.codeHash !== code1 && !stored1.codeHash.includes(code1) && stored1.codeHash.length === 64 && stored1.email === 'asha@example.com');
  const u1 = await me(asha);
  check('10 the profile shows the address as not verified yet', u1.email === 'asha@example.com' && u1.emailVerified === false, `${u1.email} ${u1.emailVerified}`);

  // ── 2. the admin cannot write before the address is verified
  const t0 = await target(ashaC.id);
  check('11 admin: cannot send before verification, and says why', t0?.canSend === false && t0?.verified === false && t0?.email === 'asha@example.com' && t0?.userId === asha.id && t0?.phone === asha.phone && t0?.name === 'ASHA RAO' && t0?.reason === 'The customer has not verified this email address.', JSON.stringify(t0));
  const s0 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: 'Hello there', body: 'Hi' });
  check('12 admin: a send to an unverified address is refused with the same reason', s0.status === 400 && s0.json?.message === 'The customer has not verified this email address.' && mails.length === 1, `${s0.status} ${s0.json?.message}`);

  // ── 3. entering the code
  const c0 = await call('POST', CONFIRM, userTok(asha), { code: 'abc' });
  const c1 = await call('POST', CONFIRM, userTok(asha), { code: other(code1) });
  const tries1 = (await prisma.emailVerification.findUniqueOrThrow({ where: { id: stored1.id } })).attempts;
  check('13 a wrong code is refused and counted', c0.status === 400 && c1.status === 400 && c1.json?.error === 'That code is not right. Please check and try again.' && tries1 === 1, `${c1.status} ${c1.json?.error} tries ${tries1}`);
  const c2 = await call('POST', CONFIRM, userTok(ravi), { code: code1 });
  check('14 the code does not work on another account', c2.status === 400 && (await me(ravi)).emailVerified === false, `${c2.status} ${c2.json?.error}`);
  const c3 = await call('POST', CONFIRM, userTok(asha), { code: code1 });
  check('15 the right code verifies the address', c3.status === 200 && c3.json?.email === 'asha@example.com' && c3.json?.verified === true && (await me(asha)).emailVerified === true, `${c3.status} ${JSON.stringify(c3.json)}`);
  const c4 = await call('POST', CONFIRM, userTok(asha), { code: code1 });
  check('16 a code works once', c4.status === 400 && c4.json?.error === 'This code has expired. Please ask for a new one.', `${c4.status} ${c4.json?.error}`);
  const a4 = await call('POST', REQ, userTok(asha), {});
  const a5 = await call('POST', REQ, userTok(asha), { email: 'ASHA@example.com' });
  check('17 asking again for a verified address sends nothing', a4.status === 200 && a4.json?.alreadyVerified === true && a5.json?.alreadyVerified === true && a4.json?.email === 'asha@example.com' && mails.length === 1, `${JSON.stringify(a4.json)} ${mails.length} mails`);

  // ── 4. the admin writes
  const t1 = await target(ashaC.id);
  check('18 admin: can send once the address is verified', t1?.canSend === true && t1?.verified === true && t1?.reason === null, JSON.stringify(t1));
  const v0 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, analystTok, { subject: 'Hello there', body: 'Hi' });
  check('19 a view-only admin can look but not send', v0.status === 403 && (await target(ashaC.id, analystTok))?.canSend === true && mails.length === 1, `${v0.status}`);
  const b0 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: 'Hi', body: 'Hello' });
  const b1 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: 'A good subject', body: '   ' });
  const b2 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: 'x'.repeat(151), body: 'Hello' });
  check('20 a too-short or too-long subject and an empty message are refused', b0.status === 400 && b1.status === 400 && b2.status === 400 && mails.length === 1, `${b0.status} ${b1.status} ${b2.status}`);
  const SUBJECT = 'About your <loan> application';
  const BODY = 'Hello <b>Asha</b> & team,\nYour documents are "fine".';
  const s1 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: SUBJECT, body: BODY });
  await mailCount(2);
  const m2 = mails[1];
  check('21 admin send: one mail, to the verified address only', s1.status === 200 && s1.json?.data?.sent === true && s1.json?.data?.to === 'asha@example.com' && mails.length === 2 && m2.to.join() === 'asha@example.com', `${s1.status} ${JSON.stringify(s1.json?.data)} ${mails.length} mails`);
  check('22 the subject is the one typed', header(m2, 'Subject') === SUBJECT, header(m2, 'Subject') ?? '');
  const txt2 = textOf(m2);
  check('23 the message is there with its line breaks, and what was typed is escaped in the designed copy', txt2.includes('Hi Asha,') && txt2.includes('Hello &lt;b&gt;Asha&lt;/b&gt; &amp; team,<br>Your documents are &quot;fine&quot;.') && !/<b>Asha<\/b> & team,<br>/.test(txt2) && txt2.includes('Regards,') && txt2.includes('You are getting this email because you verified this address on SwiftLoan.'));
  check('24 it is a mail a person wrote (not marked automatic) and answers go to support', header(m2, 'Auto-Submitted') === null && (header(m2, 'Reply-To') ?? '').includes('support@swiftloan.ai'), `${header(m2, 'Auto-Submitted')} / ${header(m2, 'Reply-To')}`);

  // ── 5. it shows in Alerts as an Email
  const l1 = await call('GET', '/api/admin/alerts?type=email', adminTok);
  const row = l1.json?.data?.[0];
  check('25 Alerts lists it as type Email, named by its subject, as Sent', l1.json?.data?.length === 1 && row?.type === 'email' && row?.typeLabel === 'Email' && row?.name === SUBJECT && row?.outcome === 'sent' && row?.status === 'Sent' && row?.customerId === ashaC.id && row?.phone === asha.phone, JSON.stringify(row));
  const l2 = await call('GET', `/api/admin/alerts?customerId=${ashaC.id}`, adminTok);
  const l3 = await call('GET', `/api/admin/alerts?customerId=${raviC.id}`, adminTok);
  check("26 it is on that customer's alerts, and nobody else's", l2.json?.data?.length === 1 && l2.json.data[0].id === row?.id && l3.json?.data?.length === 0, `${l2.json?.data?.length} / ${l3.json?.data?.length}`);
  const sum = await call('GET', '/api/admin/alerts/summary', adminTok);
  check('27 the summary counts it and offers the Email type', sum.json?.data?.counts?.email?.total === 1 && sum.json?.data?.counts?.email?.sent === 1 && sum.json?.data?.types?.some((x: any) => x.key === 'email' && x.label === 'Email') && sum.json?.data?.counts?.whatsapp?.total === 0, JSON.stringify(sum.json?.data?.counts?.email));
  const d1 = await call('GET', `/api/admin/alerts/email/${row?.id}`, adminTok);
  check('28 the alert opens with the message text, the address and who sent it', d1.status === 200 && d1.json?.data?.text === BODY && d1.json?.data?.name === SUBJECT && d1.json?.data?.email?.to === 'asha@example.com' && d1.json?.data?.email?.sentBy === 'agent@swiftloan.ai' && d1.json?.data?.customer?.id === ashaC.id, JSON.stringify(d1.json?.data?.email));
  const d2 = await call('GET', `/api/admin/alerts/sms/${row?.id}`, adminTok);
  const msgs = await call('GET', '/api/admin/messages', adminTok);
  check('29 it is not mistaken for an SMS, and the WhatsApp/SMS message list leaves it out', d2.status === 404 && msgs.status === 200 && msgs.json?.data?.length === 0, `${d2.status} / ${msgs.json?.data?.length}`);

  // ── 6. who cannot be written to
  await prisma.customer.update({ where: { id: ashaC.id }, data: { currentStage: 'lost' } });
  const t2 = await target(ashaC.id);
  const s2 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: SUBJECT, body: BODY });
  check('30 a customer who asked not to be contacted is not emailed', t2?.canSend === false && t2?.reason === 'This customer asked not to be contacted.' && s2.status === 400 && s2.json?.message === t2?.reason && mails.length === 2, `${s2.status} ${t2?.reason}`);
  await prisma.customer.update({ where: { id: ashaC.id }, data: { currentStage: 'registered' } });
  const t3 = await target(strangerC.id);
  const t4 = await target(raviC.id);
  const t5 = await call('GET', '/api/admin/email/customers/00000000-0000-0000-0000-000000000000', adminTok);
  check('31 no account / unverified address / unknown customer', t3?.canSend === false && t3?.userId === null && t3?.reason === 'This customer has no account yet.' && t4?.userId === ravi.id && t4?.reason === 'The customer has not verified this email address.' && t5.status === 404, `${t3?.reason} | ${t4?.reason} | ${t5.status}`);
  await prisma.user.update({ where: { id: meena.id }, data: { email: null } });
  const meenaC = await prisma.customer.create({ data: { phone: meena.phone } });
  check('32 an account with no address', (await target(meenaC.id))?.reason === 'No email address on this account.');
  await prisma.user.update({ where: { id: meena.id }, data: { email: 'meena@example.com' } });

  // ── 7. the mail server is down
  smtpDown = true;
  const s3 = await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: 'While the server is down', body: 'x' });
  const failedRow = (await call('GET', '/api/admin/alerts?type=email&status=failed', adminTok)).json?.data?.[0];
  check('33 admin send: a failure is said plainly (502) and recorded as a failed alert with the reason', s3.status === 502 && s3.json?.data?.sent === false && !!s3.json?.data?.reason && failedRow?.name === 'While the server is down' && failedRow?.outcome === 'failed' && !!failedRow?.error, `${s3.status} ${JSON.stringify(s3.json?.data)} ${failedRow?.error}`);
  const r0 = await call('POST', REQ, userTok(ravi), {});
  const dead = await prisma.emailVerification.findFirst({ where: { userId: ravi.id }, orderBy: { createdAt: 'desc' } });
  check('34 a code that could not be mailed is refused (502) and cannot be used', r0.status === 502 && r0.json?.error === 'We could not send the email right now. Please try again later.' && !!dead?.usedAt, `${r0.status} ${r0.json?.error} usedAt ${dead?.usedAt}`);
  smtpDown = false;

  // ── 8. five wrong tries kill a code; a new code replaces the old one
  const before8 = mails.length;
  const r1 = await call('POST', REQ, userTok(ravi), {});
  await mailCount(before8 + 1);
  const raviMails = () => mails.filter((m) => m.to.some((x) => x.toLowerCase() === 'ravi@account.example'));
  const codeR1 = codeIn(raviMails()[0]);
  check('35 the account\'s own address is used when none is typed', r1.status === 200 && r1.json?.email === 'Ravi@Account.example' && /^\d{6}$/.test(codeR1), `${r1.status} ${JSON.stringify(r1.json)}`);
  const wrongs: string[] = [];
  for (let i = 0; i < 5; i++) wrongs.push((await call('POST', CONFIRM, userTok(ravi), { code: other(codeR1) })).json?.error);
  const afterDead = await call('POST', CONFIRM, userTok(ravi), { code: codeR1 });
  check('36 four wrong tries are "not right", the fifth kills the code, and then even the right code is refused',
    wrongs.slice(0, 4).every((w) => w === 'That code is not right. Please check and try again.') && wrongs[4] === 'Too many wrong tries. Please ask for a new code.' && afterDead.status === 400 && afterDead.json?.error === 'Too many wrong tries. Please ask for a new code.' && (await me(ravi)).emailVerified === false, wrongs.join(' | '));
  const r2 = await call('POST', REQ, userTok(ravi), {});
  await mailCount(before8 + 2);
  const codeR2 = codeIn(raviMails()[1]);
  const r3 = await call('POST', REQ, userTok(ravi), {});
  check('37 at most 3 codes in 10 minutes (the one that could not be mailed counts)', r2.status === 200 && r3.status === 429 && r3.json?.error === 'You have asked for several codes. Please wait a little and try again.' && raviMails().length === 2, `${r2.status} ${r3.status} ${raviMails().length} mails`);
  const okR = await call('POST', CONFIRM, userTok(ravi), { code: codeR2 });
  check('38 the new code works', okR.status === 200 && okR.json?.verified === true && (await me(ravi)).emailVerified === true, `${okR.status} ${JSON.stringify(okR.json)}`);

  // ── 9. an old code, and the daily limit
  await call('POST', REQ, userTok(meena), {});
  await mailCount(before8 + 3);
  const codeM = codeIn(to('meena@example.com')[0]);
  await prisma.emailVerification.updateMany({ where: { userId: meena.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const late = await call('POST', CONFIRM, userTok(meena), { code: codeM });
  check('39 a code past its 10 minutes is refused', late.status === 400 && late.json?.error === 'This code has expired. Please ask for a new one.' && (await me(meena)).emailVerified === false, `${late.status} ${late.json?.error}`);
  await prisma.emailVerification.deleteMany({ where: { userId: meena.id } });
  await prisma.emailVerification.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ userId: meena.id, email: 'meena@example.com', codeHash: 'x', expiresAt: new Date(Date.now() - 3_600_000), createdAt: new Date(Date.now() - (i + 1) * 3_600_000) })) });
  const day = await call('POST', REQ, userTok(meena), {});
  check('40 at most 10 codes in 24 hours', day.status === 429, `${day.status}`);

  // ── 10. changing the address un-verifies it
  const p0 = await call('PATCH', '/api/users/me', userTok(ravi), { email: 'RAVI@account.example' });
  check('41 saving the same address again (capitals only) keeps it verified', p0.status === 200 && p0.json?.user?.emailVerified === true, `${p0.status} ${p0.json?.user?.emailVerified}`);
  const p1 = await call('PATCH', '/api/users/me', userTok(ravi), { fullName: 'Ravi Kumar' });
  check('42 saving other profile fields keeps it verified', p1.status === 200 && p1.json?.user?.emailVerified === true);
  const p2 = await call('PATCH', '/api/users/me', userTok(ravi), { email: 'ravi.new@example.com' });
  const t6 = await target(raviC.id);
  check('43 a different address is no longer verified, and the admin can no longer write to it', p2.status === 200 && p2.json?.user?.email === 'ravi.new@example.com' && p2.json?.user?.emailVerified === false && t6?.canSend === false && t6?.reason === 'The customer has not verified this email address.', `${p2.json?.user?.emailVerified} ${t6?.reason}`);
  const p3 = await call('POST', REQ, userTok(asha), { email: 'asha.two@example.com' });
  check('44 typing a new address when asking for a code also un-verifies', p3.status === 200 && p3.json?.email === 'asha.two@example.com' && (await me(asha)).emailVerified === false && (await target(ashaC.id))?.canSend === false, `${p3.status} ${JSON.stringify(p3.json)}`);
  await mailCount(before8 + 4);
  const stale = await call('POST', CONFIRM, userTok(asha), { code: code1 });
  check('45 the code of the old address does not verify the new one', stale.status === 400 && (await me(asha)).emailVerified === false, `${stale.status} ${stale.json?.error}`);
  const codeA2 = codeIn(to('asha.two@example.com')[0]);
  const okA2 = await call('POST', CONFIRM, userTok(asha), { code: codeA2 });
  check('46 the new address is verified with its own code', okA2.status === 200 && okA2.json?.email === 'asha.two@example.com' && (await target(ashaC.id))?.canSend === true, `${okA2.status}`);

  // ── 11. limits on the team's emails
  const before11 = mails.length;
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await call('POST', `/api/admin/email/customers/${ashaC.id}/send`, adminTok, { subject: `Follow-up ${i}`, body: 'x' })).status);
  check('47 at most 5 emails to one customer in 24 hours (failed ones are not counted)', codes.join() === '200,200,200,200,429' && mails.length === before11 + 4 && to('asha.two@example.com').length === 5, `${codes.join()} ${mails.length - before11} mails`);
  await prisma.messageDelivery.createMany({ data: Array.from({ length: 20 }, () => ({ channel: 'email', kind: 'admin_email', status: 'sent', meta: { adminId: admin.id } })) });
  await prisma.user.update({ where: { id: meena.id }, data: { emailVerified: true } });
  const flood = await call('POST', `/api/admin/email/customers/${meenaC.id}/send`, adminTok, { subject: 'One more', body: 'x' });
  check('48 at most 20 emails by one admin in 10 minutes', flood.status === 429 && mails.length === before11 + 4, `${flood.status} ${flood.json?.message}`);

  // ── 12. the other alert types are untouched, and deleting the account removes the codes
  await prisma.messageDelivery.create({ data: { channel: 'sms', kind: 'welcome_sms', status: 'sent', phone: asha.phone, customerId: ashaC.id, template: '1277179300146510723' } });
  const mix = await call('GET', `/api/admin/alerts?customerId=${ashaC.id}`, adminTok);
  const onlySms = await call('GET', `/api/admin/alerts?customerId=${ashaC.id}&type=sms`, adminTok);
  check('49 SMS alerts still list beside the emails', mix.json?.data?.length === 7 && onlySms.json?.data?.length === 1 && onlySms.json.data[0].name === 'Continue application', `${mix.json?.data?.length} / ${onlySms.json?.data?.length}`);
  await prisma.user.delete({ where: { id: ravi.id } });
  check('50 deleting the account removes its codes', (await prisma.emailVerification.count({ where: { userId: ravi.id } })) === 0);

  // ── an address the admin TYPES (no customer, no verification needed)
  {
    // a fresh admin: the one above has used up its 20 emails in 10 minutes by now
    const admin2 = await prisma.adminUser.create({ data: { email: 'second@swiftloan.ai', passwordHash: 'x', name: 'Second Agent', role: 'admin' } });
    const adminTok = signAdminAccess({ sub: admin2.id, email: admin2.email, role: 'admin' });
    const before = mails.length;
    const bad = await call('POST', '/api/admin/email/direct/send', adminTok, { email: 'not-an-email', subject: 'Hello there', body: 'x' });
    check('T1 a typed address must be a real one', bad.status === 400 && mails.length === before, `${bad.status}`);
    const noRole = await call('POST', '/api/admin/email/direct/send', analystTok, { email: 'ravi@typed.example', subject: 'Hello there', body: 'x' });
    check('T2 a view-only admin cannot send to a typed address', noRole.status === 403 && mails.length === before, `${noRole.status}`);
    const sent = await call('POST', '/api/admin/email/direct/send', adminTok, { email: ' Ravi@Typed.Example ', name: 'ravi kumar', subject: 'About your enquiry', body: 'Line one.\n<b>not bold</b>' });
    const m = mails[mails.length - 1];
    check('T3 it goes to the typed address, greeted by the typed name, text escaped', sent.status === 200 && sent.json?.data?.to === 'ravi@typed.example' && mails.length === before + 1 && m.to[0] === 'ravi@typed.example' && textOf(m).includes('Hi Ravi,') && textOf(m).includes('Line one.') && textOf(m).includes('&lt;b&gt;not bold&lt;/b&gt;'), `${sent.status} ${JSON.stringify(sent.json?.data)}`);
    check('T4 it does not claim the address was verified', textOf(m).includes('If it was not meant for you') && !textOf(m).includes('you verified this address'));
    const list = await call('GET', '/api/admin/alerts?type=email', adminTok);
    check('T5 it is listed in Alerts as an Email', (list.json?.data ?? []).some((r: any) => r.name === 'About your enquiry'), `${(list.json?.data ?? []).length} rows`);
    const st = await call('GET', '/api/admin/email/status', adminTok);
    check('T6 the page can ask whether email is set up', st.status === 200 && st.json?.data?.mailConfigured === true, JSON.stringify(st.json?.data));
    let last = 0;
    for (let i = 0; i < 5; i++) last = (await call('POST', '/api/admin/email/direct/send', adminTok, { email: 'ravi@typed.example', subject: 'Again and again', body: 'x' })).status;
    check('T7 at most 5 emails a day to one typed address', last === 429, `${last}`);
  }

  console.log(`\n${fails === 0 ? 'ALL PASS' : fails + ' FAILED'}`);
  await prisma.$disconnect();
  api.close(); smtp.close();
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
