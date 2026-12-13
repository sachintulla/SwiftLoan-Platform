import { describe, expect, it } from 'vitest';
import { isRevasureLenderUrl } from './lenderFrame';

describe('isRevasureLenderUrl', () => {
  it("matches AryseFin's one-lender page", () => {
    expect(isRevasureLenderUrl('http://3.110.17.218:3000/ondc/loanapprovefetch?minAmt=2000&bppId=b&transactionId=t&mobileNumber=9')).toBe(true);
  });
  it('leaves every other lender page full width', () => {
    expect(isRevasureLenderUrl('https://pt.aurix-partner.com/journey?authtoken=x')).toBe(false);
    expect(isRevasureLenderUrl('http://3.110.17.218:3000/ondc?mobilenumber=9')).toBe(false);
    expect(isRevasureLenderUrl('not a url')).toBe(false);
    expect(isRevasureLenderUrl(null)).toBe(false);
  });
});
