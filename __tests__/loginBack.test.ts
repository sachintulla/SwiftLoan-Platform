import { loginCanGoBack } from '../src/utils/loginBack';

describe('SL-19 back on the "Enter your mobile number" step', () => {
  it('offers Back when login was opened from inside the app', () => {
    expect(loginCanGoBack(['home', 'basicpan'])).toBe(true);
    expect(loginCanGoBack(['intro'])).toBe(true);
  });
  it('no Back on the first-launch path or with nothing before it', () => {
    expect(loginCanGoBack([])).toBe(false);
    expect(loginCanGoBack(['splash', 'language', 'privacy'])).toBe(false);
  });
});
