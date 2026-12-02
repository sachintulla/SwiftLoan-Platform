import { describe, expect, it } from 'vitest';
import {
  buildAdminEmail, cleanDraft, limitMessage, sendVerdict,
  ADMIN_EMAIL_NOTE, BODY_MAX, PER_ADMIN_10_MIN, PER_CUSTOMER_DAY, SUBJECT_MAX, type SendFacts,
} from './adminEmail.js';
import { mailOptions } from './mail.js';

const GOOD: SendFacts = { hasAccount: true, email: 'asha@example.com', verified: true, mailConfigured: true, doNotContact: false };

describe('sendVerdict', () => {
  it('allows a verified address on an account that may be contacted', () => {
    expect(sendVerdict(GOOD)).toEqual({ canSend: true, reason: null });
  });
  it('says in one plain sentence why not', () => {
    expect(sendVerdict({ ...GOOD, hasAccount: false, email: null, verified: false })).toEqual({ canSend: false, reason: 'This customer has no account yet.' });
    expect(sendVerdict({ ...GOOD, email: null, verified: false }).reason).toBe('No email address on this account.');
    expect(sendVerdict({ ...GOOD, verified: false }).reason).toBe('The customer has not verified this email address.');
    expect(sendVerdict({ ...GOOD, mailConfigured: false }).reason).toBe('Email is not set up on the server.');
    expect(sendVerdict({ ...GOOD, doNotContact: true }).reason).toBe('This customer asked not to be contacted.');
  });
  it('an unverified address is refused even when everything else is fine', () => {
    expect(sendVerdict({ ...GOOD, verified: false }).canSend).toBe(false);
  });
});

describe('limitMessage', () => {
  it('nothing to say under both limits', () => {
    expect(limitMessage({ byAdmin10Min: PER_ADMIN_10_MIN - 1, toCustomerDay: PER_CUSTOMER_DAY - 1 })).toBeNull();
  });
  it('stops at 20 per admin in 10 minutes and 5 per customer in a day', () => {
    expect(limitMessage({ byAdmin10Min: PER_ADMIN_10_MIN, toCustomerDay: 0 })).toMatch(/wait a few minutes/);
    expect(limitMessage({ byAdmin10Min: 0, toCustomerDay: PER_CUSTOMER_DAY })).toMatch(/5 emails in the last 24 hours/);
  });
});

describe('cleanDraft', () => {
  it('tidies the subject and keeps the line breaks of the message', () => {
    expect(cleanDraft('  About your\r\nBcc: x@y.z application ', ' Line one\r\nLine two \n')).toEqual({
      ok: true, subject: 'About your Bcc: x@y.z application', body: 'Line one\nLine two',
    });
  });
  it('refuses a subject that is too short or too long, and an empty or huge message', () => {
    expect(cleanDraft('Hi', 'x').ok).toBe(false);
    expect(cleanDraft('a'.repeat(SUBJECT_MAX + 1), 'x').ok).toBe(false);
    expect(cleanDraft('a'.repeat(SUBJECT_MAX), 'x').ok).toBe(true);
    expect(cleanDraft('Subject', '   ').ok).toBe(false);
    expect(cleanDraft('Subject', 'a'.repeat(BODY_MAX + 1)).ok).toBe(false);
    expect(cleanDraft('Subject', 'a'.repeat(BODY_MAX)).ok).toBe(true);
    expect(cleanDraft(undefined, 42).ok).toBe(false);
  });
});

describe('buildAdminEmail', () => {
  const brand = { logoUrl: 'https://swiftloan.ai/icon.png', supportEmail: 'support@swiftloan.ai', phone: null, address: 'Office' };
  it('greets, carries the message with its line breaks, signs off and says why they got it', () => {
    const m = buildAdminEmail('Asha', 'About your application', 'Line one\nLine two', brand);
    expect(m.subject).toBe('About your application');
    expect(m.text).toBe(['Hi Asha,', '', 'Line one\nLine two', '', 'Regards,', 'SwiftLoan Support', 'support@swiftloan.ai', 'Office', '', ADMIN_EMAIL_NOTE].join('\n'));
    expect(m.html).toContain('Hi Asha,');
    expect(m.html).toContain('Line one<br>Line two');
    expect(m.html).toContain('Regards,<br>SwiftLoan Support');
    expect(m.html).toContain('You are getting this email because you verified this address on SwiftLoan.');
  });
  it('escapes everything the admin typed', () => {
    const m = buildAdminEmail(null, 'Subject', '<script>alert(1)</script> & "more"', brand);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;more&quot;');
    expect(m.text).toContain('<script>alert(1)</script>');
    expect(m.text.startsWith('Hi,\n')).toBe(true);
  });
  it('is not marked automatic, and answers go to support', () => {
    const m = buildAdminEmail('Asha', 'Subject line', 'Hello', brand);
    const o = mailOptions({ to: 'asha@example.com', ...m, replyTo: 'support@swiftloan.ai' }, 'support@swiftloan.ai');
    expect(o).not.toHaveProperty('headers');
    expect(o.replyTo).toBe('support@swiftloan.ai');
  });
});

describe('an email to a typed address', () => {
  it('says only that it comes from SwiftLoan Support, never that they verified anything', async () => {
    const { buildAdminEmail, TYPED_EMAIL_NOTE, ADMIN_EMAIL_NOTE } = await import('./adminEmail.js');
    const m = buildAdminEmail('Ravi', 'Hello', 'A line.', undefined, TYPED_EMAIL_NOTE);
    expect(m.text).toContain('Hi Ravi,');
    expect(m.text).toContain(TYPED_EMAIL_NOTE);
    expect(m.text).not.toContain(ADMIN_EMAIL_NOTE);
    expect(m.html).toContain('If it was not meant for you');
  });
  it('the typed name is optional, one line, and not too long', async () => {
    const { cleanTypedName } = await import('./adminEmail.js');
    expect(cleanTypedName('  Ravi Kumar ')).toEqual({ ok: true, name: 'Ravi Kumar' });
    expect(cleanTypedName('')).toEqual({ ok: true, name: null });
    expect(cleanTypedName('x'.repeat(81)).ok).toBe(false);
    expect(cleanTypedName('a\nBcc: x@y.com').ok).toBe(false);
    expect(cleanTypedName('<b>x</b>').ok).toBe(false);
  });
});
