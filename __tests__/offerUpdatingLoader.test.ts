import { updatingProgress, updatingStep } from '../src/components/OfferUpdatingLoader';

describe('"See my offer" loading card', () => {
  it('moves through its three steps as time passes', () => {
    expect(updatingStep(0)).toBe(0);
    expect(updatingStep(3_999)).toBe(0);
    expect(updatingStep(4_000)).toBe(1);
    expect(updatingStep(13_999)).toBe(1);
    expect(updatingStep(14_000)).toBe(2);
    expect(updatingStep(120_000)).toBe(2);
  });
  it('the bar grows with time and never completes by itself', () => {
    expect(updatingProgress(0)).toBeCloseTo(0.06);
    expect(updatingProgress(12_500)).toBeCloseTo(0.5);
    expect(updatingProgress(600_000)).toBe(0.94);
    expect(updatingProgress(NaN)).toBe(0.06);
  });
});
