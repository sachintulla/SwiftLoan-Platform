import { describe, expect, it } from 'vitest';
import {
  defaultSources, deliveryLabel, durationText, fillTemplate, localInputToIso, paceProblem, paceText, perMinute, secondsToSend, sourcesProblem, statusLine,
  valuesForRow, variablesInBody, STATUS_LABEL, STATUS_TONE, RECIPIENT_LABEL, RECIPIENT_TONE,
} from './campaigns';

describe('pace in words', () => {
  it('says one message every 10 seconds', () => {
    expect(paceText(10, 1)).toBe('1 message every 10 seconds (6 a minute)');
    expect(paceText(10, 5)).toBe('5 messages together every 10 seconds (30 a minute)');
    expect(paceText(1, 1)).toBe('1 message every second (60 a minute)');
    expect(paceText(7, 1)).toContain('8.6 a minute');
  });
  it('works out how long a list takes', () => {
    expect(perMinute(10, 1)).toBe(6);
    expect(secondsToSend(34, 10, 1)).toBe(330);
    expect(secondsToSend(34, 10, 5)).toBe(60);
    expect(secondsToSend(0, 10, 1)).toBe(0);
    expect(durationText(330)).toBe('5 min 30 sec');
    expect(durationText(45)).toBe('45 sec');
    expect(durationText(7260)).toBe('2 hr 1 min');
    expect(durationText(0)).toBe('no time');
  });
  it('refuses a pace outside the limits', () => {
    expect(paceProblem(10, 1)).toBeNull();
    expect(paceProblem(0, 1)).toBeTruthy();
    expect(paceProblem(10, 51)).toBeTruthy();
    expect(paceProblem(1.5, 1)).toBeTruthy();
  });
});

describe('template and variables', () => {
  it('counts and fills', () => {
    expect(variablesInBody('Hi {{1}}, open {{2}}')).toBe(2);
    expect(fillTemplate('Hi {{1}}, open {{2}}', ['Asha'])).toBe('Hi Asha, open {{2}}');
  });
  it('starts {{1}} on the name column and reads a row', () => {
    const s = defaultSources(2, 1);
    expect(s).toEqual([{ kind: 'column', column: 1 }, { kind: 'fixed', value: '' }]);
    expect(sourcesProblem(s)).toContain('{{2}}');
    const filled = [s[0], { kind: 'fixed' as const, value: ' https://x ' }];
    expect(sourcesProblem(filled)).toBeNull();
    expect(valuesForRow(['9876543210', ' Asha '], filled)).toEqual(['Asha', 'https://x']);
    expect(defaultSources(1, null)).toEqual([{ kind: 'fixed', value: '' }]);
  });
});

describe('status wording', () => {
  it('has a label and a colour for every state', () => {
    for (const k of Object.keys(STATUS_LABEL)) expect(STATUS_TONE[k as keyof typeof STATUS_TONE]).toBeTruthy();
    for (const k of Object.keys(RECIPIENT_LABEL)) expect(RECIPIENT_TONE[k as keyof typeof RECIPIENT_TONE]).toBeTruthy();
  });
  it('says what is happening now', () => {
    const base = { counts: { pending: 30, sending: 1, sent: 3, failed: 0, skipped: 0 }, secondsLeft: 300, waitingForHours: false, scheduledAt: null, pausedReason: null, intervalSeconds: 10, concurrency: 1 };
    const when = () => '5 Dec, 10:30 am';
    expect(statusLine({ ...base, status: 'running' }, when)).toBe('31 to go, about 5 min left.');
    expect(statusLine({ ...base, status: 'running', waitingForHours: true }, when)).toContain('calling hours');
    expect(statusLine({ ...base, status: 'scheduled', scheduledAt: 'x' }, when)).toContain('5 Dec, 10:30 am');
    expect(statusLine({ ...base, status: 'paused', pausedReason: 'Paused by itself: …' }, when)).toBe('Paused by itself: …');
  });
  it('names delivery reports', () => {
    expect(deliveryLabel('delivered')?.label).toBe('Delivered');
    expect(deliveryLabel('failed')?.tone).toBe('red');
    expect(deliveryLabel(null)).toBeNull();
  });
  it('reads a date-time field', () => {
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso('nope')).toBeNull();
    expect(localInputToIso('2026-12-05T10:30')).toMatch(/^2026-12-0[45]T/);
  });
});
