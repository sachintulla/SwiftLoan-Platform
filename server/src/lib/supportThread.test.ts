import { describe, it, expect } from 'vitest';
import { awaitingTeam, cleanEmail, customerThread, greetingName, mailDomain, statusAfter, threadIds, ticketSubjectLine } from './supportThread.js';

describe('statusAfter', () => {
  it('a customer message opens a resolved ticket again and leaves the others alone', () => {
    expect(statusAfter('resolved', { kind: 'customer_message' })).toBe('open');
    expect(statusAfter('open', { kind: 'customer_message' })).toBe('open');
    expect(statusAfter('in_progress', { kind: 'customer_message' })).toBe('in_progress');
  });
  it('a team reply moves a new ticket to in progress, and never reopens a resolved one', () => {
    expect(statusAfter('open', { kind: 'team_reply' })).toBe('in_progress');
    expect(statusAfter('in_progress', { kind: 'team_reply' })).toBe('in_progress');
    expect(statusAfter('resolved', { kind: 'team_reply' })).toBe('resolved');
  });
  it('reply and resolve always ends resolved', () => {
    for (const s of ['open', 'in_progress', 'resolved'] as const) {
      expect(statusAfter(s, { kind: 'team_reply', resolve: true })).toBe('resolved');
    }
  });
});

describe('ticketSubjectLine', () => {
  it('puts the reference in brackets first, the same for every mail of a ticket', () => {
    expect(ticketSubjectLine(42, 'EMI debited twice')).toBe('[SL-T-00042] EMI debited twice');
    expect(ticketSubjectLine(42, 'EMI debited twice', true)).toBe('Re: [SL-T-00042] EMI debited twice');
  });
  it('cannot carry a line break (header injection) and is capped', () => {
    expect(ticketSubjectLine(1, 'Hi\r\nBcc: evil@x.com')).toBe('[SL-T-00001] Hi Bcc: evil@x.com');
    expect(ticketSubjectLine(1, 'x'.repeat(500)).length).toBe(200);
  });
});

describe('threadIds', () => {
  it('the first mail is the root; later mails answer the root', () => {
    const root = threadIds('abc', 'swiftloan.ai');
    expect(root).toEqual({ messageId: '<ticket.abc@swiftloan.ai>', root: '<ticket.abc@swiftloan.ai>' });
    const later = threadIds('abc', 'swiftloan.ai', 'm1');
    expect(later.messageId).toBe('<ticket.abc.m1@swiftloan.ai>');
    expect(later.inReplyTo).toBe(root.messageId);
    expect(later.references).toEqual([root.messageId]);
  });
  it('two messages of one ticket never share a Message-ID', () => {
    expect(threadIds('abc', 'swiftloan.ai', 'm1').messageId).not.toBe(threadIds('abc', 'swiftloan.ai', 'm2').messageId);
  });
  it('mailDomain reads the sending address and falls back to swiftloan.ai', () => {
    expect(mailDomain('support@swiftloan.ai')).toBe('swiftloan.ai');
    expect(mailDomain('Support@Mail.Example.COM')).toBe('mail.example.com');
    expect(mailDomain(null)).toBe('swiftloan.ai');
    expect(mailDomain('nonsense')).toBe('swiftloan.ai');
  });
});

describe('cleanEmail', () => {
  it('tidies a real address', () => {
    expect(cleanEmail('  Asha.Rao@Example.com ')).toBe('asha.rao@example.com');
  });
  it('refuses anything that is not one address', () => {
    for (const bad of ['', '   ', 'asha', 'asha@', '@example.com', 'asha@example', 'a b@example.com', 'a@x.com, b@x.com', 'a@x.com\nBcc: c@x.com', '<a@x.com>', null, undefined]) {
      expect(cleanEmail(bad)).toBeNull();
    }
    expect(cleanEmail(`${'a'.repeat(250)}@x.com`)).toBeNull();
  });
});

describe('greetingName', () => {
  it('uses the first name in normal capitals', () => {
    expect(greetingName('PRIYA sharma', null)).toBe('Priya');
    expect(greetingName(null, 'asha rao')).toBe('Asha');
    expect(greetingName('', '  ')).toBeNull();
  });
  it('gives no name rather than a strange one', () => {
    expect(greetingName('12345', null)).toBeNull();
    expect(greetingName('<b>x</b>', null)).toBeNull();
  });
});

describe('customerThread', () => {
  const at = new Date('2026-12-01T06:00:00Z');
  it('hides our own status lines and every column but the four the customer needs', () => {
    const rows = [
      { id: '1', author: 'customer' as const, body: 'Any update?', createdAt: at, adminId: null, emailError: null },
      { id: '2', author: 'system' as const, body: 'Status changed from Open to In progress', createdAt: at, adminId: 'adm1', emailError: null },
      { id: '3', author: 'team' as const, body: 'We refunded it.', createdAt: at, adminId: 'adm1', emailError: 'SMTP down' },
    ];
    const out = customerThread(rows);
    expect(out.map((m) => m.id)).toEqual(['1', '3']);
    for (const m of out) expect(Object.keys(m).sort()).toEqual(['author', 'body', 'createdAt', 'id']);
  });
});

describe('awaitingTeam', () => {
  it('a ticket waits for us until we answer, and again when the customer writes', () => {
    expect(awaitingTeam({ status: 'open', lastMessageBy: null })).toBe(true);
    expect(awaitingTeam({ status: 'in_progress', lastMessageBy: 'team' })).toBe(false);
    expect(awaitingTeam({ status: 'in_progress', lastMessageBy: 'customer' })).toBe(true);
    expect(awaitingTeam({ status: 'resolved', lastMessageBy: 'customer' })).toBe(false);
  });
});
