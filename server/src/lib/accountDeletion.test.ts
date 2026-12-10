import { describe, it, expect } from 'vitest';
import { parseDeletionFeedback, DETAILS_MAX } from './accountDeletion.js';

describe('parseDeletionFeedback', () => {
  it('website must give a reason', () => {
    expect(parseDeletionFeedback({ source: 'website' }).ok).toBe(false);
    expect(parseDeletionFeedback({ source: 'website', reason: '  ' }).ok).toBe(false);
  });

  it('shipped app builds (no body) still delete, with no feedback', () => {
    expect(parseDeletionFeedback(undefined)).toEqual({ ok: true, value: null });
    expect(parseDeletionFeedback({})).toEqual({ ok: true, value: null });
  });

  it('accepts a known reason and normalises details', () => {
    expect(parseDeletionFeedback({ source: 'website', reason: 'privacy', details: '  too   many\nmessages ' })).toEqual({
      ok: true,
      value: { reasonCode: 'privacy', details: 'too many messages', source: 'website' },
    });
    expect(parseDeletionFeedback({ source: 'website', reason: 'privacy' })).toMatchObject({ ok: true, value: { details: null } });
  });

  it('rejects an unknown reason', () => {
    expect(parseDeletionFeedback({ source: 'website', reason: 'because' }).ok).toBe(false);
  });

  it('"other" needs a few words, and details are length-capped', () => {
    expect(parseDeletionFeedback({ source: 'website', reason: 'other' }).ok).toBe(false);
    expect(parseDeletionFeedback({ source: 'website', reason: 'other', details: 'hi' }).ok).toBe(false);
    expect(parseDeletionFeedback({ source: 'website', reason: 'other', details: 'moving abroad' }).ok).toBe(true);
    expect(parseDeletionFeedback({ source: 'website', reason: 'privacy', details: 'x'.repeat(DETAILS_MAX + 1) }).ok).toBe(false);
  });

  it('a non-website source is treated as the app', () => {
    expect(parseDeletionFeedback({ source: 'hacker', reason: 'privacy' })).toMatchObject({ ok: true, value: { source: 'app' } });
  });
});

import { deletionBlock } from './accountDeletion.js';

describe('deletionBlock (no self-deletion once money is involved)', () => {
  const none = { loans: [], lenderApplications: [], yubiReferrals: [] };
  it('allows early stages', () => {
    expect(deletionBlock(none)).toBeNull();
    expect(deletionBlock({ ...none, lenderApplications: [{ status: 'handoff' }, { status: 'under_review' }, { status: 'rejected' }] })).toBeNull();
    expect(deletionBlock({ ...none, yubiReferrals: [{ lastStatus: 'NEW_APPLICATION' }, { lastStatus: 'OFFER_GENERATED' }, { lastStatus: null }] })).toBeNull();
    expect(deletionBlock({ ...none, loans: [{ status: 'closed' }] })).toBeNull();
  });
  it('blocks a disbursed loan (Aurix side or Yubi)', () => {
    expect(deletionBlock({ ...none, lenderApplications: [{ status: 'disbursed' }] })).toBe('disbursed');
    expect(deletionBlock({ ...none, yubiReferrals: [{ lastStatus: 'DISBURSED' }] })).toBe('disbursed');
  });
  it('blocks the agreement stage (approved, sanction, signing, signed, ready to pay out)', () => {
    expect(deletionBlock({ ...none, lenderApplications: [{ status: 'approved' }] })).toBe('agreement');
    for (const s of ['APPLICATION_SANCTIONED', 'SANCTION_GENERATED', 'SIGNING_INITIATED', 'AGREEMENT_SIGNED', 'READY_FOR_DISBURSEMENT']) {
      expect(deletionBlock({ ...none, yubiReferrals: [{ lastStatus: s }] })).toBe('agreement');
    }
  });
  it('blocks a loan that is not closed', () => {
    expect(deletionBlock({ ...none, loans: [{ status: 'active' }] })).toBe('loan');
    expect(deletionBlock({ ...none, loans: [{ status: 'defaulted' }] })).toBe('loan');
  });
});
