import { describe, it, expect } from 'vitest';
import {
  loanDetailsText, hasLoanDetails, campaignSourceText, linkSentText, stageWhenSentNote, matchedByText, followUpDisabledReason,
  sentByLabel, platformLabel, channelLabel, type InstallContext, type InstallRow,
} from './installs';

const ctx = (over: Partial<InstallContext> = {}): InstallContext => ({
  name: 'Asha', phone: '9876543210', amountRupees: 500000, product: 'Personal Loan', stageWhenSent: 'app_installed', sentVia: 'whatsapp',
  sentAt: '2026-10-27T05:00:00.000Z', sentBy: { type: 'admin', label: 'Priya' }, origin: 'install_link', ...over,
});

describe('row wording', () => {
  it('describes the loan details', () => {
    expect(loanDetailsText(ctx())).toBe('Asked for ₹5,00,000 Personal Loan');
    expect(loanDetailsText(ctx({ product: null }))).toBe('Asked for ₹5,00,000');
    expect(loanDetailsText(ctx({ amountRupees: null }))).toBe('Interested in Personal Loan');
    expect(loanDetailsText(ctx({ amountRupees: null, product: null }))).toBe('No details were sent');
    expect(loanDetailsText(null)).toBe('No details were sent');
    expect(hasLoanDetails(ctx())).toBe(true);
    expect(hasLoanDetails(null)).toBe(false);
  });
  it('says who sent the link and how', () => {
    expect(linkSentText(ctx())).toEqual({ text: 'WhatsApp by Priya', recorded: true });
    expect(linkSentText(ctx({ sentVia: null }))).toEqual({ text: 'Sent by Priya', recorded: true });
    expect(linkSentText(ctx({ sentVia: 'sms', sentBy: { type: 'reminder', label: 'Automatic install reminder' } })))
      .toEqual({ text: 'SMS from Automatic install reminder', recorded: true });
    expect(linkSentText(ctx({ sentVia: null, sentBy: { type: 'campaign', label: 'Campaign diwali' } })))
      .toEqual({ text: 'Campaign diwali', recorded: true });
  });
  it('says the source is not recorded when it is not', () => {
    expect(linkSentText(null)).toEqual({ text: 'Link source not recorded', recorded: false });
    expect(linkSentText(ctx({ sentVia: null, sentBy: { type: 'unknown', label: 'x' } }))).toEqual({ text: 'Link source not recorded', recorded: false });
    expect(linkSentText(ctx({ sentBy: { type: 'organic', label: 'x' } })).recorded).toBe(false);
  });
  it('notes the stage when it has moved on, and not otherwise', () => {
    const name = (k: string) => (k === 'app_installed' ? 'App installed' : k);
    expect(stageWhenSentNote(ctx(), 'kyc_started', name)).toBe('Was at App installed when sent');
    expect(stageWhenSentNote(ctx(), 'app_installed', name)).toBeNull();
    expect(stageWhenSentNote(ctx({ stageWhenSent: null }), 'kyc_started', name)).toBeNull();
    expect(stageWhenSentNote(null, 'kyc_started', name)).toBeNull();
    expect(stageWhenSentNote(ctx(), null, name)).toBeNull();
  });
  it('explains the match in plain words', () => {
    expect(matchedByText('play_referrer', true)).toMatch(/Google Play/);
    expect(matchedByText('clipboard', true)).toMatch(/iPhone/);
    expect(matchedByText('ip_window', true)).toMatch(/^Probable match only/);
    expect(matchedByText(null, true)).toMatch(/signed in/);
    expect(matchedByText(null, false)).toBe('Not matched to a link or a customer');
  });
  it('labels senders, platforms and channels', () => {
    expect(sentByLabel('lender_reminder')).toBe('Lender reminder');
    expect(sentByLabel('mystery')).toBe('Not recorded');
    expect(platformLabel('ios')).toBe('iPhone');
    expect(platformLabel('android')).toBe('Android');
    expect(platformLabel('')).toBe('Unknown');
    expect(channelLabel('sms')).toBe('SMS');
    expect(channelLabel(null)).toBe('');
  });
});

describe('followUpDisabledReason', () => {
  const row = (customer: InstallRow['customer'], confidence: InstallRow['confidence'] = 'confirmed') => ({ customer, confidence });
  const c = (over: Partial<NonNullable<InstallRow['customer']>> = {}) => ({ id: 'c1', userId: 'u1', name: 'Asha', phone: '9876543210', stage: 'app_installed', stageLabel: 'App installed', ...over });
  it('is null for a confirmed customer with a phone mid journey', () => expect(followUpDisabledReason(row(c()))).toBeNull());
  it('says when there is no customer', () => expect(followUpDisabledReason(row(null))).toBe('Not matched to a customer'));
  it('refuses a probable match', () => {
    expect(followUpDisabledReason(row(c(), 'probable'))).toBe('Probable match only. Confirm the customer before messaging.');
  });
  it('says when there is no phone number', () => expect(followUpDisabledReason(row(c({ phone: null })))).toBe('No phone number'));
  it('says when the journey is finished', () => {
    for (const stage of ['disbursed', 'rejected', 'lost']) expect(followUpDisabledReason(row(c({ stage })))).toBe('Finished the journey');
  });
  it('checks the customer before the confidence', () => {
    expect(followUpDisabledReason(row(null, 'probable'))).toBe('Not matched to a customer');
  });
});

describe('campaignSourceText (installs from an ad)', () => {
  it('names the ad when the install carried no loan details', () => {
    expect(campaignSourceText(ctx({ name: null, amountRupees: null, product: null, sentBy: { type: 'campaign', label: 'Instagram ads' }, origin: 'campaign' }))).toBe('From Instagram ads');
  });
  it('says nothing for other installs, or when loan details exist', () => {
    expect(campaignSourceText(null)).toBeNull();
    expect(campaignSourceText(ctx({ sentBy: { type: 'organic', label: '' } }))).toBeNull();
    expect(campaignSourceText(ctx({ amountRupees: 200000, sentBy: { type: 'campaign', label: 'Campaign x' } }))).toBeNull();
  });
});
