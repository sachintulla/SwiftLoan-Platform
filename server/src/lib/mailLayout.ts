// One look for every support email (owner's design, 2026-12-02): a plain white card with a thin
// border and a soft shadow; the SwiftLoan logo and name top-left; "Support", the support address and
// phone top-right; the message; the office address at the bottom.
// Pure: everything it needs is passed in or read from env through the helpers below.

import { fromAddress, mailEnv } from './mail.js';
import { supportPhone } from './supportContact.js';

/** Registered office, as printed in the website footer. SUPPORT_ADDRESS in env replaces it. */
export const OFFICE_ADDRESS =
  'Purpletalk India Private Limited, 12th Floor, Plot No 11, The Watermark, Technopark, Survey No. 9, Kondapur, Hyderabad, Telangana 500084';

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface MailBrand {
  /** https address of the logo picture (a mail client only shows a picture it can fetch). */
  logoUrl: string;
  supportEmail: string;
  /** Null = no phone line (SUPPORT_PHONE is not set). */
  phone: { display: string; tel: string } | null;
  address: string;
}

/** What the header and footer show, from env. */
export function mailBrand(env: Record<string, string | undefined> = process.env): MailBrand {
  const site = (mailEnv('WEBSITE_URL', env) || 'https://swiftloan.ai').replace(/\/+$/, '');
  return {
    // A logo on localhost cannot be fetched by anyone's mail app, so a local run still points at the live one.
    logoUrl: `${/^https:\/\//.test(site) ? site : 'https://swiftloan.ai'}/icon.png`,
    supportEmail: fromAddress(mailEnv('MAIL_FROM', env)) ?? 'support@swiftloan.ai',
    phone: supportPhone(env),
    address: mailEnv('SUPPORT_ADDRESS', env) || OFFICE_ADDRESS,
  };
}

/** The contact lines for the plain-text copy of a mail. */
export function textFooter(b: MailBrand): string[] {
  return ['SwiftLoan Support', `${b.supportEmail}${b.phone ? ` | ${b.phone.display}` : ''}`, b.address];
}

const FONT = 'Arial,Helvetica,sans-serif';
export const p = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
export const quote = (text: string) =>
  `<div style="background:#f6f9f9;border-left:3px solid #079FA0;padding:12px 16px;margin:0 0 16px;white-space:pre-wrap">${esc(text)}</div>`;
export const button = (label: string, href: string) =>
  `<p style="margin:6px 0 18px"><a href="${esc(href)}" style="display:inline-block;background:#079FA0;color:#ffffff;text-decoration:none;font:700 13px/1 ${FONT};padding:11px 20px;border-radius:6px">${esc(label)}</a></p>`;
/** The small line that opens every mail: which ticket this is about. */
export const ticketLine = (ref: string, subject: string) =>
  `<p style="margin:0 0 16px;font:12px/1.4 ${FONT};color:#5b6c6c">Ticket <strong style="color:#0A3F41">${esc(ref)}</strong> &nbsp;&middot;&nbsp; ${esc(subject)}</p>`;
/** A two-column list of facts (label, value), used in the mails to our own team. */
export const facts = (title: string, rows: [string, string][]) =>
  rows.length === 0
    ? ''
    : `<p style="margin:14px 0 4px;font:700 11px/1 ${FONT};letter-spacing:.08em;color:#5b6c6c;text-transform:uppercase">${esc(title)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 10px">
${rows.map(([k, v]) => `<tr><td style="padding:6px 0;width:150px;font:13px/1.4 ${FONT};color:#5b6c6c;border-bottom:1px solid #eef2f2">${esc(k)}</td><td style="padding:6px 0;font:600 13px/1.4 ${FONT};color:#0F2A2B;border-bottom:1px solid #eef2f2">${esc(v)}</td></tr>`).join('\n')}
</table>`;

/**
 * The whole mail. `body` is ready-made HTML (use the helpers above; they escape what was typed);
 * `note` is the small grey line under the address (plain text).
 */
export function mailLayout(body: string, note: string, b: MailBrand = mailBrand()): string {
  const phone = b.phone ? `<br><a href="tel:${esc(b.phone.tel)}" style="color:#5b6c6c;text-decoration:none">${esc(b.phone.display)}</a>` : '';
  return `<!doctype html><html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6f7">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6f7;padding:28px 12px 32px"><tr><td align="center">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e3e8ea;border-radius:10px;box-shadow:0 2px 10px rgba(15,42,43,0.08)">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e9eeef">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
    <td style="vertical-align:middle"><img src="${esc(b.logoUrl)}" width="36" height="36" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:8px"><span style="font:700 19px/1 ${FONT};color:#0A3F41;vertical-align:middle;padding-left:10px">SwiftLoan</span></td>
    <td align="right" style="vertical-align:middle;font:12px/1.6 ${FONT};color:#5b6c6c"><strong style="color:#0A3F41">Support</strong><br><a href="mailto:${esc(b.supportEmail)}" style="color:#079FA0;text-decoration:none">${esc(b.supportEmail)}</a>${phone}</td>
  </tr></table>
</td></tr>
<tr><td style="padding:26px 28px 8px;font:14px/1.65 ${FONT};color:#243b3b">
${body}
</td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid #e9eeef;font:11px/1.6 ${FONT};color:#7c8d8d">${esc(b.address)}${note ? `<br><br>${esc(note)}` : ''}</td></tr>
</table></td></tr></table></body></html>`;
}
