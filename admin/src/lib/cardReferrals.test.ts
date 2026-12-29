import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CARD_CHANGES, RULES, SWITCHES, TABS, cardChangeConfirm, cardChangesFrom, cardHistory, canChangeCards, cleanMobile, daysLeft, daysLeftText,
  daysLeftUrgent, isSuperAdmin, istDate, istDateTime, liveLines, payoutActions, payoutBody, payoutProblem, reasonText, ruleErrorsFromServer,
  rulesSave, sheetApplyLabel, sheetResult, sheetSummary, sourceText, statusLabel, statusOptions, statusTone, switchConfirm, switchNotices,
  switchSaveBody, tabFromSearch, whereText, type Rules, type SheetResult, type Switches,
} from './cardReferrals';

const NOW = Date.parse('2026-12-28T06:30:00.000Z'); // 12:00 noon India time
const inDays = (d: number) => new Date(NOW + d * 86_400_000).toISOString();

describe('status words', () => {
  it('uses the fallback words when the summary has no labels', () => {
    expect(statusLabel('referral', 'joined')).toBe('Not applied yet');
    expect(statusLabel('referral', 'applied')).toBe('Waiting for card');
    expect(statusLabel('referral', 'approved')).toBe('Approved');
    expect(statusLabel('referral', 'expired')).toBe('Expired');
    expect(statusLabel('referral', 'not_approved')).toBe('Not approved');
    expect(statusLabel('card', 'clicked')).toBe('Opened the card page');
    expect(statusLabel('card', 'applied')).toBe('Applied for the card');
    expect(statusLabel('card', 'issued')).toBe('Card issued');
    expect(statusLabel('card', 'cancelled')).toBe('Card cancelled');
    expect(statusLabel('card', 'declined')).toBe('Not given the card');
    expect(statusLabel('payout', 'requested')).toBe('Requested');
    expect(statusLabel('payout', 'checking')).toBe('Checking');
    expect(statusLabel('payout', 'paid')).toBe('Paid');
    expect(statusLabel('payout', 'rejected')).toBe('Rejected');
  });
  it("the server's labels win, and an empty one falls back", () => {
    const labels = { card: { issued: 'Card in hand', applied: '' } };
    expect(statusLabel('card', 'issued', labels)).toBe('Card in hand');
    expect(statusLabel('card', 'applied', labels)).toBe('Applied for the card');
    expect(statusLabel('referral', 'joined', labels)).toBe('Not applied yet');
  });
  it('an unknown status is shown in words, and nothing is a dash', () => {
    expect(statusLabel('card', 'on_hold')).toBe('On hold');
    expect(statusLabel('card', null)).toBe('—');
  });
  it('colours follow the project rule', () => {
    expect([statusTone('referral', 'approved'), statusTone('card', 'issued'), statusTone('payout', 'paid')]).toEqual(['green', 'green', 'green']);
    expect([statusTone('referral', 'applied'), statusTone('card', 'applied'), statusTone('payout', 'checking')]).toEqual(['blue', 'blue', 'blue']);
    expect([statusTone('referral', 'joined'), statusTone('payout', 'requested')]).toEqual(['amber', 'amber']);
    expect([statusTone('card', 'clicked'), statusTone('referral', 'expired')]).toEqual(['grey', 'grey']);
    expect([statusTone('referral', 'not_approved'), statusTone('card', 'cancelled'), statusTone('card', 'declined'), statusTone('payout', 'rejected')]).toEqual(['red', 'red', 'red', 'red']);
    expect(statusTone('card', 'something_new')).toBe('grey');
    expect(statusTone('payout', undefined)).toBe('grey');
  });
  it('the status filters: payouts open on Waiting, the others on All', () => {
    expect(statusOptions('payout').map((o) => o.value)).toEqual(['waiting', '', 'requested', 'checking', 'paid', 'rejected']);
    expect(statusOptions('referral').map((o) => o.value)).toEqual(['', 'joined', 'applied', 'approved', 'expired', 'not_approved']);
    expect(statusOptions('card', { card: { issued: 'Card in hand' } }).find((o) => o.value === 'issued')?.label).toBe('Card in hand');
  });
});

