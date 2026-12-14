import { describe, expect, it } from 'vitest';
import { annualRate, lendersSearched, parseRevasureOffers, revasureApplyUrl, tenureInMonths } from './revasureOffers.js';

// Shapes copied from Revasure staging's getFirstPageData reply (Dec 2026); names and numbers made up.
const tag = (code: string, value: string) => ({ descriptor: { code }, value });
const onSearch = (bpp: string, minAmount: string) => ({
  context: { action: 'on_search', bpp_id: bpp, transaction_id: 'txn-1' },
  message: { catalog: { providers: [{ items: [{ tags: [{ descriptor: { code: 'GENERAL_INFO' }, list: [tag('MIN_LOAN_AMOUNT', minAmount)] }] }] }] } },
});
const onSelect = (bpp: string, name: string, o: { principal: string; rate: string; term: string; emi: string; fee?: string; net?: string; total: string; interest: string; apr?: string; installments?: string }) => ({
  context: { action: 'on_select', bpp_id: bpp, transaction_id: 'txn-1' },
  message: {
    order: {
      provider: { descriptor: { name, images: [{ url: `https://${bpp}/logo.png` }] } },
      items: [{
        id: `item-${bpp}`,
        price: { currency: 'INR', value: o.total },
        tags: [{
          descriptor: { code: 'LOAN_INFO' },
          list: [
            tag('INTEREST_RATE', o.rate), tag('TERM', o.term), tag('INSTALLMENT_AMOUNT', o.emi),
            tag('ANNUAL_PERCENTAGE_RATE', o.apr ?? ''), tag('NUMBER_OF_INSTALLMENTS_OF_REPAYMENT', o.installments ?? ''),
            tag('KFS_LINK', 'https://lender.example/kfs'), tag('TNC_LINK', 'not a link'), tag('FORECLOSURE_FEE', '2'), tag('DELAY_PENALTY_FEE', '2% (p.m.)'),
          ],
        }],
      }],
      quote: {
        price: { value: o.total },
        breakup: [
          { title: 'PRINCIPAL', price: { value: o.principal } },
          { title: 'INTEREST', price: { value: o.interest } },
          ...(o.fee ? [{ title: 'PROCESSING_FEE', price: { value: o.fee } }] : []),
          ...(o.net ? [{ title: 'NET_DISBURSED_AMOUNT', price: { value: o.net } }] : []),
        ],
      },
    },
  },
});

const reply = [
  onSearch('bank-a', '10000'),
  onSearch('bank-b', '5000'),
  onSearch('bank-c', '2000'),
  onSelect('bank-a', 'Bank A Finance', { principal: '88000.0', rate: '13.0%', term: '6 Months', emi: '15228', fee: '4153.60', net: '83846.4', total: '95521.6', interest: '3368.0', apr: '30.13%', installments: '6' }),
  onSelect('bank-b', 'Quick Credit', { principal: '37000', rate: '1% per day', term: '30 days', emi: '48100', total: '50283', interest: '11100' }),
  // a lender repeats its answer: the later one wins
  onSelect('bank-c', 'Repeat Lender', { principal: '40000', rate: '24%', term: '12 months', emi: '4000', total: '48000', interest: '8000' }),
  onSelect('bank-c', 'Repeat Lender', { principal: '50000', rate: '24%', term: '12 months', emi: '4728', total: '58948', interest: '8948' }),
  // ignored: an error, a zero amount
  { error: { message: 'timeout' }, context: { action: 'on_select', bpp_id: 'bank-d' } },
  onSelect('bank-e', 'Zero Lender', { principal: '0', rate: '10%', term: '6 months', emi: '0', total: '0', interest: '0' }),
];

describe('parseRevasureOffers', () => {
  const offers = parseRevasureOffers(reply);

  it('one offer per lender, sorted by yearly rate, errors and zero amounts left out', () => {
    expect(offers.map((o) => o.lenderName)).toEqual(['Bank A Finance', 'Repeat Lender', 'Quick Credit']);
  });

  it('reads amount, rate, APR, tenure, EMI, fee, net payout and totals from the quote', () => {
    expect(offers[0]).toMatchObject({
      bppId: 'bank-a', transactionId: 'txn-1', itemId: 'item-bank-a', logoUrl: 'https://bank-a/logo.png',
      amount: 88000, interestRatePa: 13, interestRateText: '13.0%', apr: 30.13, tenureMonths: 6, installments: 6,
      emi: 15228, processingFee: 4154, netDisbursal: 83846, totalInterest: 3368, totalRepayment: 95522,
      kfsUrl: 'https://lender.example/kfs', termsUrl: null, minAmount: 10000, foreclosureFee: '2', latePaymentFee: '2% (p.m.)',
    });
  });

  it('the latest answer of a repeating lender wins', () => {
    expect(offers.find((o) => o.bppId === 'bank-c')).toMatchObject({ amount: 50000, emi: 4728 });
  });

  it('a per-day rate becomes yearly; days become at least one month; missing fee/net are worked out', () => {
    expect(offers.find((o) => o.bppId === 'bank-b')).toMatchObject({ interestRatePa: 365, tenureMonths: 1, processingFee: 0, netDisbursal: 37000, apr: null });
  });

  it('anything that is not a list of messages gives no offers', () => {
    expect(parseRevasureOffers(null)).toEqual([]);
    expect(parseRevasureOffers({ status: false })).toEqual([]);
  });

  it('counts the lenders that answered the search', () => {
    expect(lendersSearched(reply)).toBe(3);
    expect(lendersSearched('x')).toBe(0);
  });
});

describe('rate and tenure helpers', () => {
  it.each([
    ['13.0%', 13], ['2% (p.m.)', 24], ['1% per day', 365], ['18 % p.a.', 18], [null, null], ['n/a', null],
  ])('annualRate(%s) = %s', (text, want) => expect(annualRate(text as string | null)).toBe(want));

  it.each([
    ['6 Months', null, 6], ['12 months', null, 12], ['30 days', null, 1], ['45 days', null, 2], ['2 years', null, 24], [null, 9, 9], [null, null, 1],
  ])('tenureInMonths(%s, %s) = %s', (text, inst, want) => expect(tenureInMonths(text as string | null, inst as number | null)).toBe(want));
});

describe('revasureApplyUrl', () => {
  it("builds AryseFin's one-lender page on the origin of the offer_url", () => {
    const url = revasureApplyUrl('http://3.110.17.218:3000/ondc?mobilenumber=9876543210', { bppId: 'bank-a', transactionId: 'txn-1', minAmount: 10000 }, '9876543210');
    expect(url).toBe('http://3.110.17.218:3000/ondc/loanapprovefetch?minAmt=10000&bppId=bank-a&transactionId=txn-1&mobileNumber=9876543210');
  });

  it('a broken offer_url gives no link', () => {
    expect(revasureApplyUrl('not a url', { bppId: 'b', transactionId: 't', minAmount: 0 }, '9')).toBeNull();
  });
});

describe('revasureFirst', () => {
  it('puts Revasure offers first and keeps each group in its order', async () => {
    const { revasureFirst } = await import('./revasureOffers.js');
    const list = [
      { id: 'a1', offerType: null }, { id: 'r1', offerType: 'revasure_ondc' }, { id: 'a2', offerType: 'PreApproved' }, { id: 'r2', offerType: 'revasure_ondc' },
    ];
    expect(revasureFirst(list).map((o) => o.id)).toEqual(['r1', 'r2', 'a1', 'a2']);
    expect(revasureFirst([])).toEqual([]);
  });
});
