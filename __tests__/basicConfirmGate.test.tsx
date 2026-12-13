// SL-27: on Step 2 ("Your details", screen `basic`) the agent must read the details back and get a yes before moving
// on to Step 3. The first continue_next there is held with `confirm_before_continue`; the retry after the user's yes goes on.
import React from 'react';
import { act, cleanup } from '@testing-library/react-native';
import { Text } from 'react-native';
import { renderWithProviders } from './test-utils';
import { agent } from '../src/voice';
import { setCurrentScreen } from '../src/voice/actionRegistry';
import { configureFx } from '../src/feedback/agentFx';

const raw = (name: string, args: Record<string, unknown>) =>
  (agent as any).registry.get(name).handler(args) as Promise<any>;
async function call(name: string, args: Record<string, unknown>): Promise<any> {
  let p!: Promise<any>;
  await act(async () => { p = raw(name, args); });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  return p;
}

beforeEach(() => { jest.useFakeTimers(); configureFx({ instant: true }); });
afterEach(async () => { await act(async () => { cleanup(); }); jest.clearAllTimers(); jest.useRealTimers(); });

describe('Step 2 needs a confirmed read-back before Continue (SL-27)', () => {
  it('holds the first Continue on basic and names the details to read back', async () => {
    renderWithProviders(React.createElement(Text, null, 'x')); // registers the voice tools
    setCurrentScreen('home'); // any action on another screen resets the gate
    await call('continue_next', {});
    setCurrentScreen('basic');
    const first = await call('continue_next', {});
    expect(first.reason).toBe('confirm_before_continue');
    expect(first.message).toMatch(/loan amount/);
    const second = await call('continue_next', {});
    expect(second.reason).not.toBe('confirm_before_continue');
  });
});
