import { describe, it, expect, afterEach } from 'vitest';
import { readKept, toKept, keptOffersDelayMs, offerRowToKept } from './keptOffers.js';

const raw = (amount: number, lenderName = 'Lender A') => ({
  amount, apr: 18, processingFeeAmount: 500, gstOnProcessingFee: 90, netDisbursalAmount: amount - 590, badgeText: null,
  emiOptions: [{ tenureMonths: 12, monthlyEmi: 4500, totalInterestPayable: 4000, totalRepaymentAmount: amount + 4000, recommended: true }],
  offerCode: 'OFF-1', lenderName, redirectionUrl: 'https://pt.aurix-partner.com/?offer_code=OFF-1',
});

describe('offers kept for a test number (pure rules)', () => {
  afterEach(() => { delete process.env.KEPT_OFFERS_DELAY_MS; });

  it('saves each real offer with the partner it came through', () => {
    const kept = toKept([{ partner: { name: 'Aurix' }, raw: raw(50000) }, { partner: { name: 'Aurix' }, raw: raw(80000, 'Lender B') }]);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatchObject({ partnerName: 'Aurix', raw: { amount: 50000, offerCode: 'OFF-1' } });
  });
  it('does not keep an offer with no amount', () => {
    expect(toKept([{ partner: { name: 'Aurix' }, raw: raw(0) }])).toEqual([]);
  });
  it('reads back what it saved, through JSON', () => {
    const kept = toKept([{ partner: { name: 'Aurix' }, raw: raw(50000) }]);
    expect(readKept(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });
  it('drops anything malformed in storage, never throws', () => {
    expect(readKept(null)).toEqual([]);
    expect(readKept('x')).toEqual([]);
    expect(readKept([{ partnerName: 'Aurix' }, { raw: raw(1) }, { partnerName: 'Aurix', raw: { amount: 'x', emiOptions: [] } }, 5])).toEqual([]);
  });
  it('waits about three seconds by default, and a bad setting falls back to that', () => {
    expect(keptOffersDelayMs()).toBe(3000);
    process.env.KEPT_OFFERS_DELAY_MS = '0';
    expect(keptOffersDelayMs()).toBe(0);
    process.env.KEPT_OFFERS_DELAY_MS = '99999';
    expect(keptOffersDelayMs()).toBe(3000);
    process.env.KEPT_OFFERS_DELAY_MS = 'soon';
    expect(keptOffersDelayMs()).toBe(3000);
  });
});

describe('copying another customer\'s offer onto a test number', () => {
  const row = {
    amount: 50000, apr: 39, processingFeeAmount: 2000, processingFee: 2000, gstOnProcessingFee: 360, netDisbursalAmount: 47640, badgeText: null,
    offerType: 'Organic', roi: 39, offerLikelihood: '', lenderName: 'Some Lender Pvt Ltd', lenderLogoUrl: 'data:image/png;base64,AAAA',
    offerCode: 'OFF-OWNER', redirectionUrl: 'https://pt.aurix-partner.com/?utm_code=UTM-OWNER&offer_code=OFF-OWNER', externalPartnerId: 'bpp-1',
    emiOptions: [{ id: 'e1', offerId: 'o1', tenureMonths: 24, monthlyEmi: 3032, totalInterestPayable: 22768, totalRepaymentAmount: 72768, recommended: true }],
    partner: { name: 'Aurix' },
  };
  it('keeps what the customer saw: lender, amount, rate, fees, EMI options', () => {
    const k = offerRowToKept(row as any);
    expect(k.partnerName).toBe('Aurix');
    expect(k.raw).toMatchObject({ amount: 50000, apr: 39, processingFeeAmount: 2000, gstOnProcessingFee: 360, netDisbursalAmount: 47640, lenderName: 'Some Lender Pvt Ltd', offerType: 'Organic' });
    expect(k.raw.emiOptions).toEqual([{ tenureMonths: 24, monthlyEmi: 3032, totalInterestPayable: 22768, totalRepaymentAmount: 72768, recommended: true }]);
  });
  it('removes everything tied to the owner: the lender link, the offer code, the lender\'s id', () => {
    const k = offerRowToKept(row as any);
    expect(k.raw.redirectionUrl).toBeNull();
    expect(k.raw.offerCode).toBeNull();
    expect(k.raw.externalPartnerId).toBeNull();
    expect(JSON.stringify(k)).not.toContain('OWNER');
  });
  it('works out the net amount when the row has none, and survives storage', () => {
    const k = offerRowToKept({ ...row, netDisbursalAmount: null, processingFeeAmount: null, gstOnProcessingFee: null } as any);
    expect(k.raw.netDisbursalAmount).toBe(48000);
    expect(readKept(JSON.parse(JSON.stringify([k])))).toHaveLength(1);
  });
});
