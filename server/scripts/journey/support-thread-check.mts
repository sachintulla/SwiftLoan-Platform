// Support tickets as a conversation, end to end: the REAL routes over HTTP, a THROWAWAY database and a FAKE mail server on
// localhost that keeps every mail it is handed. Proves who is emailed when (the customer: "we got it", our reply, "resolved";
// our team: new ticket, the customer writing again), what those mails carry, what the customer can and cannot see, and that
// a mail failure never loses a message. Nothing real is sent.
// Run with: cd server && bash scripts/journey/run-support-thread.sh
import net from 'node:net';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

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
  process.env.SUPPORT_NOTIFY_CC = 'lead@swiftloan.ai';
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
  const asha = await prisma.user.create({ data: { phone: '9000000061', firstName: 'ASHA', fullName: 'ASHA RAO' } });
  const ravi = await prisma.user.create({ data: { phone: '9000000062', fullName: 'Ravi Kumar', email: 'ravi@account.example' } });
  const noMail = await prisma.user.create({ data: { phone: '9000000063', fullName: 'Meena' } });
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
  const WEB = { 'x-swiftloan-surface': 'website' };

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

  // ── 1. raise a ticket on the website with an email typed on the form
  const r1 = await call('POST', '/api/support/tickets', userTok(asha), { category: 'repayments', subject: 'EMI debited twice', body: 'My EMI was taken two times on the 5th.', email: ' Asha@Example.com ' }, WEB);
  check('1  ticket is raised', r1.status === 201 && /^SL-T-\d{5}$/.test(r1.json?.ticket?.ref ?? ''), `${r1.status} ${r1.json?.ticket?.ref}`);
  const t1 = r1.json.ticket;
  check('2  the typed email is tidied and kept on the ticket', t1.contactEmail === 'asha@example.com', t1.contactEmail);
  check('3  the customer is not handed our mail bookkeeping', !('emailError' in t1) && !('ackEmailError' in t1) && !('emailSentAt' in t1) && !('lastMessageBy' in t1), Object.keys(t1).join(','));
  await mailCount(2);
  const ack = to('asha@example.com')[0];
  const teamNew = to('desk@swiftloan.ai')[0];
  check('4  two mails go out: one to the customer, one to our team', mails.length === 2 && !!ack && !!teamNew, `${mails.length} mails`);
  check('5  the customer mail has the reference subject', header(ack, 'Subject') === `[${t1.ref}] EMI debited twice`, header(ack, 'Subject') ?? '');
  check('6  it is the first mail of the thread and marked auto-generated', header(ack, 'Message-ID') === `<ticket.${t1.id}@swiftloan.ai>` && header(ack, 'Auto-Submitted') === 'auto-generated', `${header(ack, 'Message-ID')} / ${header(ack, 'Auto-Submitted')}`);
  check('7  it greets by first name in normal capitals and gives the reference', textOf(ack).includes('Hi Asha,') && textOf(ack).includes(t1.ref));
  check('8  it carries NO phone number or account detail (the address is not proven)', !textOf(ack).includes('9000000061') && !textOf(ack).includes(asha.id));
  check('9  the team mail has the customer, the typed email and the admin link', textOf(teamNew).includes('9000000061') && textOf(teamNew).includes('asha@example.com') && textOf(teamNew).includes(`https://admin.example.test/support?ticket=${t1.id}`));
  check('9b the team alert copies SUPPORT_NOTIFY_CC (delivered, and shown as Cc)', teamNew.to.includes('lead@swiftloan.ai') && (header(teamNew, 'Cc') ?? '').includes('lead@swiftloan.ai'), `${teamNew.to.join(',')} / Cc: ${header(teamNew, 'Cc')}`);
  check('9c the customer mail is NOT copied to our team', !ack.to.includes('lead@swiftloan.ai') && !header(ack, 'Cc'), ack.to.join(','));
  const row1 = await prisma.supportTicket.findUniqueOrThrow({ where: { id: t1.id } });
  check('10 both outcomes are recorded on the ticket, and where it was raised', !!row1.ackEmailSentAt && !!row1.emailSentAt && row1.source === 'website', `ack ${row1.ackEmailSentAt} team ${row1.emailSentAt} source ${row1.source}`);

  // ── 2. a wrong email is refused; no email typed falls back to the account's own; none at all = no customer mail
  const bad = await call('POST', '/api/support/tickets', userTok(asha), { category: 'other', subject: 'Bad address', body: 'x', email: 'not-an-email' }, WEB);
  check('11 a wrong email address is refused, nothing is saved', bad.status === 400 && (await prisma.supportTicket.count({ where: { userId: asha.id } })) === 1, `${bad.status}`);
  const before2 = mails.length;
  const r2 = await call('POST', '/api/support/tickets', userTok(ravi), { type: 'grievance', category: 'fees', subject: 'Wrong fee', body: 'I was charged a fee I did not agree to.' });
  await mailCount(before2 + 2);
  const ack2 = to('ravi@account.example')[0];
  check('12 with no email typed the account email is used; raised from the app', r2.json?.ticket?.contactEmail === 'ravi@account.example' && !!ack2 && (await prisma.supportTicket.findUniqueOrThrow({ where: { id: r2.json.ticket.id } })).source === 'app');
  check('13 a grievance is told 24 hours', !!ack2 && textOf(ack2).includes('within 24 hours') && textOf(ack2).includes('grievance'));
  const before3 = mails.length;
  const r3 = await call('POST', '/api/support/tickets', userTok(noMail), { category: 'other', subject: 'No email here', body: 'Please call me.' }, WEB);
  await mailCount(before3 + 1);
  await new Promise((r) => setTimeout(r, 200));
  check('14 a ticket with no email: only our team is mailed', mails.length === before3 + 1 && mails[mails.length - 1].to[0] === 'desk@swiftloan.ai' && r3.json?.ticket?.contactEmail === null, `${mails.length - before3} mails`);

  // ── 2b. exactly what the mobile app sends today (Profile → "Data export request"): subject, type, body, category; no email, no header
  const beforeApp = mails.length;
  const appUser = await prisma.user.create({ data: { phone: '9000000064', fullName: 'App User' } });
  const rApp = await call('POST', '/api/support/tickets', userTok(appUser), { subject: 'Data export request', type: 'query', body: 'Please send me a copy of the personal data SwiftLoan holds about me (requested from the app: Profile → Consent & Privacy).', category: 'privacy' });
  await mailCount(beforeApp + 1);
  await new Promise((r) => setTimeout(r, 200));
  const appRow = rApp.json?.ticket ? await prisma.supportTicket.findUniqueOrThrow({ where: { id: rApp.json.ticket.id } }) : null;
  check('14b the app\'s own request works: saved as from the app, our team is mailed, the customer is not', rApp.status === 201 && appRow?.source === 'app' && appRow.category === 'privacy' && mails.length === beforeApp + 1 && mails[mails.length - 1].to[0] === 'desk@swiftloan.ai' && textOf(mails[mails.length - 1]).includes('Data export request'), `${rApp.status} ${mails.length - beforeApp} mails`);
  await prisma.user.delete({ where: { id: appUser.id } });

  // ── 3. the desk sees it waiting, then replies
  const sum1 = await call('GET', '/api/admin/support/summary', adminTok);
  check('15 all three tickets are waiting for our reply', sum1.json?.data?.awaitingReply === 3, `${sum1.json?.data?.awaitingReply}`);
  const noRole = await call('POST', `/api/admin/support/${t1.id}/reply`, analystTok, { body: 'hi' });
  check('16 a view-only admin cannot reply', noRole.status === 403, `${noRole.status}`);
  const beforeReply = mails.length;
  const rep = await call('POST', `/api/admin/support/${t1.id}/reply`, adminTok, { body: 'We have refunded the second EMI.\nIt reaches you in 3 working days.' });
  check('17 the reply is saved and the email outcome comes back', rep.status === 200 && rep.json?.data?.email?.sent === true && rep.json?.data?.email?.to === 'asha@example.com' && rep.json?.data?.status === 'in_progress', JSON.stringify(rep.json?.data));
  const replyMail = mails[mails.length - 1];
  check('18 exactly one mail, to the customer, with the reply text', mails.length === beforeReply + 1 && replyMail.to[0] === 'asha@example.com' && textOf(replyMail).includes('We have refunded the second EMI.'));
  check('19 it answers the first mail (same thread) with a Re: subject', header(replyMail, 'In-Reply-To') === `<ticket.${t1.id}@swiftloan.ai>` && header(replyMail, 'References') === `<ticket.${t1.id}@swiftloan.ai>` && header(replyMail, 'Subject') === `Re: [${t1.ref}] EMI debited twice`, `${header(replyMail, 'In-Reply-To')} | ${header(replyMail, 'Subject')}`);
  check('20 a reply a person wrote is NOT marked auto-generated', header(replyMail, 'Auto-Submitted') === null);
  check('21 the mail is sent from the support address', replyMail.from === 'support@swiftloan.ai' && (header(replyMail, 'From') ?? '').includes('support@swiftloan.ai'), replyMail.from);

  // ── 4. what the customer sees
  const mine = await call('GET', `/api/support/tickets/${t1.id}`, userTok(asha));
  const seen = mine.json?.ticket;
  check('22 the customer sees the reply in the conversation, and the status', seen?.messages?.length === 1 && seen.messages[0].author === 'team' && seen.messages[0].body.startsWith('We have refunded') && seen.status === 'in_progress');
  check('23 a message shows four things only (no admin, no email state)', Object.keys(seen?.messages?.[0] ?? {}).sort().join(',') === 'author,body,createdAt,id', Object.keys(seen?.messages?.[0] ?? {}).join(','));
  check('24 older website builds still get the latest reply as adminNote', seen?.adminNote?.startsWith('We have refunded'));
  const other = await call('GET', `/api/support/tickets/${t1.id}`, userTok(ravi));
  const otherPost = await call('POST', `/api/support/tickets/${t1.id}/messages`, userTok(ravi), { body: 'let me in' });
  check('25 another customer can neither read nor write on it', other.status === 404 && otherPost.status === 404, `${other.status} ${otherPost.status}`);

  // ── 5. the customer writes back
  const beforeFollow = mails.length;
  const follow = await call('POST', `/api/support/tickets/${t1.id}/messages`, userTok(asha), { body: 'Thank you. Which account will it come to?' }, WEB);
  await mailCount(beforeFollow + 1);
  check('26 the customer message is added to the conversation', follow.status === 201 && follow.json?.ticket?.messages?.length === 2 && follow.json.ticket.messages[1].author === 'customer');
  const followMail = mails[mails.length - 1];
  check('27 our team is told, and only our team', mails.length === beforeFollow + 1 && followMail.to[0] === 'desk@swiftloan.ai' && followMail.to.includes('lead@swiftloan.ai') && (header(followMail, 'Subject') ?? '').includes(`Customer replied on ticket ${t1.ref}`) && textOf(followMail).includes('Which account will it come to?'), header(followMail, 'Subject') ?? '');
  const det = await call('GET', `/api/admin/support/${t1.id}`, adminTok);
  check('28 the desk sees the whole conversation, who answered, and that it waits for us', det.json?.data?.messages?.length === 2 && det.json.data.messages[0].adminName === 'Priya Agent' && det.json.data.messages[0].emailTo === 'asha@example.com' && !!det.json.data.messages[0].emailSentAt && det.json.data.awaitingReply === true);
  const listAwait = await call('GET', '/api/admin/support?awaiting=1', adminTok);
  check('29 the "waiting for our reply" list holds it', (listAwait.json?.data ?? []).some((r: any) => r.id === t1.id) && listAwait.json.data.every((r: any) => r.awaitingReply));
  const empty = await call('POST', `/api/support/tickets/${t1.id}/messages`, userTok(asha), { body: '   ' }, WEB);
  const tooLong = await call('POST', `/api/support/tickets/${t1.id}/messages`, userTok(asha), { body: 'x'.repeat(2001) }, WEB);
  check('30 an empty or over-long message is refused', empty.status === 400 && tooLong.status === 400, `${empty.status} ${tooLong.status}`);

  // ── 6. reply and resolve in one step: ONE mail that says both
  const beforeRes = mails.length;
  const res = await call('POST', `/api/admin/support/${t1.id}/reply`, adminTok, { body: 'To the account the EMI was taken from.', resolve: true });
  const resMail = mails[mails.length - 1];
  check('31 reply and resolve: resolved, one mail saying both', res.json?.data?.status === 'resolved' && mails.length === beforeRes + 1 && textOf(resMail).includes('To the account the EMI was taken from.') && textOf(resMail).includes('marked this ticket as resolved'));
  const afterRes = await prisma.supportTicket.findUniqueOrThrow({ where: { id: t1.id } });
  check('32 the resolved time is set', afterRes.status === 'resolved' && !!afterRes.resolvedAt);

  // ── 7. the customer writes on a resolved ticket: it opens again
  const beforeReopen = mails.length;
  const reopen = await call('POST', `/api/support/tickets/${t1.id}/messages`, userTok(asha), { body: 'It has still not arrived.' }, WEB);
  await mailCount(beforeReopen + 1);
  check('33 writing on a resolved ticket opens it again', reopen.json?.ticket?.status === 'open' && reopen.json.ticket.resolvedAt === null, `${reopen.json?.ticket?.status}`);
  check('34 our team is told it was reopened', (header(mails[mails.length - 1], 'Subject') ?? '').includes(`Customer reopened ticket ${t1.ref}`), header(mails[mails.length - 1], 'Subject') ?? '');

  // ── 8. status by hand: "resolved" mails the customer once; other changes mail nobody; none of it reaches the customer's page
  const beforeStatus = mails.length;
  const prog = await call('PATCH', `/api/admin/support/${t1.id}`, adminTok, { status: 'in_progress' });
  check('35 moving to in progress mails nobody', prog.status === 200 && mails.length === beforeStatus, `${mails.length - beforeStatus} mails`);
  const done = await call('PATCH', `/api/admin/support/${t1.id}`, adminTok, { status: 'resolved' });
  const doneMail = mails[mails.length - 1];
  check('36 marking resolved mails the customer once, auto-generated, on the thread', done.json?.data?.email?.sent === true && mails.length === beforeStatus + 1 && doneMail.to[0] === 'asha@example.com' && header(doneMail, 'Auto-Submitted') === 'auto-generated' && header(doneMail, 'In-Reply-To') === `<ticket.${t1.id}@swiftloan.ai>` && textOf(doneMail).includes('has been marked as resolved'));
  const same = await call('PATCH', `/api/admin/support/${t1.id}`, adminTok, { status: 'resolved' });
  check('37 setting the same status again does nothing', same.status === 200 && mails.length === beforeStatus + 1);
  const mine2 = await call('GET', '/api/support/tickets', userTok(asha));
  const thread2 = mine2.json?.tickets?.find((x: any) => x.id === t1.id)?.messages ?? [];
  check('38 our own status lines are not shown to the customer', thread2.length === 4 && thread2.every((m: any) => m.author === 'customer' || m.author === 'team'), `${thread2.length} messages`);
  const det2 = await call('GET', `/api/admin/support/${t1.id}`, adminTok);
  check('39 the desk does see them', det2.json?.data?.messages?.filter((m: any) => m.author === 'system').length === 2);
  const ids = mails.map((m) => header(m, 'Message-ID'));
  check('40 no two mails share a Message-ID', new Set(ids).size === ids.length, `${ids.length} mails`);

  // ── 9. a ticket with no email: the reply is saved and shown, nothing is mailed, and the desk is told
  const t3 = r3.json.ticket;
  const beforeNo = mails.length;
  const rep3 = await call('POST', `/api/admin/support/${t3.id}/reply`, adminTok, { body: 'We will call you today.' });
  check('40b no email address: reply saved, nothing mailed, desk told', rep3.json?.data?.email?.hasEmail === false && rep3.json.data.email.sent === false && mails.length === beforeNo);
  const mine3 = await call('GET', `/api/support/tickets/${t3.id}`, userTok(noMail));
  check('41 the customer still sees it on their page', mine3.json?.ticket?.messages?.[0]?.body === 'We will call you today.');
  const m3 = await prisma.ticketMessage.findFirstOrThrow({ where: { ticketId: t3.id } });
  const resendNo = await call('POST', `/api/admin/support/${t3.id}/messages/${m3.id}/resend`, adminTok);
  check('42 "send email" on it is refused with the reason', resendNo.status === 400, `${resendNo.status}`);

  // ── 10. the mail server is down: the reply is still saved and shown, the failure is recorded, "send again" works later
  smtpDown = true;
  const t2 = r2.json.ticket;
  const beforeDown = mails.length;
  const repDown = await call('POST', `/api/admin/support/${t2.id}/reply`, adminTok, { body: 'We are checking the fee.' });
  check('43 mail server down: the reply is saved, the desk is told the email failed', repDown.status === 200 && repDown.json?.data?.email?.hasEmail === true && repDown.json.data.email.sent === false && !!repDown.json.data.email.reason, JSON.stringify(repDown.json?.data?.email));
  const mDown = await prisma.ticketMessage.findUniqueOrThrow({ where: { id: repDown.json.data.messageId } });
  check('44 the failure is written on the message', !mDown.emailSentAt && !!mDown.emailError && mDown.emailTo === 'ravi@account.example', mDown.emailError ?? '');
  const mine4 = await call('GET', `/api/support/tickets/${t2.id}`, userTok(ravi));
  check('45 the customer sees the reply anyway', mine4.json?.ticket?.messages?.[0]?.body === 'We are checking the fee.');
  const ticketDown = await call('POST', '/api/support/tickets', userTok(ravi), { category: 'other', subject: 'Raised while mail is down', body: 'Still works?' });
  check('46 a ticket can still be raised while mail is down', ticketDown.status === 201);
  const resendFail = await call('POST', `/api/admin/support/${t2.id}/messages/${mDown.id}/resend`, adminTok);
  check('47 "send again" while still down says it failed', resendFail.status === 502, `${resendFail.status}`);
  await new Promise((r) => setTimeout(r, 300));
  smtpDown = false;
  const resendOk = await call('POST', `/api/admin/support/${t2.id}/messages/${mDown.id}/resend`, adminTok);
  const mUp = await prisma.ticketMessage.findUniqueOrThrow({ where: { id: mDown.id } });
  check('48 once it is back, "send again" delivers the same reply and clears the error', resendOk.status === 200 && mails.length === beforeDown + 1 && textOf(mails[mails.length - 1]).includes('We are checking the fee.') && !!mUp.emailSentAt && mUp.emailError === null, `${resendOk.status} ${mails.length - beforeDown}`);
  const firstCopyId = header(mails[mails.length - 1], 'Message-ID');
  const again = await call('POST', `/api/admin/support/${t2.id}/messages/${mDown.id}/resend`, adminTok);
  check('48b sending an already-delivered reply again gives the copy its own Message-ID', again.status === 200 && mails.length === beforeDown + 2 && header(mails[mails.length - 1], 'Message-ID') !== firstCopyId && header(mails[mails.length - 1], 'In-Reply-To') === `<ticket.${t2.id}@swiftloan.ai>`, `${header(mails[mails.length - 1], 'Message-ID')}`);
  const downRow = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticketDown.json.ticket.id } });
  check('49 the missed "we got it" mail is recorded and can be sent again', !downRow.ackEmailSentAt && !!downRow.ackEmailError, downRow.ackEmailError ?? '');
  const ackAgain = await call('POST', `/api/admin/support/${downRow.id}/resend-ack`, adminTok);
  check('50 sending it again works', ackAgain.status === 200 && !!(await prisma.supportTicket.findUniqueOrThrow({ where: { id: downRow.id } })).ackEmailSentAt, `${ackAgain.status}`);

  // ── 11. limits: a script cannot flood a conversation
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await call('POST', `/api/support/tickets/${t3.id}/messages`, userTok(noMail), { body: `message ${i}` }, WEB)).status;
  const sent = await prisma.ticketMessage.count({ where: { ticketId: t3.id, author: 'customer' } });
  check('51 at most 10 customer messages in 10 minutes', last === 429 && sent === 10, `last ${last}, saved ${sent}`);

  // ── 12. the migration's back-fill: an old ticket's single reply becomes the first message; running it twice adds nothing
  const old = await prisma.supportTicket.create({ data: { userId: noMail.id, subject: 'From before conversations', body: 'old', adminNote: 'An answer from the old days.' } });
  const sql = (process.env.MIGRATION_SQL && process.env.PSQL_URL) ? [process.env.PSQL_URL, '-q', '-v', 'ON_ERROR_STOP=1', '-f', process.env.MIGRATION_SQL] : null;
  if (!sql) check('52 back-fill', false, 'MIGRATION_SQL / PSQL_URL not given (run through run-support-thread.sh)');
  else {
    execFileSync('psql', sql, { stdio: 'pipe' });
    execFileSync('psql', sql, { stdio: 'pipe' });
    const filled = await prisma.ticketMessage.findMany({ where: { ticketId: old.id } });
    const oldRow = await prisma.supportTicket.findUniqueOrThrow({ where: { id: old.id } });
    check('52 the old reply becomes one team message (the migration is safe to run twice)', filled.length === 1 && filled[0].author === 'team' && filled[0].body === 'An answer from the old days.' && oldRow.lastMessageBy === 'team', `${filled.length} messages`);
    const others = await prisma.ticketMessage.count({ where: { ticketId: t1.id } });
    check('53 it leaves tickets that already have a conversation alone', others === 6, `${others}`);
  }

  // ── 13. deleting the account takes the conversation with it
  await prisma.user.delete({ where: { id: asha.id } });
  check('54 deleting the customer removes their tickets and messages', (await prisma.ticketMessage.count({ where: { ticketId: t1.id } })) === 0);

  console.log(`\n${fails === 0 ? 'ALL PASS' : fails + ' FAILED'}`);
  await prisma.$disconnect();
  api.close(); smtp.close();
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
