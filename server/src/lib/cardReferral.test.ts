import { describe, expect, it } from 'vitest';
import {
  cardLink, cardStatusFromText, cardStatusMoves, codeRefusal, friendLabel, normalizeCode, parseStatusSheet, payoutNext, payoutRefusal,
  progress, referralAfterCard, tenDigits, validUpi,
} from './cardReferral.js';

const now = new Date('2026-12-28T06:00:00Z');
const later = new Date('2027-01-20T06:00:00Z');
const past = new Date('2026-12-01T06:00:00Z');
const rules = { rewardPerFriend: 100, friendsPerPayout: 5 };

describe('codes and names', () => {
  it('tidies a typed code and refuses nonsense', () => {
    expect(normalizeCode(' swift-7k4q ')).toBe('SWIFT7K4Q');
    expect(normalizeCode('ab')).toBeNull();
    expect(normalizeCode('A'.repeat(13))).toBeNull();
    expect(normalizeCode(123)).toBeNull();
  });
  it('shows a friend as first name + initial, never more', () => {
    expect(friendLabel({ fullName: 'RAVI KUMAR' })).toBe('Ravi K.');
    expect(friendLabel({ firstName: 'sneha', lastName: 'patel' })).toBe('Sneha P.');
    expect(friendLabel({ fullName: 'Arjun' })).toBe('Arjun');
    expect(friendLabel({})).toBe('Your friend');
  });
});

describe('who may join with a code', () => {
  const ok = { programmeOn: true, codeOwnerId: 'owner', userId: 'me', alreadyReferred: false, ownerBlocked: false, accountAgeDays: 2, codeEntryDays: 30, cardStatus: null, ownerReferredByUser: false } as const;
  it('accepts a new user with a real code', () => expect(codeRefusal(ok)).toBeNull());
  it('refuses each broken rule', () => {
    expect(codeRefusal({ ...ok, programmeOn: false })).toBe('programme_off');
    expect(codeRefusal({ ...ok, codeOwnerId: null })).toBe('invalid_code');
    expect(codeRefusal({ ...ok, codeOwnerId: 'me' })).toBe('own_code');
    expect(codeRefusal({ ...ok, alreadyReferred: true })).toBe('already_referred');
    expect(codeRefusal({ ...ok, ownerBlocked: true })).toBe('referrer_blocked');
    expect(codeRefusal({ ...ok, ownerReferredByUser: true })).toBe('mutual');
    expect(codeRefusal({ ...ok, accountAgeDays: 31 })).toBe('account_too_old');
    expect(codeRefusal({ ...ok, cardStatus: 'issued' })).toBe('already_has_card');
    expect(codeRefusal({ ...ok, cardStatus: 'applied' })).toBe('already_has_card');
  });
  it('lets someone who only opened the card page still add a code', () => {
    expect(codeRefusal({ ...ok, cardStatus: 'clicked' })).toBeNull();
    expect(codeRefusal({ ...ok, cardStatus: 'declined' })).toBeNull();
  });
});

describe('a referral follows the friend\'s card', () => {
  const open = { status: 'applied' as const, paid: false, expiresAt: later };
  it('is approved only when the card is issued', () => {
    expect(referralAfterCard(open, 'issued', rules, now)).toEqual({ status: 'approved', reason: null, rewardAmount: 100, stamp: 'approvedAt' });
    expect(referralAfterCard({ ...open, status: 'joined' }, 'issued', rules, now)?.status).toBe('approved');
    expect(referralAfterCard({ ...open, status: 'joined' }, 'applied', rules, now)).toEqual({ status: 'applied', stamp: 'appliedAt' });
    expect(referralAfterCard(open, 'applied', rules, now)).toBeNull();
    expect(referralAfterCard(open, 'clicked', rules, now)).toBeNull();
  });
  it('expires instead of approving after the deadline', () => {
    expect(referralAfterCard({ ...open, expiresAt: past }, 'issued', rules, now)?.status).toBe('expired');
  });
  it('never re-opens a closed referral', () => {
    for (const status of ['approved', 'expired', 'not_approved'] as const) expect(referralAfterCard({ ...open, status }, 'issued', rules, now)).toBeNull();
  });
  it('closes it when the card is declined or cancelled', () => {
    expect(referralAfterCard(open, 'declined', rules, now)).toMatchObject({ status: 'not_approved', reason: 'card_declined' });
    expect(referralAfterCard(open, 'cancelled', rules, now)).toMatchObject({ status: 'not_approved', reason: 'card_cancelled' });
  });
  it('takes an unpaid reward back on cancel, but never a paid one', () => {
    expect(referralAfterCard({ status: 'approved', paid: false, expiresAt: later }, 'cancelled', rules, now)).toMatchObject({ status: 'not_approved', rewardAmount: 0 });
    expect(referralAfterCard({ status: 'approved', paid: true, expiresAt: later }, 'cancelled', rules, now)).toBeNull();
  });
});

