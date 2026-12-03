import { describe, expect, it } from 'vitest';
import {
  BODY_MAX, DEFAULT_NOTIFY_TAB, EMAIL_SIGN_OFF, MESSAGE_MAX, NOTIFY_TABS, ONLY_ADMINS, PICK_CUSTOMER_FOR_EMAIL, SUBJECT_MAX,
  UNVERIFIED_HELP, canSendRole, checkEmailDraft, counter, emailBadge, emailButtonState, emailConfirmText, emailFailureText,
  emailGate, emailPreview, emailRequestBody, emailSentText, firstName, greeting, isMessageTab, isUnverifiedCase,
  messagePreview, messageProblem, messageSentText, notifyRequestBody, notifyTabLabel, notifyTabSearch, parseNotifyTab,
  phoneDigits, type EmailInfo,
} from './notify';

const info = (patch: Partial<EmailInfo> = {}): EmailInfo => ({
  customerId: 'c1', userId: 'u1', name: 'Sachin Kumar', phone: '9876543210', email: 'sachin@example.com',
  verified: true, canSend: true, reason: null, ...patch,
});

describe('tabs', () => {
  it('has one tab per kind of message, Email last', () => {
    expect(NOTIFY_TABS.map((t) => t.key)).toEqual(['auto', 'whatsapp', 'sms', 'email']);
    expect(notifyTabLabel('auto')).toBe('WhatsApp or SMS');
    expect(notifyTabLabel('email')).toBe('Email');
    expect(isMessageTab('sms')).toBe(true);
    expect(isMessageTab('email')).toBe(false);
  });
  it('reads the tab from the address and falls back to the first', () => {
    expect(parseNotifyTab('?tab=email')).toBe('email');
    expect(parseNotifyTab('tab=SMS')).toBe('sms');
    expect(parseNotifyTab(new URLSearchParams('tab=whatsapp'))).toBe('whatsapp');
    expect(parseNotifyTab('?tab=fax')).toBe(DEFAULT_NOTIFY_TAB);
    expect(parseNotifyTab('')).toBe(DEFAULT_NOTIFY_TAB);
    expect(parseNotifyTab(null)).toBe(DEFAULT_NOTIFY_TAB);
  });
  it('writes the tab to the address, keeping other parameters', () => {
    expect(notifyTabSearch('', 'email')).toBe('?tab=email');
    expect(notifyTabSearch('?tab=email', 'auto')).toBe('');
    expect(notifyTabSearch('?x=1&tab=sms', 'whatsapp')).toBe('?x=1&tab=whatsapp');
    expect(notifyTabSearch('?x=1&tab=sms', 'auto')).toBe('?x=1');
  });
});

describe('who may send', () => {
  it('lets admins and super admins send, nobody else', () => {
    expect(canSendRole('admin')).toBe(true);
    expect(canSendRole('super_admin')).toBe(true);
    expect(canSendRole('viewer')).toBe(false);
    expect(canSendRole(null)).toBe(false);
    expect(ONLY_ADMINS).toBe('Only admins can send.');
  });
});

describe('WhatsApp / SMS', () => {
  const draft = { customerId: null, phone: '9876543210', text: ' Hello ', templateName: '' };
  it('keeps only ten digits of a typed number', () => {
    expect(phoneDigits('+91 98765-43210 99')).toBe('9198765432');
    expect(phoneDigits('98765abc')).toBe('98765');
  });
  it('says what is missing', () => {
    expect(messageProblem({ ...draft, phone: '' })).toBe('Pick a customer or type a mobile number.');
    expect(messageProblem({ ...draft, phone: '98765' })).toBe('The mobile number needs 10 digits.');
    expect(messageProblem({ ...draft, text: '  ' })).toBe('Write a message or give a template name.');
    expect(messageProblem({ ...draft, text: 'x'.repeat(MESSAGE_MAX + 1) })).toContain('at most 4096');
    expect(messageProblem(draft)).toBeNull();
    expect(messageProblem({ ...draft, text: '', templateName: 'offers_ready' })).toBeNull();
    expect(messageProblem({ customerId: 'c1', phone: '', text: 'Hi', templateName: '' })).toBeNull();
  });
  it('builds the same request the page has always sent', () => {
    expect(notifyRequestBody('auto', draft)).toEqual({ channel: 'auto', phone: '9876543210', text: 'Hello', kind: 'admin' });
    expect(notifyRequestBody('sms', { customerId: 'c1', phone: '999', text: '', templateName: ' 1277 ' }))
      .toEqual({ channel: 'sms', customerId: 'c1', templateName: '1277', kind: 'admin' });
    expect(notifyRequestBody('whatsapp', { customerId: 'c1', phone: '', text: 'Hi', templateName: 't' }))
      .toEqual({ channel: 'whatsapp', customerId: 'c1', text: 'Hi', templateName: 't', kind: 'admin' });
  });
  it('words the result', () => {
    expect(messageSentText('whatsapp', 'WCA1')).toBe('Sent by WhatsApp. Reference WCA1. See how it went in Alerts.');
    expect(messageSentText('sms', null)).toBe('Sent by SMS. See how it went in Alerts.');
  });
  it('previews the text, or says where the wording comes from', () => {
    expect(messagePreview('whatsapp', { text: ' Hi ', templateName: '' })).toEqual({ text: 'Hi', template: null, note: null });
    expect(messagePreview('whatsapp', { text: '', templateName: 'offers_ready' }).note).toContain('held by WhatsApp');
    expect(messagePreview('sms', { text: '', templateName: '1277' }).note).toContain('registered SMS template');
    expect(messagePreview('auto', { text: '', templateName: '' }).note).toBe('Your message will show here as you type.');
  });
});

