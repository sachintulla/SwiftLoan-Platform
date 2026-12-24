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

describe('bank details shown in our own form', () => {
  const { isRevasureBankPath, tidyBankDetails, bankDetailErrors, bankFillScript } = require('../src/utils/lenderFrame');
  const good = { name: '  Asha   Rao ', type: 'Saving', ifsc: 'hdfc 0001234', account: '0012 3456 789' };

  it('knows their bank-details screen by its path', () => {
    expect(isRevasureBankPath('/ondc/bankdetails')).toBe(true);
    expect(isRevasureBankPath('/ondc/bankdetails/')).toBe(true);
    expect(isRevasureBankPath('/ondc/loanoffer')).toBe(false);
    expect(isRevasureBankPath(null)).toBe(false);
  });

  it('tidies what is typed: single spaces, IFSC in capitals, digits only (leading zeros kept)', () => {
    expect(tidyBankDetails(good)).toEqual({ name: 'Asha Rao', type: 'Saving', ifsc: 'HDFC0001234', account: '00123456789' });
  });

  it('accepts details their page accepts', () => {
    expect(bankDetailErrors(good)).toEqual([]);
    expect(bankDetailErrors({ ...good, type: 'Current', account: '123456789012345678' })).toEqual([]);
  });

  it('names each wrong field, by their page\'s own rules', () => {
    expect(bankDetailErrors({ name: 'A', type: '', ifsc: 'HDFC1001234', account: '12345678' })).toEqual(['name', 'type', 'ifsc', 'account']);
    expect(bankDetailErrors({ ...good, ifsc: 'HDF00012345' })).toEqual(['ifsc']);
    expect(bankDetailErrors({ ...good, account: '1234567890123456789' })).toEqual(['account']);
    expect(bankDetailErrors({ ...good, type: 'Savings' })).toEqual(['type']);
  });

  it('the fill script carries the tidied values and targets their fields', () => {
    const js = bankFillScript(good);
    expect(js).toContain('"name":"Asha Rao"');
    expect(js).toContain('"ifsc":"HDFC0001234"');
    expect(js).toContain('"account":"00123456789"');
    for (const id of ["getElementById('accountname')", "getElementById('IFSC')", "getElementById('accountNumber')", 'input[name="accountType"]', "'BANK_FILLED'"]) expect(js).toContain(id);
  });

  it('a name with quotes or script text cannot break out of the script', () => {
    const js = bankFillScript({ ...good, name: 'A"; alert(1); //</script>' });
    expect(js).toContain(JSON.stringify('A"; alert(1); //</script>'));
    // Still one valid script (compiled, not run).
    expect(() => new (require('vm').Script)(js)).not.toThrow();
  });
});

describe('coming back to a journey that is already past the summary', () => {
  const { pageResumesItself, RESUME_BRIDGE } = require('../src/utils/lenderFrame');

  it('a first visit (latest message is the offer) does not resume: we show our review and press Next', () => {
    expect(pageResumesItself({ api: '/on_select', firstApi: null, hasSubmission: false })).toBe(false);
    expect(pageResumesItself(null)).toBe(false);
    expect(pageResumesItself({})).toBe(false);
  });

  it('KYC already approved (a form result with a submission id) resumes by itself', () => {
    expect(pageResumesItself({ api: null, firstApi: '/on_select', hasSubmission: true })).toBe(true);
  });

  it('a journey at bank details or later resumes by itself', () => {
    expect(pageResumesItself({ api: '/on_init', firstApi: null, hasSubmission: false })).toBe(true);
    expect(pageResumesItself({ api: null, firstApi: '/on_init', hasSubmission: false })).toBe(true);
  });

  it('the page hook is one valid script that only watches the context request', () => {
    expect(() => new (require('vm').Script)(RESUME_BRIDGE)).not.toThrow();
    expect(RESUME_BRIDGE).toContain('setFrontendContext');
    expect(RESUME_BRIDGE).toContain("'RESUME_STATE'");
    expect(RESUME_BRIDGE).not.toContain('arysefin.com'); // no host written in: works for any environment
  });

  it('the hook reports the facts from a real-shaped answer', () => {
    const vm = require('vm');
    const posted: any[] = [];
    function XHR(this: any) { this.listeners = {}; }
    XHR.prototype.open = function () {};
    XHR.prototype.send = function () {};
    XHR.prototype.addEventListener = function (this: any, n: string, f: () => void) { this.listeners[n] = f; };
    const ctx: any = { XMLHttpRequest: XHR, window: { ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) } }, JSON, String };
    vm.runInNewContext(RESUME_BRIDGE, ctx);
    const run = (url: string, body: unknown) => { const x: any = new (XHR as any)(); x.open('POST', url); x.send(); x.responseText = JSON.stringify(body); x.listeners.load?.(); };
    run('https://any.host/setFrontendContext', { content1: { api: '/on_select' }, content2: { content: JSON.stringify({ message: { order: { items: [{ xinput: { form_response: { status: 'APPROVED', submission_id: 'abc' } } }] } } }) } });
    run('https://any.host/setFrontendContext', { api: '/on_select', content: '{}' });
    run('https://any.host/select', { api: '/on_init' });
    expect(posted).toEqual([
      { type: 'RESUME_STATE', api: null, firstApi: '/on_select', hasSubmission: true },
      { type: 'RESUME_STATE', api: '/on_select', firstApi: null, hasSubmission: false },
    ]);
  });
});
