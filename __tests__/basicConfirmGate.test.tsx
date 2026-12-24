// SL-27: on Step 2 ("Your details", screen `basic`) the agent must read the details back and get a yes before moving
// on to Step 3. The first continue_next there is held with `confirm_before_continue`; the retry after the user's yes goes on.
import React from 'react';
import { act, cleanup } from '@testing-library/react-native';
import { Text } from 'react-native';
import { renderWithProviders } from './test-utils';
import { agent } from '../src/voice';
import { registerTarget, setCurrentScreen } from '../src/voice/actionRegistry';
import { configureFx } from '../src/feedback/agentFx';

const raw = (name: string, args: Record<string, unknown>) =>
  (agent as any).registry.get(name).handler(args) as Promise<any>;
async function call(name: string, args: Record<string, unknown>): Promise<any> {
  let p!: Promise<any>;
  await act(async () => { p = raw(name, args); });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  return p;
}

/** Several copies of one call in the same instant, as the model sends them. */
async function callAtOnce(name: string, times: number): Promise<any[]> {
  let p!: Promise<any[]>;
  await act(async () => { p = Promise.all(Array.from({ length: times }, () => raw(name, {}))); });
  await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
  return p;
}
/** The customer listens to the read-back and answers. */
const answer = () => act(async () => { await jest.advanceTimersByTimeAsync(6000); });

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
    expect((await call('continue_next', {})).reason).toBe('confirm_before_continue'); // too soon to be a yes
    await answer();
    const second = await call('continue_next', {});
    expect(second.reason).not.toBe('confirm_before_continue');
  });
});

describe('The same Continue called several times at once', () => {
  it('holds every copy until the customer has answered', async () => {
    renderWithProviders(React.createElement(Text, null, 'x'));
    setCurrentScreen('home');
    await call('continue_next', {});
    const onTap = jest.fn();
    setCurrentScreen('basic');
    registerTarget('basic', 't-continue', { label: 'Continue', kind: 'button', onTap });
    const all = await callAtOnce('continue_next', 3);
    expect(all.map(r => r.reason)).toEqual(Array(3).fill('confirm_before_continue'));
    expect(onTap).not.toHaveBeenCalled();
  });

  it('a read-back from a visit that was left does not count for the next one', async () => {
    renderWithProviders(React.createElement(Text, null, 'x'));
    setCurrentScreen('basic');
    await call('continue_next', {});
    registerTarget('basic', 't-back', { label: 'Back', kind: 'button', onTap: () => setCurrentScreen('home') });
    await call('perform_ui_action', { action: 'tap', target: 'Back' });
    await answer();
    setCurrentScreen('basic');
    expect((await call('continue_next', {})).reason).toBe('confirm_before_continue');
  });

  it('never presses Continue on the next page', async () => {
    renderWithProviders(React.createElement(Text, null, 'x'));
    const next = jest.fn();
    registerTarget('faq', 't-next', { label: 'Continue', kind: 'button', onTap: next });
    registerTarget('help', 't-go', { label: 'Continue', kind: 'button', onTap: () => setCurrentScreen('faq') });
    setCurrentScreen('help');
    const [, second] = await callAtOnce('continue_next', 2);
    expect(second).toMatchObject({ ok: false, reason: 'already_advanced', screen_now: 'faq' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('A support ticket is read back before it is sent', () => {
  it('holds the first Submit, sends after the yes, and asks again for the next ticket', async () => {
    const onTap = jest.fn();
    renderWithProviders(React.createElement(Text, null, 'x'));
    const submit = () => { setCurrentScreen('tickets'); registerTarget('tickets', 't-submit', { label: 'Submit ticket', kind: 'button', onTap }); return call('perform_ui_action', { action: 'tap', target: 'Submit ticket' }); };
    expect((await submit()).reason).toBe('confirm_before_continue');
    expect(onTap).not.toHaveBeenCalled();
    await answer();
    await submit();
    expect(onTap).toHaveBeenCalledTimes(1);
    expect((await submit()).reason).toBe('confirm_before_continue');
  });
});

it('calculate_emi gives the exact figure, and asks when one is missing', async () => {
  renderWithProviders(React.createElement(Text, null, 'x'));
  expect(await call('calculate_emi', { amount: 500000, months: 24, annual_rate: 14 })).toMatchObject({ ok: true, monthly_emi: 24006 });
  expect((await call('calculate_emi', { amount: 500000, months: 24 })).reason).toBe('missing_figures');
});

it('the repayment-period reminder comes with the amount however it was entered, and only then', async () => {
  renderWithProviders(React.createElement(Text, null, 'x'));
  let amount: number | undefined;
  const tap = (label: string, onTap: () => void = () => {}) => {
    setCurrentScreen('basic'); // the rendered app reports its own screen between calls
    registerTarget('basic', 't-amount', { label: 'Desired loan amount', kind: 'slider', role: 'amount', getValue: () => amount } as any);
    registerTarget('basic', 't-tap', { label, kind: 'button', onTap });
    return call('perform_ui_action', { action: 'tap', target: label });
  };
  const other = await tap('Medical');
  expect(other.ok).toBe(true);
  expect(other).not.toHaveProperty('repayment_period');
  expect(await tap('₹ 1,00,000', () => { amount = 100000; })).toHaveProperty('repayment_period');
  expect(await tap('Medical')).not.toHaveProperty('repayment_period');
});
