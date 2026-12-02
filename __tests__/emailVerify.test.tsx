// Optional "verify my email" in Profile: the pure rules, and what the screen shows beside the email.
import React from 'react';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { renderWithProviders } from './test-utils';
import { cleanCodeInput, isEmailCode, isVerifiedEmail, looksLikeEmail, resendSecondsLeft } from '../src/utils/emailVerify';

const mockMe = jest.fn();
const mockRequest = jest.fn();
const mockConfirm = jest.fn();
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => true,
    api: {
      ...actual.api,
      me: (...a: unknown[]) => mockMe(...a),
      requestEmailVerification: (...a: unknown[]) => mockRequest(...a),
      confirmEmailVerification: (...a: unknown[]) => mockConfirm(...a),
    },
  };
});
import Profile from '../src/screens/profile';

describe('UC-EV1 email verification rules', () => {
  it('keeps digits only, six at most, and a code is complete at exactly six', () => {
    expect(cleanCodeInput('12 34-56')).toBe('123456');
    expect(cleanCodeInput('1234567890')).toBe('123456');
    expect(isEmailCode('123456')).toBe(true);
    expect(isEmailCode('12345')).toBe(false);
    expect(isEmailCode('12345a')).toBe(false);
  });
  it('offers Verify only for something that looks like an email', () => {
    expect(looksLikeEmail(' asha@example.com ')).toBe(true);
    expect(looksLikeEmail('asha@example')).toBe(false);
    expect(looksLikeEmail('')).toBe(false);
  });
  it('is verified only for the saved, verified address; an edit reads as not verified', () => {
    expect(isVerifiedEmail(' Asha@Example.com ', 'asha@example.com', true)).toBe(true);
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', false)).toBe(false);
    expect(isVerifiedEmail('asha@example.com', 'asha@example.com', undefined)).toBe(false);
    expect(isVerifiedEmail('other@example.com', 'asha@example.com', true)).toBe(false);
    expect(isVerifiedEmail('', '', true)).toBe(false);
  });
  it('counts the wait for a new code down from 30 to 0', () => {
    const sent = 1_000_000;
    expect(resendSecondsLeft(null, sent)).toBe(0);
    expect(resendSecondsLeft(sent, sent)).toBe(30);
    expect(resendSecondsLeft(sent, sent + 12_000)).toBe(18);
    expect(resendSecondsLeft(sent, sent + 30_000)).toBe(0);
    expect(resendSecondsLeft(sent, sent - 60_000)).toBe(30);
  });
});

const user = (over: object = {}) => ({
  id: 'u1', phone: '9000000001', fullName: 'Asha Rao', email: 'asha@example.com', emailVerified: false,
  createdAt: '2026-01-01T00:00:00.000Z', ...over,
});

async function open(u: object) {
  mockMe.mockResolvedValue({ user: u });
  const r = renderWithProviders(<Profile />);
  await waitFor(() => expect(r.getByText('asha@example.com')).toBeTruthy());
  return r;
}

describe('UC-EV2 Profile shows the email verification state', () => {
  beforeEach(() => { jest.useFakeTimers(); mockMe.mockReset(); mockRequest.mockReset(); mockConfirm.mockReset(); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('an unverified email has a Verify button and no Verified mark', async () => {
    const r = await open(user());
    expect(r.getByText('Verify')).toBeTruthy();
    expect(r.queryByText('Verified')).toBeNull();
    r.unmount();
  });

  it('a verified email has the Verified mark and no Verify button', async () => {
    const r = await open(user({ emailVerified: true }));
    expect(r.getByText('Verified')).toBeTruthy();
    expect(r.queryByText('Verify')).toBeNull();
    r.unmount();
  });

  it('Verify sends the code to the email on screen, and the right code marks it verified', async () => {
    mockRequest.mockResolvedValue({ email: 'asha@example.com', expiresInSeconds: 600 });
    mockConfirm.mockResolvedValue({ email: 'asha@example.com', verified: true });
    const r = await open(user());
    fireEvent.press(r.getByText('Verify'));
    await waitFor(() => expect(r.getByText('We sent a 6-digit code to asha@example.com.')).toBeTruthy());
    expect(mockRequest).toHaveBeenCalledWith('asha@example.com');
    expect(r.getByText('Send a new code in 30s')).toBeTruthy();

    // An incomplete code never reaches the server.
    fireEvent.press(r.getByText('Confirm'));
    expect(r.getByText('Enter the 6-digit code from the email.')).toBeTruthy();
    expect(mockConfirm).not.toHaveBeenCalled();

    fireEvent.changeText(r.getByDisplayValue(''), '123456');
    fireEvent.press(r.getByText('Confirm'));
    await waitFor(() => expect(r.getByText('Verified')).toBeTruthy());
    expect(mockConfirm).toHaveBeenCalledWith('123456');
    expect(r.queryByText('Verify')).toBeNull();
    r.unmount();
  });

  it('a wrong code shows the server message inside the pop-up and stays open', async () => {
    const { ApiError } = jest.requireActual('../src/api/client');
    mockRequest.mockResolvedValue({ email: 'asha@example.com', expiresInSeconds: 600 });
    mockConfirm.mockRejectedValue(new ApiError(400, 'That code is not right. Please try again.', {}));
    const r = await open(user());
    fireEvent.press(r.getByText('Verify'));
    await waitFor(() => expect(r.getByText('Confirm')).toBeTruthy());
    fireEvent.changeText(r.getByDisplayValue(''), '000000');
    fireEvent.press(r.getByText('Confirm'));
    await waitFor(() => expect(r.getByText('That code is not right. Please try again.')).toBeTruthy());
    expect(r.queryByText('Verified')).toBeNull();
    r.unmount();
  });
});
