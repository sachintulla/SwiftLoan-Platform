import { isRevasureLenderUrl, kycNewTabText } from '../src/utils/lenderFrame';

describe('Revasure lender page (KYC opens in a new tab)', () => {
  it("matches AryseFin's one-lender page only", () => {
    expect(isRevasureLenderUrl('http://3.110.17.218:3000/ondc/loanapprovefetch?minAmt=2000&bppId=b&transactionId=t&mobileNumber=9')).toBe(true);
    expect(isRevasureLenderUrl('https://app.arysefin.com/ondc/loanapprovefetch?x=1')).toBe(true);
    expect(isRevasureLenderUrl('https://pt.aurix-partner.com/journey?authtoken=x')).toBe(false);
    expect(isRevasureLenderUrl('http://3.110.17.218:3000/ondc?mobilenumber=9')).toBe(false);
    expect(isRevasureLenderUrl('not a url')).toBe(false);
    expect(isRevasureLenderUrl(null)).toBe(false);
  });
  it('fills in the lender name', () => {
    expect(kycNewTabText("{lender}'s KYC opens in your browser.", 'mPokket')).toBe("mPokket's KYC opens in your browser.");
  });
});

describe('opensInApp', () => {
  const { opensInApp } = require('../src/utils/lenderFrame');
  const staging = 'http://3.110.17.218:3000/ondc/loanapprovefetch?minAmt=2000&bppId=b&transactionId=t&mobileNumber=9';
  it('https always opens in the app', () => {
    expect(opensInApp('https://pt.aurix-partner.com/x', 'ios', false)).toBe(true);
  });
  it('the staging Revasure page opens in the app only in an Android debug build', () => {
    expect(opensInApp(staging, 'android', true)).toBe(true);
    expect(opensInApp(staging, 'android', false)).toBe(false);
    expect(opensInApp(staging, 'ios', true)).toBe(false);
  });
  it('any other http link goes to the browser', () => {
    expect(opensInApp('http://example.com/apply', 'android', true)).toBe(false);
  });
});

describe('revasureRoute (which AryseFin screen is showing)', () => {
  const { revasureRoute } = require('../src/utils/lenderFrame');
  it('the offer summary gets our own review on top', () => {
    expect(revasureRoute('/ondc/loanoffer')).toBe('summary');
    expect(revasureRoute('/ondc/loanoffer/')).toBe('summary');
  });
  it('the entry page, and the amount page while it submits by itself, keep the loading card', () => {
    expect(revasureRoute('/ondc/loanapprovefetch')).toBe('waiting');
    expect(revasureRoute('/ondc/loanapproval')).toBe('waiting');
  });
  it('their own amount form and every later screen are shown as they are', () => {
    expect(revasureRoute('/ondc/loanapproval', true)).toBe('amount_form');
    expect(revasureRoute('/ondc/bankdetails')).toBe('other');
    expect(revasureRoute('/ondc/ondcrejection')).toBe('other');
    expect(revasureRoute(null)).toBe('other');
  });
});

describe('isAutoAmountLender', () => {
  const { isAutoAmountLender } = require('../src/utils/lenderFrame');
  it('lenders whose amount AryseFin sends by itself', () => {
    expect(isAutoAmountLender('preprod.credit.ondc.mpokket.aarthiklabs.com')).toBe(true);
    expect(isAutoAmountLender('preprod.credit.ondc.truefund.aarthiklabs.com')).toBe(true);
    expect(isAutoAmountLender('bfl.lenderbridge.uat.ignosis.ai')).toBe(false);
    expect(isAutoAmountLender('cfl.lenderbridge.uat.ignosis.ai')).toBe(false);
    expect(isAutoAmountLender(null)).toBe(false);
  });
});

describe('amountFailureAction', () => {
  const { amountFailureAction } = require('../src/utils/lenderFrame');
  it('the lender no longer wants an amount → carry on', () => {
    expect(amountFailureAction({ status: 409, payload: { code: 'not_needed' } })).toBe('continue');
  });
  it('the offer is gone → load it again', () => {
    expect(amountFailureAction({ status: 404 })).toBe('refresh');
  });
  it('anything else → try again', () => {
    expect(amountFailureAction({ status: 502, payload: { code: 'lender_refused' } })).toBe('retry');
    expect(amountFailureAction({ status: 409, payload: { code: 'other' } })).toBe('retry');
    expect(amountFailureAction(new TypeError('network'))).toBe('retry');
    expect(amountFailureAction(null)).toBe('retry');
  });
});