describe('why a referral was not approved', () => {
  it('says each reason in plain words', () => {
    expect(reasonText('card_cancelled')).toBe("The friend's card was cancelled");
    expect(reasonText('card_declined')).toBe('The friend was not given the card');
    expect(reasonText('had_card_before')).toBe('The friend already had the card');
    expect(reasonText('rule_broken')).toBe('A rule was broken');
    expect(reasonText('admin')).toBe('Changed by an admin');
  });
  it('shows an unknown reason as it is, and nothing for none', () => {
    expect(reasonText('Same device as the referrer')).toBe('Same device as the referrer');
    expect(reasonText(null)).toBeNull();
    expect(reasonText('  ')).toBeNull();
  });
});

describe('days left', () => {
  it('counts whole days for an open referral', () => {
    expect(daysLeftText('joined', inDays(12), NOW)).toBe('12 days left');
    expect(daysLeftText('applied', inDays(2.2), NOW)).toBe('3 days left');
    expect(daysLeftText('applied', inDays(0.5), NOW)).toBe('Last day');
    expect(daysLeftText('joined', inDays(1), NOW)).toBe('Last day');
  });
  it('says when the time is up, and shows nothing for a closed referral or a missing date', () => {
    expect(daysLeftText('joined', inDays(-1), NOW)).toBe('Time is up');
    expect(daysLeftText('approved', inDays(12), NOW)).toBe('—');
    expect(daysLeftText('expired', inDays(-3), NOW)).toBe('—');
    expect(daysLeftText('not_approved', inDays(5), NOW)).toBe('—');
    expect(daysLeftText('joined', null, NOW)).toBe('—');
    expect(daysLeftText('joined', 'not a date', NOW)).toBe('—');
  });
  it('never goes below zero, and the last three days are urgent', () => {
    expect(daysLeft(inDays(-9), NOW)).toBe(0);
    expect(daysLeft(null, NOW)).toBeNull();
    expect(daysLeftUrgent('joined', inDays(3), NOW)).toBe(true);
    expect(daysLeftUrgent('joined', inDays(4), NOW)).toBe(false);
    expect(daysLeftUrgent('approved', inDays(1), NOW)).toBe(false);
  });
});

describe('dates are India time', () => {
  it('a time just before midnight UTC is already the next day in India', () => {
    expect(istDate('2026-12-27T20:00:00.000Z')).toMatch(/^28 Dec 2026$/);
    expect(istDateTime('2026-12-27T20:00:00.000Z')).toMatch(/^28 Dec 2026, 1:30\s?am$/i);
  });
  it('nothing or rubbish is a dash', () => {
    expect(istDate(null)).toBe('—');
    expect(istDateTime('nope')).toBe('—');
  });
});