describe('email draft', () => {
  it('accepts a subject of 3 to 150 and a message of 1 to 5000 characters', () => {
    expect(checkEmailDraft({ subject: 'Hey', body: 'x' })).toEqual({ ok: true, subject: null, body: null });
    expect(checkEmailDraft({ subject: 's'.repeat(SUBJECT_MAX), body: 'b'.repeat(BODY_MAX) }).ok).toBe(true);
  });
  it('does not complain about boxes nobody has typed in, but does not allow sending', () => {
    expect(checkEmailDraft({ subject: '', body: '' })).toEqual({ ok: false, subject: null, body: null });
    expect(checkEmailDraft({ subject: 'Your loan', body: '   ' }).ok).toBe(false);
  });
  it('names the problem', () => {
    expect(checkEmailDraft({ subject: 'Hi', body: 'x' })).toEqual({ ok: false, subject: 'The subject needs at least 3 characters.', body: null });
    expect(checkEmailDraft({ subject: 's'.repeat(SUBJECT_MAX + 1), body: 'x' }).subject).toContain('at most 150');
    expect(checkEmailDraft({ subject: 'Fine', body: 'b'.repeat(BODY_MAX + 1) }).body).toContain('at most 5000');
  });
  it('trims what is sent and counts characters', () => {
    expect(emailRequestBody({ subject: '  Your loan ', body: '\nHello\n' })).toEqual({ subject: 'Your loan', body: 'Hello' });
    expect(counter(12, 150)).toBe('12/150');
  });
});

describe('email preview', () => {
  it('greets by first name', () => {
    expect(firstName('sachin kumar')).toBe('Sachin');
    expect(firstName('  RAVI  ')).toBe('Ravi');
    expect(firstName('9876543210')).toBeNull();
    expect(firstName(null)).toBeNull();
    expect(greeting('Sachin Kumar')).toBe('Hi Sachin,');
    expect(greeting('')).toBe('Hi,');
  });
  it('keeps paragraphs and line breaks, and signs off as Support', () => {
    const p = emailPreview('Sachin Kumar', { subject: ' Your offer ', body: 'Line one\nLine two\r\n\r\n\r\nSecond part' });
    expect(p.subject).toBe('Your offer');
    expect(p.greeting).toBe('Hi Sachin,');
    expect(p.paragraphs).toEqual(['Line one\nLine two', 'Second part']);
    expect(p.signOff).toEqual(['Regards,', 'SwiftLoan Support']);
    expect(p.signOff).toBe(EMAIL_SIGN_OFF);
    expect(p.empty).toBe(false);
  });
  it('is marked empty before anything is written', () => {
    const p = emailPreview(null, { subject: '', body: '  ' });
    expect(p).toMatchObject({ subject: 'No subject yet', greeting: 'Hi,', paragraphs: [], empty: true });
  });
});

