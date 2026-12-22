// The link in our support-ticket emails (https://swiftloan.ai/account/support?ticket=<id>) opens the app's
// ticket screen when the phone hands it to the app (Android App Links / iOS Universal Links).
import React from 'react';
import { Linking, Text } from 'react-native';
import { act, waitFor } from '@testing-library/react-native';
import { renderWithProviders } from './test-utils';

// The store sends a signed-out user to the login for any signed-in screen (guardScreen reads the session).
let mockAuthed = false;
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return { ...actual, isAuthed: () => mockAuthed };
});
import { useStore } from '../src/state/store';

const LINK = 'https://swiftloan.ai/account/support?ticket=cmticket123';

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.state.screen}</Text>;
}

/** Every `Linking` url listener the app registered, so a test can deliver a link the way the OS does. */
let listeners: Array<(e: { url: string }) => void> = [];
const deliver = (url: string) => act(() => { listeners.forEach(l => l({ url })); });

beforeEach(() => {
  mockAuthed = false;
  listeners = [];
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  jest.spyOn(Linking, 'addEventListener').mockImplementation(((_: string, l: (e: { url: string }) => void) => {
    listeners.push(l);
    return { remove: () => {} };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

const signedInOnHome = () => act(() => {
  mockAuthed = true;
  store.set({ authUser: { id: 'u1' } as never, screen: 'home' });
});

describe('UC-TK2 ticket link from our email', () => {
  it('signed in: opens the tickets screen on that ticket', async () => {
    renderWithProviders(<Probe />);
    signedInOnHome();
    deliver(LINK);
    await waitFor(() => expect(store.state.screen).toBe('tickets'));
    expect(store.state.ticketsOpenId).toBe('cmticket123');
  });

  it('signed out: asks to log in first, then opens the ticket', async () => {
    renderWithProviders(<Probe />);
    act(() => { store.set({ screen: 'home' }); });
    deliver(LINK);
    await waitFor(() => expect(store.state.screen).toBe('mobile'));
    expect(store.state.ticketsOpenId).toBeNull();
    signedInOnHome();
    await waitFor(() => expect(store.state.screen).toBe('tickets'));
    expect(store.state.ticketsOpenId).toBe('cmticket123');
  });

  it('a link that cold-starts the app waits until the user is in, then opens the ticket', async () => {
    (Linking.getInitialURL as jest.Mock).mockResolvedValue(LINK);
    renderWithProviders(<Probe />);
    await act(async () => {});
    expect(store.state.screen).not.toBe('tickets');
    signedInOnHome();
    await waitFor(() => expect(store.state.screen).toBe('tickets'));
    expect(store.state.ticketsOpenId).toBe('cmticket123');
  });

  it('any other web address is ignored', async () => {
    renderWithProviders(<Probe />);
    signedInOnHome();
    deliver('https://swiftloan.ai/apply?ticket=cmticket123');
    deliver('https://example.com/account/support?ticket=cmticket123');
    await act(async () => {});
    expect(store.state.screen).toBe('home');
    expect(store.state.ticketsOpenId).toBeNull();
  });
});
