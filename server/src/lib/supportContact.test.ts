import { describe, it, expect } from 'vitest';
import { parseSupportPhone, supportPhone } from './supportContact.js';

describe('support phone', () => {
  it('reads an Indian number however it is spaced', () => {
    for (const raw of ['+91 80654 81266', '+918065481266', '91-80654-81266', ' +91 8065481266 ']) {
      expect(parseSupportPhone(raw)).toEqual({ display: '+91 80654 81266', tel: '+918065481266' });
    }
  });
  it('keeps another kind of number as typed, with a dial-able form', () => {
    expect(parseSupportPhone('1800 123 4567')).toEqual({ display: '1800 123 4567', tel: '18001234567' });
  });
  it('is null for nothing, for letters, and for something too short or too long', () => {
    for (const bad of ['', '   ', undefined, null, '1800-SWIFT-LOAN', '12345', '+91 80654 81266 99999']) expect(parseSupportPhone(bad)).toBeNull();
  });
  it('comes from SUPPORT_PHONE only, with or without quotes; unset = none', () => {
    expect(supportPhone({ SUPPORT_PHONE: '"+91 80654 81266"' })?.tel).toBe('+918065481266');
    expect(supportPhone({})).toBeNull();
  });
});
