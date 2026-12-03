import { describe, it, expect } from 'vitest';
import { mailBrand, mailLayout, OFFICE_ADDRESS, textFooter } from './mailLayout.js';
import { buildAckEmail, buildReplyEmail, buildResolvedEmail } from './supportCustomerMail.js';
import { buildTicketEmail, buildFollowUpEmail } from './supportTickets.js';

const env = { MAIL_FROM: 'support@swiftloan.ai', SUPPORT_PHONE: '+91 80654 81266', WEBSITE_URL: 'https://swiftloan.ai' };

describe('mailBrand', () => {
  it('takes the address, phone and logo from env', () => {
    const b = mailBrand(env);
    expect(b).toEqual({ logoUrl: 'https://swiftloan.ai/icon.png', supportEmail: 'support@swiftloan.ai', phone: { display: '+91 80654 81266', tel: '+918065481266' }, address: OFFICE_ADDRESS });
  });
  it('has no phone when SUPPORT_PHONE is not set, and never a localhost logo', () => {
    const b = mailBrand({ WEBSITE_URL: 'http://localhost:4002' });
    expect(b.phone).toBeNull();
    expect(b.logoUrl).toBe('https://swiftloan.ai/icon.png');
    expect(b.supportEmail).toBe('support@swiftloan.ai');
  });
  it('SUPPORT_ADDRESS replaces the office address', () => {
    expect(mailBrand({ SUPPORT_ADDRESS: 'Somewhere else' }).address).toBe('Somewhere else');
  });
});

describe('mailLayout', () => {
  const b = mailBrand(env);
  it('has the logo, the name, Support with its address and phone on top, the office address at the bottom', () => {
    const h = mailLayout('<p>Body here</p>', 'Small note', b);
    const order = ['icon.png', '>SwiftLoan<', '>Support<', 'mailto:support@swiftloan.ai', 'tel:+918065481266', '+91 80654 81266', 'Body here', 'Kondapur, Hyderabad', 'Small note'].map((x) => h.indexOf(x));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(h).toContain('box-shadow');
  });
  it('leaves the phone line out when there is no number', () => {
    expect(mailLayout('x', '', { ...b, phone: null })).not.toContain('tel:');
  });
  it('escapes the note and the address', () => {
    expect(mailLayout('x', '<b>n</b>', { ...b, address: '<i>a</i>' })).not.toMatch(/<b>n<\/b>|<i>a<\/i>/);
  });
  it('the text copy ends with the same contacts', () => {
    expect(textFooter(b)).toEqual(['SwiftLoan Support', 'support@swiftloan.ai | +91 80654 81266', OFFICE_ADDRESS]);
  });
});

describe('every support email uses the one layout', () => {
  const t = { id: 'i', ticketNo: 42, type: 'query', subject: 'EMI debited twice', name: 'Asha' };
  const user = { id: 'u', fullName: 'Asha Rao', phone: '9876543210', email: null };
  const all = [
    buildAckEmail(t), buildReplyEmail(t, 'Done.'), buildResolvedEmail(t),
    buildTicketEmail({ ticketNo: 42, id: 'i', type: 'query', category: 'fees', subject: t.subject, body: 'x', status: 'open', createdAt: new Date(), user }),
    buildFollowUpEmail({ ticketNo: 42, id: 'i', type: 'query', subject: t.subject, message: 'hello', reopened: false, user, contactEmail: null }),
  ];
  it('header, ticket line and office address are in all of them', () => {
    for (const m of all) {
      expect(m.html).toContain('icon.png');
      expect(m.html).toContain('>Support<');
      expect(m.html).toContain('SL-T-00042');
      expect(m.html).toContain('Kondapur, Hyderabad');
    }
  });
});
