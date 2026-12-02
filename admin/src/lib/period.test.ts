import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeRange } from './period';

afterEach(() => { vi.useRealTimers(); });
const at = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(iso)); };

describe('computeRange uses India days, whatever the browser timezone', () => {
  it('at 2026-12-02T09:00Z (14:30 IST on 2 Dec)', () => {
    at('2026-12-02T09:00:00.000Z');
    expect(computeRange('all')).toEqual({});
    expect(computeRange('today')).toEqual({ from: '2026-12-01T18:30:00.000Z' });
    expect(computeRange('yesterday')).toEqual({ from: '2026-11-30T18:30:00.000Z', to: '2026-12-01T18:29:59.999Z' });
    expect(computeRange('7d')).toEqual({ from: '2026-11-25T18:30:00.000Z' });
    expect(computeRange('30d')).toEqual({ from: '2026-11-02T18:30:00.000Z' });
  });

  it('periods that run up to now have no end, so a refresh picks up new rows', () => {
    at('2026-12-02T09:00:00.000Z');
    for (const p of ['today', '7d', '30d'] as const) expect(computeRange(p).to).toBeUndefined();
  });

  it('late evening UTC is already the next India day', () => {
    at('2026-12-02T20:00:00.000Z'); // 01:30 IST on 3 Dec
    expect(computeRange('today')).toEqual({ from: '2026-12-02T18:30:00.000Z' });
    expect(computeRange('yesterday')).toEqual({ from: '2026-12-01T18:30:00.000Z', to: '2026-12-02T18:29:59.999Z' });
    expect(computeRange('7d')).toEqual({ from: '2026-11-26T18:30:00.000Z' });
  });

  it('exactly India midnight starts the new day', () => {
    at('2026-12-02T18:30:00.000Z');
    expect(computeRange('today').from).toBe('2026-12-02T18:30:00.000Z');
    at('2026-12-02T18:29:59.999Z');
    expect(computeRange('today').from).toBe('2026-12-01T18:30:00.000Z');
  });

  it('custom dates are whole India days, end inclusive (server uses lte)', () => {
    at('2026-12-02T09:00:00.000Z');
    expect(computeRange('custom', '2026-11-20', '2026-11-22')).toEqual({
      from: '2026-11-19T18:30:00.000Z', to: '2026-11-22T18:29:59.999Z',
    });
    expect(computeRange('custom', '2026-11-20', '')).toEqual({ from: '2026-11-19T18:30:00.000Z' });
    expect(computeRange('custom', '', '2026-11-22')).toEqual({ to: '2026-11-22T18:29:59.999Z' });
    expect(computeRange('custom', 'bad', '2026-13-45')).toEqual({});
  });
});