describe('who may do what', () => {
  it('only a super admin decides payouts, and only the steps the server allows', () => {
    expect(payoutActions('super_admin', ['checking', 'paid', 'rejected'])).toEqual(['checking', 'paid', 'rejected']);
    expect(payoutActions('super_admin', ['paid', 'rejected'])).toEqual(['paid', 'rejected']);
    expect(payoutActions('super_admin', [])).toEqual([]);
    expect(payoutActions('super_admin', null)).toEqual([]);
    expect(payoutActions('super_admin', ['requested', 'something'])).toEqual([]);
    expect(payoutActions('admin', ['checking', 'paid', 'rejected'])).toEqual([]);
    expect(payoutActions('viewer', ['paid'])).toEqual([]);
    expect(payoutActions(undefined, ['paid'])).toEqual([]);
    expect(payoutActions(null, ['paid'])).toEqual([]);
  });
  it('card status by hand: admins and super admins', () => {
    expect([canChangeCards('super_admin'), canChangeCards('admin'), canChangeCards('viewer'), canChangeCards(undefined)]).toEqual([true, true, false, false]);
    expect([isSuperAdmin('super_admin'), isSuperAdmin('admin'), isSuperAdmin(null)]).toEqual([true, false, false]);
  });
  it('paid needs the bank reference, rejected needs the reason', () => {
    expect(payoutProblem('paid', {})).toBe('Enter the bank reference number.');
    expect(payoutProblem('paid', { reference: '   ' })).toBe('Enter the bank reference number.');
    expect(payoutProblem('paid', { reference: 'UTR123' })).toBeNull();
    expect(payoutProblem('rejected', { reason: 'no' })).toBe('Write the reason. The customer will see it.');
    expect(payoutProblem('rejected', { reason: 'The UPI ID is not valid' })).toBeNull();
    expect(payoutProblem('checking', {})).toBeNull();
  });
  it('sends only what each step needs', () => {
    expect(payoutBody('paid', { reference: ' UTR123 ', reason: 'x' })).toEqual({ status: 'paid', reference: 'UTR123' });
    expect(payoutBody('rejected', { reason: ' Wrong UPI ID ', reference: 'x' })).toEqual({ status: 'rejected', reason: 'Wrong UPI ID' });
    expect(payoutBody('checking', { reference: 'x', reason: 'y' })).toEqual({ status: 'checking' });
  });
});

describe('card status by hand', () => {
  it('only offers changes that move forward (the server has the same rule)', () => {
    expect(cardChangesFrom('clicked')).toEqual(['applied', 'issued', 'cancelled', 'declined']);
    expect(cardChangesFrom('applied')).toEqual(['issued', 'cancelled', 'declined']);
    expect(cardChangesFrom('issued')).toEqual(['cancelled']);
    expect(cardChangesFrom('cancelled')).toEqual([]);
    expect(cardChangesFrom('declined')).toEqual(['applied', 'issued']);
    expect(cardChangesFrom(null)).toEqual(CARD_CHANGES);
  });
  it('says what each change does before it is made', () => {
    expect(cardChangeConfirm('issued', true)).toBe("Marking the card as issued approves this friend's referral and adds the reward to the referrer.");
    expect(cardChangeConfirm('issued', false)).toContain('no reward is added');
    expect(cardChangeConfirm('cancelled', true)).toContain('not approved');
    expect(cardChangeConfirm('declined', true)).toContain('not approved');
    expect(cardChangeConfirm('applied', true)).toContain('waiting for the card');
  });
  it('how we know, and where they tapped', () => {
    expect([sourceText('click'), sourceText('sheet'), sourceText('admin'), sourceText(null), sourceText('api')]).toEqual(['Tapped Apply', 'Status sheet', 'Set by an admin', '—', 'api']);
    expect(whereText('app', 'home_banner')).toBe('App · Home banner');
    expect(whereText('website', 'web_card_page')).toBe('Website · Card page');
    expect(whereText('app', null)).toBe('App');
    expect(whereText(null, null)).toBe('—');
    expect(whereText('app', 'new_place')).toBe('App · new place');
  });
  it('reads the stored history newest first and drops rubbish', () => {
    const raw = [{ status: 'clicked', at: '2026-12-01T00:00:00Z', source: 'click' }, 'x', null, { at: 'no status' }, { status: 'issued', at: '2026-12-09T00:00:00Z', source: 'admin', by: 'a@b.c' }];
    expect(cardHistory(raw)).toEqual([
      { status: 'issued', at: '2026-12-09T00:00:00Z', source: 'admin', by: 'a@b.c' },
      { status: 'clicked', at: '2026-12-01T00:00:00Z', source: 'click', by: null },
    ]);
    expect(cardHistory(null)).toEqual([]);
    expect(cardHistory({})).toEqual([]);
  });
});

