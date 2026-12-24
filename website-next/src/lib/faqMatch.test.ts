import { describe, expect, it } from 'vitest';
import { faqsCopy } from '@/i18n/faqs';
import { matchFaq } from './faqMatch';

const bundles = [faqsCopy.en.faqs, faqsCopy.hi.faqs, faqsCopy.te.faqs];
const at = (q: string) => {
  const i = matchFaq(q, bundles);
  return i === -1 ? null : faqsCopy.en.faqs[i]!.q;
};

describe('matchFaq', () => {
  it('every FAQ finds itself, in all three languages', () => {
    for (const faqs of bundles) faqs.forEach((f, i) => expect(matchFaq(f.q, bundles), f.q).toBe(i));
  });

  it.each([
    ['does a credit check hurt my score?', 'Will checking my eligibility affect my credit score?'],
    ['are you a lender, do you lend money', 'Does SwiftLoan.ai lend money directly?'],
    ['what documents do I need', 'What documents will I need?'],
    ['how long till the approval', 'How long does approval and disbursal take?'],
    ['do you take any charges', 'Are there any charges to use SwiftLoan.ai?'],
    ['is my data safe with you', 'Is my personal data safe?'],
    ['I want to delete my account', 'How do I delete my SwiftLoan account and data?'],
    ['my credit score is low', 'What if I have a low credit score?'],
  ])('%s', (asked, expected) => expect(at(asked)).toBe(expected));

  it('says so when nothing matches', () => {
    expect(matchFaq('weather tomorrow Hyderabad', bundles)).toBe(-1);
    expect(matchFaq('', bundles)).toBe(-1);
  });
});