describe('progress toward a payout', () => {
  it('counts friends and rupees', () => {
    expect(progress([], rules)).toMatchObject({ approvedUnpaid: 0, towardNext: 0, friendsToGo: 5, earned: 0, nextPayout: 0, ready: false });
    expect(progress([100], rules)).toMatchObject({ towardNext: 1, friendsToGo: 4, earned: 100, ready: false });
    expect(progress([100, 100, 100, 100], rules)).toMatchObject({ towardNext: 4, friendsToGo: 1, earned: 400, nextPayout: 0, ready: false });
  });
  it('is ready at five, and pays five at a time', () => {
    expect(progress([100, 100, 100, 100, 100], rules)).toMatchObject({ towardNext: 5, friendsToGo: 0, earned: 500, nextPayout: 500, ready: true });
    expect(progress(Array(7).fill(100), rules)).toMatchObject({ approvedUnpaid: 7, towardNext: 5, earned: 700, nextPayout: 500, ready: true });
  });
  it('uses the reward each friend was approved at', () => {
    expect(progress([100, 100, 150, 150, 150], rules).nextPayout).toBe(650);
  });
});

describe('asking for a payout', () => {
  const ok = { blocked: false, paused: false, ready: true, hasOpenRequest: false, upiId: 'ravi@okhdfcbank' };
  it('allows it when everything is in order', () => expect(payoutRefusal(ok)).toBeNull());
  it('refuses in a fixed order', () => {
    expect(payoutRefusal({ ...ok, blocked: true, paused: true })).toBe('blocked');
    expect(payoutRefusal({ ...ok, paused: true })).toBe('paused');
    expect(payoutRefusal({ ...ok, hasOpenRequest: true })).toBe('open_request');
    expect(payoutRefusal({ ...ok, ready: false })).toBe('not_enough_friends');
    expect(payoutRefusal({ ...ok, upiId: 'ravi' })).toBe('bad_upi');
  });
  it('knows a UPI ID from other text', () => {
    for (const good of ['ravi@upi', 'ravi.kumar-1@okhdfcbank', '9876543210@ybl']) expect(validUpi(good)).toBe(true);
    for (const bad of ['', 'ravi', 'ravi@', '@upi', 'ra vi@upi', 'r@upi', 'ravi@1bank', 'ravi@upi@x']) expect(validUpi(bad)).toBe(false);
  });
  it('lets an admin move a payout only forward', () => {
    expect(payoutNext('requested')).toEqual(['checking', 'paid', 'rejected']);
    expect(payoutNext('checking')).toEqual(['paid', 'rejected']);
    expect(payoutNext('paid')).toEqual([]);
    expect(payoutNext('rejected')).toEqual([]);
  });
});

describe('the partner\'s status sheet', () => {
  it('reads status words', () => {
    expect(cardStatusFromText('Card Issued')).toBe('issued');
    expect(cardStatusFromText('ACTIVATED')).toBe('issued');
    expect(cardStatusFromText('VKYC_PENDING')).toBe('applied');
    expect(cardStatusFromText('FD pending')).toBe('applied');
    expect(cardStatusFromText('Application rejected')).toBe('declined');
    expect(cardStatusFromText('Card closed')).toBe('cancelled');
    expect(cardStatusFromText('')).toBeNull();
    expect(cardStatusFromText('???')).toBeNull();
  });
  it('reads numbers in any usual form', () => {
    expect(tenDigits('+91 98765 43210')).toBe('9876543210');
    expect(tenDigits('09876543210')).toBe('9876543210');
    expect(tenDigits('12345')).toBeNull();
    expect(tenDigits('1234567890')).toBeNull();
  });
  it('parses a sheet with any column order and separators', () => {
    const { rows, error } = parseStatusSheet('Name,Mobile Number,Application Status\n"Kumar, Ravi",+91 9876543210,Card Issued\nSneha;9123456780;VKYC pending\nX,123,Issued\nY,9000000001,banana\n');
    expect(error).toBeNull();
    expect(rows.map((r) => [r.phone, r.status])).toEqual([['9876543210', 'issued'], ['9123456780', 'applied'], [null, 'issued'], ['9000000001', null]]);
    expect(rows[0].line).toBe(2);
  });
  it('says what is missing', () => {
    expect(parseStatusSheet('only one line').error).toMatch(/heading row/);
    expect(parseStatusSheet('name,mobile\na,9876543210').error).toMatch(/status/);
    expect(parseStatusSheet('name,status\na,issued').error).toMatch(/mobile/);
  });
  it('matches by our click ID when the sheet carries it', () => {
    const { rows } = parseStatusSheet('click id,status\nabc123,issued');
    expect(rows[0]).toMatchObject({ clickId: 'abc123', phone: null, status: 'issued' });
  });
});

describe('card status only moves forward', () => {
  it('follows the journey', () => {
    expect(cardStatusMoves('clicked', 'applied')).toBe(true);
    expect(cardStatusMoves('applied', 'issued')).toBe(true);
    expect(cardStatusMoves('issued', 'cancelled')).toBe(true);
    expect(cardStatusMoves('issued', 'applied')).toBe(false);
    expect(cardStatusMoves('issued', 'issued')).toBe(false);
    expect(cardStatusMoves('cancelled', 'issued')).toBe(false);
    expect(cardStatusMoves('declined', 'issued')).toBe(true);
    expect(cardStatusMoves('issued', 'declined')).toBe(false);
  });
});

describe('the partner link', () => {
  it('adds our click ID only when a parameter name is set', () => {
    expect(cardLink('https://x.test/apply/?a=1', 'abc', null)).toBe('https://x.test/apply/?a=1');
    expect(cardLink('https://x.test/apply/?a=1', 'abc', 'sub_id')).toBe('https://x.test/apply/?a=1&sub_id=abc');
    expect(cardLink('https://x.test/apply/', null, 'sub_id')).toBe('https://x.test/apply/');
    expect(cardLink('not a url', 'abc', 'sub_id')).toBe('not a url');
  });
});
