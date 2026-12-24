// While the offers load, the app must not send Ruby page updates: each one is a turn she has to answer, and with nothing
// to say she spoke her own instruction aloud ("stop speech"). Runs the real loading screen and store.
import React from 'react';
import { act, cleanup } from '@testing-library/react-native';
import { renderWithProviders } from './test-utils';
import Finding from '../src/screens/finding';
import { useStore } from '../src/state/store';
import { api, setTokens } from '../src/api/client';
import { agent } from '../src/voice';

let store: ReturnType<typeof useStore>;
const sent: any[] = [];
const pages = () => sent.filter(m => m.type === 'client-tools-update').map(m => m.page_context.page);
// In short steps, so React can render between them as it does on a phone (one long act() renders only at its end).
const run = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) {
    await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(100, left)); });
  }
};

function App() {
  store = useStore();
  return store.state.screen === 'finding' ? <Finding /> : null;
}

beforeAll(() => { if (!(globalThis as any).WebSocket) (globalThis as any).WebSocket = { OPEN: 1, CLOSED: 3 }; });
beforeEach(() => {
  jest.useFakeTimers();
  sent.length = 0;
  Object.assign(agent as any, {
    socket: { readyState: 1, send: (m: any) => sent.push(m), close: jest.fn() },
    status: 'listening', lastSentPerScreen: new Map(), lastSentNormPerScreen: new Map(), lastSentIdentity: null, lastSentPage: null,
  });
});
afterEach(async () => {
  await act(async () => { cleanup(); });
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  setTokens(null as any);
  (agent as any).socket = null;
});

/** Opens the loader with a lender check that answers after `ms`. */
async function openLoader(offers: unknown[], ms: number, altOffersEnabled = false) {
  jest.spyOn(api, 'prequalify').mockImplementation(() => new Promise(r => setTimeout(() => r({ offers, reason: offers.length ? undefined : 'not_eligible' } as any), ms)) as any);
  renderWithProviders(<App />);
  await run(3000); // the app's own start-up
  setTokens('fake-access-token'); // signed in: the application screens need it
  await act(async () => { store.go('moredetails'); });
  await run(3000);
  expect(pages()).toContain('moredetails');
  await act(async () => { store.set({ applicationId: 'a1', altOffersEnabled }); });
  await run(3000);
  sent.length = 0;
  await act(async () => { store.go('finding'); });
}

it('nothing is sent while offers load; the offers screen is sent as soon as it opens', async () => {
  await openLoader([{ id: 'o1' }], 1000);
  await run(2500); // the answer is in, the loader is still up
  expect(store.state.screen).toBe('finding');
  expect(pages()).toEqual([]);
  await run(1000);
  expect(store.state.screen).toBe('fare');
  expect(pages()[0]).toBe('fare');
  expect(pages()).not.toContain('finding');
});

it('a slow lender check stays quiet too', async () => {
  await openLoader([{ id: 'o1' }], 12_000);
  await run(11_000);
  expect(pages()).toEqual([]);
  await run(3000);
  expect(pages()[0]).toBe('fare');
});

it('going back from the loader is still reported', async () => {
  await openLoader([], 60_000);
  await run(2000);
  await act(async () => { store.go('moredetails'); });
  await run(3000);
  expect(pages()).toEqual(['moredetails']);
});

it('the no-offers pop-up on that screen is still told to her', async () => {
  await openLoader([], 500, true);
  await run(2400);
  expect(pages()).toEqual([]);
  await run(2500);
  expect(sent.filter(m => m.type === 'client-tools-update').some(m => m.page_context.page === 'finding' && m.page_context.api_context?.offersFallback)).toBe(true);
});