describe('the status sheet', () => {
  const counts = { rows: 10, change: 3, noChange: 4, unknownPerson: 1, unknownStatus: 1, noNumber: 1, referralsApproved: 2 };
  it('says each row result in words', () => {
    expect(sheetResult('will_change')).toEqual({ text: 'Will change', tone: 'blue' });
    expect(sheetResult('changed')).toEqual({ text: 'Changed', tone: 'green' });
    expect(sheetResult('no_change').text).toBe('No change');
    expect(sheetResult('unknown_person').text).toBe('Person not found');
    expect(sheetResult('unknown_status').text).toBe('Status word not understood');
    expect(sheetResult('no_number').text).toBe('No mobile number');
    expect(sheetResult('odd')).toEqual({ text: 'odd', tone: 'grey' });
  });
  it('the Apply button names the number of changes', () => {
    expect(sheetApplyLabel(counts)).toBe('Apply 3 changes');
    expect(sheetApplyLabel({ ...counts, change: 1 })).toBe('Apply 1 change');
    expect(sheetApplyLabel({ ...counts, change: 0 })).toBe('Nothing to apply');
    expect(sheetApplyLabel(null)).toBe('Nothing to apply');
  });
  it('one sentence for the preview and for the result', () => {
    const preview: SheetResult = { applied: false, counts, rows: [] };
    expect(sheetSummary(preview)).toBe('10 rows read: 3 changes to make. 4 rows with no change, 3 rows skipped.');
    expect(sheetSummary({ ...preview, applied: true })).toBe('3 card statuses changed, 2 referrals approved. 4 rows with no change, 3 rows skipped.');
    expect(sheetSummary({ applied: true, rows: [], counts: { ...counts, change: 1, referralsApproved: 1, noChange: 1 } })).toContain('1 card status changed, 1 referral approved. 1 row with no change');
  });
});

describe('switches and rules are Timings settings', () => {
  const live = { cardOffer: true, cardPopup: true, cardPopupEveryDays: 7, cardReferral: true };
  const all: Switches = { offerEnabled: true, popupEnabled: true, referralEnabled: true, payoutsPaused: false, linkConfigured: true, live };
  const rules: Rules = { rewardPerFriend: 100, friendsPerPayout: 5, friendDays: 30, codeEntryDays: 30 };

  it('a switch is saved as { changes: { key: value } }, the shape the Timings page sends', () => {
    expect(switchSaveBody('card.referralEnabled', false)).toEqual({ changes: { 'card.referralEnabled': false } });
    expect(JSON.stringify(switchSaveBody('card.payoutsPaused', true))).toBe('{"changes":{"card.payoutsPaused":true}}');
  });
  it('the four switches use the four setting keys', () => {
    expect(SWITCHES.map((s) => s.key)).toEqual(['card.offerEnabled', 'card.popupEnabled', 'card.referralEnabled', 'card.payoutsPaused']);
    expect(SWITCHES.map((s) => s.title)).toEqual(['Show the credit card offer', 'Show the pop-up in the app', 'Referral programme', 'Pause reward payouts']);
    expect(RULES.map((r) => r.key)).toEqual(['card.rewardPerFriend', 'card.friendsPerPayout', 'card.friendDays', 'card.codeEntryDays']);
  });
  it('switching the referral programme off says what stays', () => {
    const def = SWITCHES.find((s) => s.field === 'referralEnabled')!;
    expect(switchConfirm(def, false)).toEqual({
      title: 'Switch the referral programme off?',
      message: 'No new friends will be accepted. Friends already in progress still count and rewards already earned are still paid.',
      confirmLabel: 'Switch off',
    });
    expect(switchConfirm(def, true).confirmLabel).toBe('Switch on');
  });
  it('the notices: no partner link (red), referrals on with the offer off (amber)', () => {
    expect(switchNotices(all)).toEqual([]);
    expect(switchNotices(null)).toEqual([]);
    expect(switchNotices({ ...all, linkConfigured: false })).toEqual([{ tone: 'red', text: 'The partner link is not set on the server (CARD_OFFER_URL), so the offer cannot be shown.' }]);
    expect(switchNotices({ ...all, offerEnabled: false })).toEqual([{ tone: 'amber', text: 'Referrals need the card offer to be on.' }]);
    expect(switchNotices({ ...all, offerEnabled: false, referralEnabled: false })).toEqual([]);
    expect(switchNotices({ ...all, linkConfigured: false, offerEnabled: false })).toHaveLength(2);
  });
  it('what customers get comes from `live`, not from the switches', () => {
    const off = liveLines({ ...all, live: { ...live, cardOffer: false, cardPopup: false, cardReferral: false }, payoutsPaused: true });
    expect(off.map((l) => l.on)).toEqual([false, false, false, false]);
    expect(off.map((l) => l.text)).toEqual(['Not showing', 'Not showing', 'Closed', 'Paused']);
    expect(liveLines(all)[1].text).toBe('Showing, again after 7 days');
    expect(liveLines({ ...all, live: { ...live, cardPopupEveryDays: 1 } })[1].text).toBe('Showing, again after 1 day');
  });
  it('only the rules that changed are saved', () => {
    const draft = { rewardPerFriend: '150', friendsPerPayout: '5', friendDays: ' 45 ', codeEntryDays: '30' };
    expect(rulesSave(rules, draft)).toEqual({ changes: { 'card.rewardPerFriend': 150, 'card.friendDays': 45 }, errors: {} });
    expect(rulesSave(rules, { rewardPerFriend: '100', friendsPerPayout: '5', friendDays: '30', codeEntryDays: '30' })).toEqual({ changes: {}, errors: {} });
  });
  it('a value that is not a whole number of 1 or more is refused here', () => {
    const out = rulesSave(rules, { rewardPerFriend: '', friendsPerPayout: '2.5', friendDays: '0', codeEntryDays: 'abc' });
    expect(Object.keys(out.errors).sort()).toEqual(['codeEntryDays', 'friendDays', 'friendsPerPayout', 'rewardPerFriend']);
    expect(out.changes).toEqual({});
  });
  it("the server's per-setting errors land on the right rule", () => {
    expect(ruleErrorsFromServer({ 'card.friendDays': 'At most 365', 'other.key': 'x' })).toEqual({ friendDays: 'At most 365' });
    expect(ruleErrorsFromServer(null)).toEqual({});
  });
});

