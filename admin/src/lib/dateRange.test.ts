import { describe, expect, it } from 'vitest';
import { addDays, buttonText, CUSTOM, dayState, formatRange, istToday, monthOf, monthShape, moveMonth, openingView, orderDays, presetRange, ymdOf } from './dateRange';

const TODAY = '2026-12-07';
const M = (y: number, m: number) => y * 12 + m - 1;

describe('India days', () => {
  it('uses the India day, not the UTC one', () => {
    expect(istToday(new Date('2026-12-06T19:00:00Z'))).toBe('2026-12-07'); // 00:30 India time
    expect(istToday(new Date('2026-12-06T18:00:00Z'))).toBe('2026-12-06'); // 23:30 India time
  });
  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });
});

describe('month shape', () => {
  it('starts weeks on Monday', () => {
    expect(monthShape(M(2026, 12))).toEqual({ lead: 1, days: 31 }); // 1 Dec 2026 is a Tuesday
    expect(monthShape(M(2025, 1))).toEqual({ lead: 2, days: 31 }); // 1 Jan 2025 is a Wednesday
    expect(monthShape(M(2024, 2)).days).toBe(29);
  });
  it('turns a month and a day into a date and back', () => {
    expect(ymdOf(M(2025, 1), 9)).toBe('2025-01-09');
    expect(monthOf('2026-05-31')).toBe(M(2026, 5));
  });
});

describe('quick choices', () => {
  it('knows the usual ones', () => {
    expect(presetRange('today', TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(presetRange('yesterday', TODAY)).toEqual({ from: '2026-12-06', to: '2026-12-06' });
    expect(presetRange('7d', TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
    expect(presetRange('30', TODAY)).toEqual({ from: '2026-11-08', to: TODAY });
    expect(presetRange('month', TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
    expect(presetRange('last_month', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
  it('says nothing for all time or a key it does not know', () => {
    expect(presetRange('all', TODAY)).toBeNull();
    expect(presetRange('whatever', TODAY)).toBeNull();
  });
});

describe('button text', () => {
  const presets = [{ key: 'all', label: 'All time' }, { key: '7d', label: 'Last 7 days' }];
  it('shows a quick choice with its days', () => {
    expect(buttonText({ preset: '7d', from: '', to: '' }, presets, TODAY)).toEqual({ main: 'Last 7 days', sub: '1 Dec – 7 Dec 2026' });
    expect(buttonText({ preset: 'all', from: '', to: '' }, presets, TODAY)).toEqual({ main: 'All time', sub: '' });
  });
  it('shows a custom range, with both years when they differ', () => {
    expect(buttonText({ preset: CUSTOM, from: '2025-01-01', to: '2026-05-31' }, presets, TODAY).main).toBe('1 Jan 2025 – 31 May 2026');
    expect(formatRange('2026-12-07', '2026-12-07')).toBe('7 Dec 2026');
  });
  it('copes with a half-filled range from an old link', () => {
    expect(buttonText({ preset: CUSTOM, from: '2026-12-01', to: '' }, presets, TODAY).main).toBe('From 1 Dec 2026');
    expect(buttonText({ preset: CUSTOM, from: '', to: '' }, presets, TODAY).main).toBe('Custom dates');
  });
});

describe('the two calendars', () => {
  it('opens on last month and this month', () => {
    expect(openingView({ preset: 'all', from: '', to: '' }, TODAY)).toEqual({ left: M(2026, 11), right: M(2026, 12) });
  });
  it('opens on a range\'s own start and end months', () => {
    expect(openingView({ preset: CUSTOM, from: '2025-01-01', to: '2026-05-31' }, TODAY)).toEqual({ left: M(2025, 1), right: M(2026, 5) });
  });
  it('moves one side and leaves the other alone', () => {
    const v = { left: M(2026, 11), right: M(2026, 12) };
    expect(moveMonth(v, 'left', M(2025, 1), TODAY)).toEqual({ left: M(2025, 1), right: M(2026, 12) });
    expect(moveMonth({ left: M(2025, 1), right: M(2026, 12) }, 'right', M(2026, 5), TODAY)).toEqual({ left: M(2025, 1), right: M(2026, 5) });
  });
  it('never shows the same month twice or lets the sides cross', () => {
    const v = { left: M(2025, 1), right: M(2025, 3) };
    expect(moveMonth(v, 'left', M(2025, 3), TODAY)).toEqual({ left: M(2025, 3), right: M(2025, 4) });
    expect(moveMonth(v, 'right', M(2025, 1), TODAY)).toEqual({ left: M(2024, 12), right: M(2025, 1) });
  });
  it('stays between the first year and this month', () => {
    const v = { left: M(2026, 11), right: M(2026, 12) };
    expect(moveMonth(v, 'right', M(2027, 3), TODAY)).toEqual(v);
    expect(moveMonth(v, 'left', M(2026, 12), TODAY)).toEqual(v);
    expect(moveMonth(v, 'left', M(2020, 1), TODAY)).toEqual({ left: M(2024, 1), right: M(2026, 12) });
    expect(moveMonth({ left: M(2024, 1), right: M(2024, 2) }, 'right', M(2024, 1), TODAY)).toEqual({ left: M(2024, 1), right: M(2024, 2) });
  });
});

describe('picking days', () => {
  it('orders two clicks whichever came first', () => {
    expect(orderDays('2026-05-31', '2025-01-01')).toEqual({ from: '2025-01-01', to: '2026-05-31' });
  });
  it('shades the days between, also when the mouse is before the start', () => {
    expect(dayState('2026-12-03', '2026-12-01', '2026-12-05', TODAY)).toMatchObject({ inside: true, start: false, end: false });
    expect(dayState('2026-12-01', '2026-12-05', '2026-12-01', TODAY)).toMatchObject({ start: true });
    expect(dayState('2026-12-05', '2026-12-05', '2026-12-01', TODAY)).toMatchObject({ end: true });
    expect(dayState('2026-12-05', '2026-12-05', '', TODAY)).toMatchObject({ start: true, end: true });
    expect(dayState('2026-12-08', '', '', TODAY)).toMatchObject({ future: true });
    expect(dayState(TODAY, '', '', TODAY)).toMatchObject({ today: true, future: false });
  });
});
