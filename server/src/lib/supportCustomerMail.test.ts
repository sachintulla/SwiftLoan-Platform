import { describe, it, expect, afterEach } from 'vitest';
import { buildAckEmail, buildReplyEmail, buildResolvedEmail, customerMail, supportPageUrl } from './supportCustomerMail.js';
import { mailOptions, fromAddress, fromHeader, mailEnv } from './mail.js';

const ticket = { id: 'abc-123', ticketNo: 42, type: 'query', subject: 'EMI debited twice', name: 'Asha' };

describe('supportPageUrl', () => {
  const prev = process.env.WEBSITE_URL;
  afterEach(() => { if (prev === undefined) delete process.env.WEBSITE_URL; else process.env.WEBSITE_URL = prev; });
  it('is the website Support page, on swiftloan.ai unless told otherwise', () => {
    delete process.env.WEBSITE_URL;
    expect(supportPageUrl()).toBe('https://swiftloan.ai/account/support');
    process.env.WEBSITE_URL = 'http://localhost:4002/';
    expect(supportPageUrl()).toBe('http://localhost:4002/account/support');
  });
  it('opens on one ticket when given its id, and ignores an id that is not a plain id', () => {
    delete process.env.WEBSITE_URL;
    expect(supportPageUrl('abc-123')).toBe('https://swiftloan.ai/account/support?ticket=abc-123');
    expect(supportPageUrl('  ')).toBe('https://swiftloan.ai/account/support');
    expect(supportPageUrl('a b&x=1')).toBe('https://swiftloan.ai/account/support');
  });
  it('every customer email links to its own ticket', () => {
    delete process.env.WEBSITE_URL;
    const link = 'https://swiftloan.ai/account/support?ticket=abc-123';
    for (const m of [buildAckEmail(ticket), buildReplyEmail(ticket, 'Done.'), buildResolvedEmail(ticket)]) {
      expect(m.text).toContain(link);
      expect(m.html).toContain(link);
    }
  });
});

describe('acknowledgement', () => {
  it('gives the reference, the subject and what happens next', () => {
    const m = buildAckEmail(ticket);
    expect(m.subject).toBe('[SL-T-00042] EMI debited twice');
    for (const part of ['Hi Asha,', 'SL-T-00042', 'EMI debited twice', 'get back to you shortly', '/account/support']) {
      expect(m.text).toContain(part);
    }
    expect(m.html).toContain('SL-T-00042');
  });
  it('a grievance keeps the promise the website makes: 24 hours', () => {
    const m = buildAckEmail({ ...ticket, type: 'grievance' });
    expect(m.text).toContain('grievance');
    expect(m.text).toContain('within 24 hours');
  });
  it('greets without a name when there is none', () => {
    expect(buildAckEmail({ ...ticket, name: null }).text.startsWith('Hi,\n')).toBe(true);
  });
});

describe('reply', () => {
  it('carries the reply and answers on the same thread subject', () => {
    const m = buildReplyEmail(ticket, 'We have refunded ₹5,000.\nIt will reach you in 3 days.');
    expect(m.subject).toBe('Re: [SL-T-00042] EMI debited twice');
    expect(m.text).toContain('We have refunded ₹5,000.\nIt will reach you in 3 days.');
    expect(m.text).not.toContain('marked this ticket as resolved');
  });
  it('says so when the same step resolved the ticket', () => {
    expect(buildReplyEmail(ticket, 'Done.', true).text).toContain('marked this ticket as resolved');
  });
  it('escapes what was typed, in every mail', () => {
    const evil = { ...ticket, subject: '<script>alert(1)</script>' };
    for (const m of [buildAckEmail(evil), buildReplyEmail(evil, '<img src=x onerror=alert(1)>'), buildResolvedEmail(evil)]) {
      expect(m.html).not.toContain('<script>');
      expect(m.html).not.toContain('<img src=x');
    }
  });
});