describe('tabs and small inputs', () => {
  it('the tab is read from ?tab=, and anything else is Referrals', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Referrals', 'Card applications', 'Reward payouts', 'Switched off']);
    expect(tabFromSearch('?tab=payouts')).toBe('payouts');
    expect(tabFromSearch('?tab=applications&x=1')).toBe('applications');
    expect(tabFromSearch('?tab=blocks')).toBe('blocks');
    expect(tabFromSearch('?tab=nope')).toBe('referrals');
    expect(tabFromSearch('')).toBe('referrals');
    expect(tabFromSearch(null)).toBe('referrals');
  });
  it('a mobile number is cleaned to ten digits', () => {
    expect(cleanMobile('+91 98765 43210')).toBe('9876543210');
    expect(cleanMobile('09876543210')).toBe('9876543210');
    expect(cleanMobile('98765-43210')).toBe('9876543210');
    expect(cleanMobile('12345')).toBeNull();
    expect(cleanMobile('1234567890')).toBeNull();
    expect(cleanMobile('')).toBeNull();
  });
});

describe('the page is wired in', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  it('the sidebar has "Card referrals" with an icon from the shared set, for every admin', () => {
    const shell = read('components/Shell.tsx');
    const line = shell.split('\n').find((l) => l.includes("'/card-referrals'")) ?? '';
    expect(line).toContain("label: 'Card referrals'");
    expect(line).toContain("icon: 'cardPlus'");
    expect(line).not.toContain('superAdminOnly');
    expect(read('components/Icon.tsx')).toContain('cardPlus:');
  });
  it('the customer page has the "Card & referrals" tab', () => {
    const page = read('app/(dash)/customers/[id]/page.tsx');
    expect(page).toContain("label: 'Card & referrals'");
    expect(page).toContain('<CustomerCardReferrals');
  });
});
