import { describe, expect, it } from 'vitest';
import { cardCopy } from './card';

const LANGS = ['en', 'hi', 'te'] as const;
const BANNED = 'మొదలుపెడదాం';
const SLOGAN = 'Fixed Deposit banao, Credit Card le jao!';

/** The shape of a copy tree: keys, array lengths and what kind of thing sits at each leaf. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape);
  if (typeof v === 'function') return `fn/${v.length}`;
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shape((v as Record<string, unknown>)[k])]));
  return typeof v;
}

/** Every string in a copy tree, with the functions called on sample values. */
function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (typeof v === 'function') return strings((v as (...a: string[]) => unknown)('111', '222'));
  if (v && typeof v === 'object') return Object.values(v as object).flatMap(strings);
  return [];
}

describe('card copy', () => {
  it('Hindi and Telugu have exactly the same keys, lists and functions as English', () => {
    expect(shape(cardCopy.hi)).toEqual(shape(cardCopy.en));
    expect(shape(cardCopy.te)).toEqual(shape(cardCopy.en));
  });

  it.each(LANGS)('%s: no string is empty except a heading part that the language does not need', (lang) => {
    const empty = strings(cardCopy[lang]).filter((s) => !s.trim());
    // English "Upgrade your travel" has nothing after the highlighted word.
    expect(empty.length).toBeLessThanOrEqual(lang === 'en' ? 1 : 0);
  });

  it.each(LANGS)('%s: the word the owner asked not to use is absent', (lang) => {
    for (const s of strings(cardCopy[lang])) expect(s).not.toContain(BANNED);
  });

  it.each(LANGS)('%s: the slogan stays as it is', (lang) => {
    const t = cardCopy[lang];
    expect(t.banner.slogan).toBe(SLOGAN);
    expect(t.hero.sloganA + t.hero.sloganB).toBe(SLOGAN);
  });

  it.each(LANGS)('%s: brand and technical terms stay in Latin script', (lang) => {
    const all = strings(cardCopy[lang]).join('\n');
    for (const term of ['SwiftLoan', 'novio', 'DCB Bank', 'RuPay', 'UPI', 'FD', 'KYC']) expect(all).toContain(term);
  });

  it.each(LANGS)('%s: carries the disclosure (issuer, who offers it, our commission)', (lang) => {
    const d = cardCopy[lang].good.disclosure;
    for (const term of ['DCB Bank', 'novio (Credilio)', 'SwiftLoan']) expect(d).toContain(term);
  });

  it('the English disclosure is the agreed sentence', () => {
    expect(cardCopy.en.good.disclosure).toBe(
      "Card issued by DCB Bank and offered by novio (Credilio). Offers and savings are novio's and can change. SwiftLoan shows you this offer and may earn a commission.",
    );
  });

  it.each(LANGS)('%s: referral numbers come only from what is passed in', (lang) => {
    const t = cardCopy[lang].refer;
    expect(t.heading('111')).toContain('₹111');
    const points = t.points('222', '7');
    expect(points).toHaveLength(3);
    expect(points[2]).toContain('₹222');
    expect(points[2]).toContain('7');
    // No reward figure is written into the copy itself.
    const fixed = [t.label, t.cta, t.note, points[0], points[1]].join(' ');
    expect(fixed).not.toMatch(/₹\s?\d/);
  });

  it.each(LANGS)('%s: referral wording never promises easy or guaranteed money', (lang) => {
    const all = strings(cardCopy[lang].refer).join(' ').toLowerCase();
    expect(all).not.toMatch(/guarantee|easily|easy money/);
  });

  it('the strip line and the English copy match the design', () => {
    expect(cardCopy.en.strip.items.join(' · ')).toBe('No CIBIL · No income proof · Lifetime free · 90% FD as credit limit · FD from ₹2,000');
    expect(cardCopy.en.apply).toBe('Apply on novio');
    expect(cardCopy.en.off.title).toBe('This offer is not available right now');
    expect(cardCopy.en.refer.heading('100')).toBe('Refer friends and earn ₹100 each');
    expect(cardCopy.en.account.title).toBe('novio credit card: build your credit score');
  });
});