describe('what a customer mail may carry', () => {
  it('only the ticket: the address is not proven, so no phone, account or loan detail', () => {
    // The builders are not even given those values; this pins the input shape.
    const mails = [buildAckEmail(ticket), buildReplyEmail(ticket, 'ok'), buildResolvedEmail(ticket)];
    for (const m of mails) {
      expect(m.text).not.toMatch(/\+91|\bPAN\b|Mobile|User ID|Application/);
      expect(m.text).toContain('If that was not you, please ignore it.');
    }
  });
});

describe('customerMail (what is handed to the mail server)', () => {
  it('the acknowledgement starts the thread and is marked auto-generated', () => {
    const m = customerMail('ack', 'asha@example.com', ticket, { from: 'support@swiftloan.ai' });
    expect(m.messageId).toBe('<ticket.abc-123@swiftloan.ai>');
    expect(m.inReplyTo).toBeUndefined();
    const o = mailOptions(m, 'SwiftLoan Support <support@swiftloan.ai>');
    expect(o.headers).toEqual({ 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' });
    expect(o.to).toBe('asha@example.com');
  });
  it('a reply answers the acknowledgement and is NOT marked auto-generated (a person wrote it)', () => {
    const m = customerMail('reply', 'asha@example.com', ticket, { from: 'support@swiftloan.ai', messageId: 'm1', reply: 'Done.' });
    const o = mailOptions(m, 'support@swiftloan.ai');
    expect(o.messageId).toBe('<ticket.abc-123.m1@swiftloan.ai>');
    expect(o.inReplyTo).toBe('<ticket.abc-123@swiftloan.ai>');
    expect(o.references).toEqual(['<ticket.abc-123@swiftloan.ai>']);
    expect(o.headers).toBeUndefined();
  });
  it('"resolved" is auto-generated and has its own Message-ID each time', () => {
    const a = customerMail('resolved', 'a@x.com', ticket, { messageId: 's1' });
    const b = customerMail('resolved', 'a@x.com', ticket, { messageId: 's2' });
    expect(a.autoGenerated).toBe(true);
    expect(a.messageId).not.toBe(b.messageId);
  });
});

describe('fromAddress', () => {
  it('reads the bare address out of MAIL_FROM', () => {
    expect(fromAddress('SwiftLoan Support <Support@swiftloan.ai>')).toBe('support@swiftloan.ai');
    expect(fromAddress('support@swiftloan.ai')).toBe('support@swiftloan.ai');
    expect(fromAddress('')).toBeNull();
  });
});

describe('fromHeader', () => {
  it('a bare address still shows the sender as SwiftLoan Support', () => {
    expect(fromHeader('support@swiftloan.ai')).toBe('SwiftLoan Support <support@swiftloan.ai>');
    expect(fromHeader('  support@swiftloan.ai ')).toBe('SwiftLoan Support <support@swiftloan.ai>');
  });
  it('a value that already has a name is left alone', () => {
    expect(fromHeader('Help Desk <help@swiftloan.ai>')).toBe('Help Desk <help@swiftloan.ai>');
  });
});

describe('mailEnv', () => {
  it('drops one pair of quotes: docker --env-file keeps them as part of the value', () => {
    expect(mailEnv('SMTP_HOST', { SMTP_HOST: '"smtp.gmail.com"' })).toBe('smtp.gmail.com');
    expect(mailEnv('MAIL_FROM', { MAIL_FROM: "'SwiftLoan Support <support@swiftloan.ai>'" })).toBe('SwiftLoan Support <support@swiftloan.ai>');
    expect(mailEnv('SMTP_PORT', { SMTP_PORT: ' 587 ' })).toBe('587');
  });
  it('leaves an unquoted value alone and is empty when unset', () => {
    expect(mailEnv('SMTP_HOST', { SMTP_HOST: 'smtp.gmail.com' })).toBe('smtp.gmail.com');
    expect(mailEnv('SMTP_HOST', {})).toBe('');
    expect(mailEnv('X', { X: '"' })).toBe('"');
  });
  it('a quoted MAIL_FROM still gives the right sender', () => {
    expect(fromHeader(mailEnv('MAIL_FROM', { MAIL_FROM: '"support@swiftloan.ai"' }))).toBe('SwiftLoan Support <support@swiftloan.ai>');
  });
});
