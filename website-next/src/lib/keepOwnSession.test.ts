// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { keepOwnSessionOnClear } from './keepOwnSession';
import { loadPanHandoff, savePanHandoff } from './panPrefill';

describe('a third-party sessionStorage.clear()', () => {
  it('keeps what the visitor gave us, removes the rest, and leaves localStorage.clear() alone', () => {
    keepOwnSessionOnClear();
    keepOwnSessionOnClear();
    savePanHandoff({ panMasked: 'XXXXXX111A', prefill: { firstName: 'RAVI' }, aadhaarLinked: null });
    sessionStorage.setItem('sl_apply_state', '{"applicationId":"a1"}');
    sessionStorage.setItem('upshotSession', '1');
    localStorage.setItem('sl_lang', 'hi');
    sessionStorage.clear();
    expect(loadPanHandoff()?.prefill.firstName).toBe('RAVI');
    expect(sessionStorage.getItem('sl_apply_state')).toContain('a1');
    expect(sessionStorage.getItem('upshotSession')).toBeNull();
    localStorage.clear();
    expect(localStorage.length).toBe(0);
    sessionStorage.removeItem('sl_apply_state');
    expect(sessionStorage.getItem('sl_apply_state')).toBeNull();
  });
});