describe('whether an email may be sent', () => {
  it('needs a picked customer', () => {
    expect(emailGate({ hasCustomer: false, info: null, failed: false })).toEqual({ blocked: true, reason: PICK_CUSTOMER_FOR_EMAIL, unverified: false, loading: false });
  });
  it('waits for the server, and says so when the check failed', () => {
    expect(emailGate({ hasCustomer: true, info: null, failed: false })).toMatchObject({ blocked: true, reason: null, loading: true });
    expect(emailGate({ hasCustomer: true, info: null, failed: true })).toMatchObject({ blocked: true, loading: false });
    expect(emailGate({ hasCustomer: true, info: null, failed: true }).reason).toContain('Could not check');
  });
  it('follows the server', () => {
    expect(emailGate({ hasCustomer: true, info: info(), failed: false })).toEqual({ blocked: false, reason: null, unverified: false, loading: false });
    const dnc = info({ canSend: false, reason: 'This customer asked not to be contacted.' });
    expect(emailGate({ hasCustomer: true, info: dnc, failed: false })).toMatchObject({ blocked: true, reason: 'This customer asked not to be contacted.', unverified: false });
    expect(emailGate({ hasCustomer: true, info: info({ canSend: false, reason: null }), failed: false }).reason).toBe('An email cannot be sent to this customer.');
  });
  it('adds the help line only for an address that is not verified', () => {
    const unverified = info({ canSend: false, verified: false, reason: 'The customer has not verified this email address.' });
    expect(isUnverifiedCase(unverified)).toBe(true);
    expect(emailGate({ hasCustomer: true, info: unverified, failed: false }).unverified).toBe(true);
    expect(isUnverifiedCase(info({ canSend: false, verified: false, email: null, reason: 'No email address on this account.' }))).toBe(false);
    expect(isUnverifiedCase(info({ canSend: false, verified: true, reason: 'Email is not set up on the server.' }))).toBe(false);
    expect(isUnverifiedCase(info())).toBe(false);
    expect(UNVERIFIED_HELP).toContain('optional');
  });
  it('gives the button a short note when it is off', () => {
    expect(emailButtonState({ role: undefined, info: info(), failed: false })).toEqual({ disabled: true, note: 'Checking' });
    expect(emailButtonState({ role: 'viewer', info: info(), failed: false })).toEqual({ disabled: true, note: 'Needs an admin or super admin' });
    expect(emailButtonState({ role: 'admin', info: null, failed: false })).toEqual({ disabled: true, note: 'Checking' });
    expect(emailButtonState({ role: 'admin', info: info({ canSend: false, email: null, verified: false, reason: 'No email address on this account.' }), failed: false }))
      .toEqual({ disabled: true, note: 'No email address on this account' });
    expect(emailButtonState({ role: 'super_admin', info: info(), failed: false })).toEqual({ disabled: false, note: '' });
  });
  it('badges the address', () => {
    expect(emailBadge(info())).toEqual({ label: 'Verified', tone: 'green' });
    expect(emailBadge(info({ verified: false }))).toEqual({ label: 'Not verified', tone: 'amber' });
    expect(emailBadge(info({ email: null, verified: false }))).toEqual({ label: 'No email', tone: 'grey' });
    expect(emailBadge(null)).toBeNull();
  });
});

describe('email words', () => {
  it('confirms and reports with the address', () => {
    expect(emailConfirmText('a@b.in')).toBe('Send this email to a@b.in?');
    expect(emailSentText('a@b.in')).toBe('Email sent to a@b.in.');
  });
  it('explains a refusal', () => {
    expect(emailFailureText(400, 'The customer has not verified this email address.')).toBe('Email not sent. The customer has not verified this email address.');
    expect(emailFailureText(429, 'Too many emails to this customer today')).toBe('Email not sent. Too many emails to this customer today.');
    expect(emailFailureText(429, '')).toContain('Try again later');
    expect(emailFailureText(502, 'HTTP 502')).toBe('Email not sent. The mail server did not accept it. Try again.');
    expect(emailFailureText(404, 'HTTP 404')).toContain('not available on the server yet');
    expect(emailFailureText(undefined, undefined)).toBe('Email not sent. Something went wrong. Try again.');
  });
});

describe('an email to a typed address', () => {
  it('needs one real address; the name is optional', async () => {
    const { typedToProblem, isEmailAddress } = await import('./notify');
    expect(typedToProblem({ email: '', name: '' })).toBe('Type the email address to send to.');
    expect(typedToProblem({ email: 'ravi@', name: '' })).toBe('Please enter a valid email address.');
    expect(typedToProblem({ email: 'a@x.com, b@x.com', name: '' })).toBe('Please enter a valid email address.');
    expect(typedToProblem({ email: ' Ravi@Example.com ', name: '' })).toBeNull();
    expect(typedToProblem({ email: 'ravi@example.com', name: 'x'.repeat(81) })).toContain('at most 80');
    expect(isEmailAddress('ravi@example')).toBe(false);
  });
  it('builds the request: address tidied, empty name left out', async () => {
    const { typedEmailBody } = await import('./notify');
    expect(typedEmailBody({ email: ' Ravi@Example.com ', name: ' Ravi ' }, { subject: ' Hello ', body: ' Hi there ' })).toEqual({ email: 'ravi@example.com', name: 'Ravi', subject: 'Hello', body: 'Hi there' });
    expect(typedEmailBody({ email: 'r@e.com', name: '  ' }, { subject: 'Hello', body: 'x' })).toEqual({ email: 'r@e.com', subject: 'Hello', body: 'x' });
  });
  it('starts on the picked customer when there is one, else on a typed address', async () => {
    const { defaultEmailMode } = await import('./notify');
    expect(defaultEmailMode(true)).toBe('customer');
    expect(defaultEmailMode(false)).toBe('typed');
  });
});
