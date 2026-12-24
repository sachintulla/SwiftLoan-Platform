import { withReplyLanguage } from '../src/voice/agent';

describe('the reply language travels with every action result', () => {
  it('is added to an ordinary result, and leaves room for Tamil', () => {
    expect(withReplyLanguage('fill_field', { ok: true }, 'English')).toEqual({ ok: true, reply_in: expect.stringMatching(/^English .*Tamil/) });
  });
  it('is not added to the language tools, or when it is unknown, or to a non-object', () => {
    expect(withReplyLanguage('set_language', { ok: true, lang: 'te' }, 'English')).toEqual({ ok: true, lang: 'te' });
    expect(withReplyLanguage('fill_field', { ok: true }, undefined)).toEqual({ ok: true });
    expect(withReplyLanguage('fill_field', 'done', 'Hindi')).toBe('done');
  });
});
