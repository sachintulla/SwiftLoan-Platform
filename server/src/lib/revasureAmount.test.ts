import { describe, expect, it } from 'vitest';
import { amountBounds, lenderStepOf, validAmount } from './revasureAmount.js';

// Shapes from Revasure staging's setFrontendContext reply (Dec 2026).
const msg = (headings: string[], cur: number, extra: Record<string, unknown> = {}) => ({
  context: { action: 'on_select', timestamp: '2026-12-12T13:00:00Z' },
  message: { order: { items: [{ id: 'item', xinput: { head: { headings, index: { cur } }, form: { id: 'form-1', url: 'https://lender.example/form/get/offer-update/1' }, ...extra } }] } },
});

describe('lenderStepOf', () => {
  it('"Set Loan Amount" as the current step → the customer chooses an amount', () => {
    const s = lenderStepOf(msg(['Set Loan Amount', 'Know your Customer'], 0), 'cfl.lender.example');
    expect(s).toMatchObject({ needsAmount: true, heading: 'Set Loan Amount', formId: 'form-1' });
  });
  it('already on KYC → no amount step', () => {
    expect(lenderStepOf(msg(['Set Loan Amount', 'Know your Customer'], 1), 'x').needsAmount).toBe(false);
  });
  it('an offline journey (no amount heading) → no amount step', () => {
    expect(lenderStepOf(msg(['JOURNEY_OFFLINE'], 0), 'bfl').needsAmount).toBe(false);
  });
  it('an amount already submitted (form_response) → no amount step', () => {
    expect(lenderStepOf(msg(['Set Loan Amount'], 0, { form_response: { status: 'SUCCESS' } }), 'x').needsAmount).toBe(false);
  });
  it('lenders AryseFin auto-submits for never get our amount screen', () => {
    expect(lenderStepOf(msg(['Set Loan Amount'], 0), 'preprod.credit.ondc.mpokket.aarthiklabs.com').needsAmount).toBe(false);
  });
});

describe('amountBounds / validAmount', () => {
  it('from the catalogue minimum to what the lender first approved', () => {
    expect(amountBounds({ amount: 50000, approvedAmount: 89000, minAmount: 10000 })).toEqual({ min: 10000, max: 89000, step: 1000 });
  });
  it('without a recorded approval, the offer amount is the maximum; a missing minimum becomes 10,000 (or less)', () => {
    expect(amountBounds({ amount: 37000 })).toEqual({ min: 10000, max: 37000, step: 1000 });
    expect(amountBounds({ amount: 8000 })).toEqual({ min: 8000, max: 8000, step: 1000 });
  });
  it('only whole amounts inside the range', () => {
    const b = { min: 10000, max: 89000 };
    expect(validAmount(50000, b)).toBe(true);
    expect(validAmount(9999, b)).toBe(false);
    expect(validAmount(89001, b)).toBe(false);
    expect(validAmount(50000.5, b)).toBe(false);
    expect(validAmount('50000', b)).toBe(false);
  });
});
