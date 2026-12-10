import { describe, expect, it } from 'vitest';
import { deviceText, exactTime, kindMeta, resultText } from './auditLog';

describe('audit log words', () => {
  it('names the kind, with a fallback', () => {
    expect(kindMeta('deleted').label).toBe('Deleted');
    expect(kindMeta('deleted').tone).toBe('red');
    expect(kindMeta(null).label).toBe('Action');
  });
  it('reads the device from the user agent', () => {
    expect(deviceText('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome on macOS');
    expect(deviceText('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge on Windows');
    expect(deviceText('node')).toBe('Script');
    expect(deviceText('')).toBe('Unknown device');
  });
  it('says whether it worked', () => {
    expect(resultText(200)).toEqual({ ok: true, text: 'Done' });
    expect(resultText(403)).toEqual({ ok: false, text: 'Failed (403)' });
  });
  it('gives the exact India time', () => {
    expect(exactTime('2026-12-10T07:01:05.000Z')).toMatch(/10 Dec 2026.*12:31:05/i);
  });
});
