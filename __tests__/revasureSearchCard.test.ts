import { searchProgress } from '../src/components/RevasureSearchCard';

describe('Revasure search progress bar', () => {
  it('starts a little filled, grows with time and never completes while still searching', () => {
    expect(searchProgress(0)).toBeCloseTo(0.05);
    expect(searchProgress(37_500)).toBeCloseTo(0.5);
    expect(searchProgress(75_000)).toBeCloseTo(0.95);
    expect(searchProgress(300_000)).toBe(0.95);
    expect(searchProgress(NaN)).toBe(0.05);
  });
});
