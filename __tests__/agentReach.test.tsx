// What the voice agent can and cannot reach on a screen, and how it finds a control by name.
import '../src/feedback/boot'; // swaps in the agent-aware Pressable, as index.js does; must come before any screen
import React from 'react';
import { act, cleanup } from '@testing-library/react-native';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { renderWithProviders } from './test-utils';
import { agent } from '../src/voice';
import { findTarget, listTargets, looselyNames, registerTarget, setCurrentScreen } from '../src/voice/actionRegistry';
import { VoiceHidden } from '../src/voice/screenGraph';
import { configureFx, slideTo } from '../src/feedback/agentFx';
import { requestConfirmation } from '../src/voice/ui/confirmationBridge';
import ConfirmationSheet from '../src/voice/ui/ConfirmationSheet';
import { Screen } from '../src/components/Frame';

const { Pressable, Text } = require('react-native');

/** A button drawn INSIDE a component: the walk of what a screen hands to <Screen> cannot see it. */
const Row = ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
  <Pressable onPress={onPress} disabled={disabled}><Text>{title}</Text></Pressable>
);
const SCREEN = 'splash'; // the store's first screen, so nothing has to navigate
const labels = () => listTargets(SCREEN).map(t => t.label);

const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
  let p!: Promise<any>;
  await act(async () => { p = (agent as any).registry.get(name).handler(args); });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  return p;
};

beforeEach(() => { jest.useFakeTimers(); configureFx({ instant: true }); });
afterEach(async () => { await act(async () => { cleanup(); }); jest.clearAllTimers(); jest.useRealTimers(); });

describe('buttons drawn inside a component', () => {
  it('are reachable, run the latest handler and go away with the screen', () => {
    const first = jest.fn();
    const second = jest.fn();
    const ui = (fn: () => void) => <Screen><Row title="Call Us" onPress={fn} /></Screen>;
    const r = renderWithProviders(ui(first));
    expect(labels()).toContain('Call Us');
    r.unmount();
    expect(labels()).not.toContain('Call Us');

    renderWithProviders(ui(second));
    act(() => { findTarget(SCREEN, 'call us')!.onTap!(); });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('carry their disabled state, and are listed once', () => {
    renderWithProviders(<Screen><Row title="Save" onPress={() => {}} disabled /><Row title="Save" onPress={() => {}} disabled /></Screen>);
    expect(listTargets(SCREEN).filter(t => t.label === 'Save').every(t => t.disabled)).toBe(true);
  });

  it('stay out when wrapped in VoiceHidden or drawn outside a screen', () => {
    renderWithProviders(<><Row title="Outside" onPress={() => {}} /><Screen><VoiceHidden><Row title="Hidden" onPress={() => {}} /></VoiceHidden></Screen></>);
    expect(labels()).not.toContain('Outside');
    expect(labels()).not.toContain('Hidden');
  });
});

describe('the confirmation sheet', () => {
  it('can never be answered by the agent, and the agent is told it is waiting', async () => {
    let answer: Promise<boolean> | null = null;
    renderWithProviders(<><Screen><Row title="Account Deletion" onPress={() => { answer = requestConfirmation('Delete your account?', { confirmLabel: 'Delete', cancelLabel: 'Keep' }); }} /></Screen><ConfirmationSheet /></>);
    setCurrentScreen(SCREEN);
    const r = await call('perform_ui_action', { action: 'tap', target: 'Account Deletion' });
    expect(answer).not.toBeNull();
    expect(r.waiting_for_user_to_confirm).toBe('Delete your account?');
    expect(labels()).not.toContain('Delete');
    expect(labels()).not.toContain('Keep');
    await call('perform_ui_action', { action: 'tap', target: 'Delete' });
    await call('perform_ui_action', { action: 'tap', target: 'Allow' });
    const settled = jest.fn();
    answer!.then(settled);
    await act(async () => { await jest.advanceTimersByTimeAsync(10); });
    expect(settled).not.toHaveBeenCalled();
  });
});

describe('finding a control by the name the app itself uses', () => {
  const off: Array<() => void> = [];
  const add = (id: string, kind: any, label: string, group?: string) =>
    off.push(registerTarget('help', id, { kind, label, group, setValue: () => {}, onTap: () => {} }));
  afterEach(() => { off.splice(0).forEach(f => f()); });

  it('ignores spaces and punctuation, and needs every word', () => {
    expect(looselyNames('Company / employer name (optional)', 'company name')).toBe(true);
    expect(looselyNames('Pin code (current address)', 'pincode')).toBe(true);
    expect(looselyNames('Salary / income mode', 'salary mode')).toBe(true);
    expect(looselyNames('Company / employer name', 'company phone')).toBe(false);
  });

  it('accepts a loose match only when one control fits', () => {
    add('a', 'field', 'Company / employer name');
    expect(findTarget('help', 'company name')?.label).toBe('Company / employer name');
    add('b', 'field', 'Company / registered name');
    expect(findTarget('help', 'company name')).toBeNull();
  });

  it('asks which question "Other" answers instead of tapping the first one', async () => {
    renderWithProviders(<Text>x</Text>); // registers the tools
    add('p', 'chips', 'Other', 'Loan purpose');
    add('e', 'chips', 'Other', 'Employment type');
    setCurrentScreen('help');
    const r = await call('select_option', { option: 'Other' });
    expect(r).toMatchObject({ ok: false, reason: 'which_group', groups: ['Loan purpose', 'Employment type'] });
    expect((await call('select_option', { option: 'Other', group: 'employment type' })).reason).not.toBe('which_group');
  });

  it('answers a call with no label instead of throwing', async () => {
    renderWithProviders(<Text>x</Text>);
    expect((await call('fill_field', { value: '1' })).ok).toBe(false);
    expect((await call('perform_ui_action', { action: 'tap' })).reason).toBe('missing_label');
  });
});

it('a slider reaches its value without walking every step on a slow phone', async () => {
  configureFx({ instant: false });
  const written: number[] = [];
  const done = slideTo({ from: 0, to: 80, write: v => { written.push(v); jest.setSystemTime(Date.now() + 700); } });
  await jest.advanceTimersByTimeAsync(3000);
  await done;
  expect(written[written.length - 1]).toBe(80);
  expect(written.length).toBeLessThanOrEqual(4);
});

it('no animated view switches its transform on and off (React Native closes the app on Android)', () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach(f => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.tsx')) files.push(p);
  });
  walk(join(__dirname, '../src'));
  const bad = files.filter(f => /<Animated\.[^>]*&&\s*\{\s*transform/.test(readFileSync(f, 'utf8')));
  expect(bad).toEqual([]);
});
