import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_LIMITS, buildRecipients, campaignPhone, canDo, countsFrom, fillTemplate, guessColumns, isFinished, nextSlot, parseSheet, perMinute,
  progressPercent, scheduleProblem, secondsToSend, shouldAutoPause, validateCampaign, variablesInBody,
} from './waCampaign.js';

const csv = (text: string) => parseSheet(Buffer.from(text, 'utf8'));

describe('campaignPhone', () => {
  it('accepts the usual ways an Indian mobile number is written', () => {
    for (const v of ['9876543210', '09876543210', '919876543210', '+91 98765 43210', '+91-98765-43210', '9876543210.0', '9.19876543210E11', 919876543210]) {
      expect(campaignPhone(v)).toBe('919876543210');
    }
  });
  it('refuses anything else', () => {
    for (const v of ['', null, undefined, '12345', '5876543210', '98765432101234', 'abc', '+1 415 555 0100']) expect(campaignPhone(v)).toBeNull();
  });
});

describe('parseSheet', () => {
  it('reads a CSV with a heading row and drops empty rows', () => {
    const s = csv('phone,name,link\n+919876543210,Asha,https://x.y/a\n\n9123456780,Ravi,https://x.y/b\n');
    expect(s.headless).toBe(false);
    expect(s.columns).toEqual(['phone', 'name', 'link']);
    expect(s.rows).toEqual([['+919876543210', 'Asha', 'https://x.y/a'], ['9123456780', 'Ravi', 'https://x.y/b']]);
  });
  it('treats a first row that already holds a number as data (the Vox sample has no heading)', () => {
    const s = csv('+919876543210\n+919123456780\n');
    expect(s.headless).toBe(true);
    expect(s.columns).toEqual(['Column A']);
    expect(s.rows).toHaveLength(2);
  });
  it('keeps a long number exactly as typed', () => {
    expect(csv('mobile\n919876543210\n').rows[0][0]).toBe('919876543210');
  });
  it('names a blank heading by its column letter and pads short rows', () => {
    const s = csv('phone,,city\n9876543210,x\n');
    expect(s.columns).toEqual(['phone', 'Column B', 'city']);
    expect(s.rows[0]).toEqual(['9876543210', 'x', '']);
  });
  it('says so when there is nothing to send to', () => {
    expect(() => csv('')).toThrow();
    expect(() => csv('phone,name\n')).toThrow(/no people/);
  });
});

describe('guessColumns', () => {
  it('finds the number and the name by heading', () => {
    expect(guessColumns(csv('Customer Name,Mobile Number,City\nAsha,9876543210,Pune\n'))).toEqual({ phone: 1, name: 0 });
  });
  it('finds the number by what the cells hold when the heading says nothing', () => {
    expect(guessColumns(csv('a,b\nAsha,9876543210\nRavi,9123456780\n')).phone).toBe(1);
  });
});

describe('buildRecipients', () => {
  const sheet = csv('phone,name,link\n9876543210,Asha,L1\n,Nobody,L2\n12345,Bad,L3\n+91 98765 43210,Again,L4\n9123456780,,L5\n9000000001,Mina,\n');
  const mapping = { phoneColumn: 0, nameColumn: 1, variables: [{ kind: 'column' as const, column: 1 }, { kind: 'fixed' as const, value: ' https://app ' }] };
  const out = buildRecipients(sheet, mapping);
  it('keeps the good rows in sheet order with Excel row numbers', () => {
    expect(out.recipients).toEqual([
      { rowNumber: 2, phone: '919876543210', name: 'Asha', variables: ['Asha', 'https://app'] },
      { rowNumber: 7, phone: '919000000001', name: 'Mina', variables: ['Mina', 'https://app'] },
    ]);
  });
  it('lists every row it left out, with the reason', () => {
    expect(out.issues.map((i) => [i.rowNumber, i.problem])).toEqual([[3, 'missing_phone'], [4, 'invalid_phone'], [5, 'duplicate'], [6, 'empty_variable']]);
    expect(out.issues[3].detail).toContain('{{1}}');
  });
  it('numbers rows from 1 when the file has no heading', () => {
    const r = buildRecipients(csv('9876543210\n9123456780\n'), { phoneColumn: 0, nameColumn: null, variables: [] }).recipients;
    expect(r.map((x) => x.rowNumber)).toEqual([1, 2]);
    expect(r[0].name).toBeNull();
  });
});

describe('validateCampaign', () => {
  const good = {
    name: 'Explore lenders', templateName: 'explore_lenders_steps_hi', language: 'hi', category: 'utility', templateBody: 'Hi {{1}}, open {{2}} now.', variableCount: 2,
    intervalSeconds: 10, concurrency: 1, mapping: { phoneColumn: 0, nameColumn: 1, variables: [{ kind: 'column', column: 1 }, { kind: 'fixed', value: 'https://x' }] },
  };
  it('accepts a complete campaign and tidies it', () => {
    const r = validateCampaign(good, 3);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.settings).toMatchObject({ category: 'UTILITY', respectCallingHours: true, intervalSeconds: 10, concurrency: 1 });
  });
  it('names each thing that is wrong', () => {
    const r = validateCampaign({ ...good, name: '', templateName: 'Bad Name', intervalSeconds: 0, concurrency: 999, mapping: { phoneColumn: 9, variables: [{ kind: 'fixed', value: '' }] } }, 3);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['concurrency', 'intervalSeconds', 'name', 'phoneColumn', 'templateName', 'variable1', 'variables']);
  });
  it('refuses a variable count that does not match the template text', () => {
    const r = validateCampaign({ ...good, variableCount: 1, mapping: { phoneColumn: 0, variables: [{ kind: 'column', column: 1 }] } }, 3);
    expect(r.ok).toBe(false);
  });
});

describe('template text', () => {
  it('counts and fills variables', () => {
    expect(variablesInBody('a {{1}} b {{ 3 }} c')).toBe(3);
    expect(variablesInBody('no variables')).toBe(0);
    expect(fillTemplate('Hi {{1}}, see {{2}} and {{3}}', ['Asha', 'L'])).toBe('Hi Asha, see L and {{3}}');
  });
});

describe('what may happen next', () => {
  it('follows the campaign state', () => {
    expect(canDo('start', 'draft')).toBe(true);
    expect(canDo('start', 'running')).toBe(false);
    expect(canDo('pause', 'running')).toBe(true);
    expect(canDo('resume', 'paused')).toBe(true);
    expect(canDo('resume', 'completed')).toBe(false);
    expect(canDo('delete', 'running')).toBe(false);
    expect(canDo('cancel', 'completed')).toBe(false);
    expect(canDo('retry_failed', 'completed')).toBe(true);
  });
  it('wants a schedule time in the future, within 30 days', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    expect(scheduleProblem(new Date('2026-12-04T09:00:00Z'), now)).toBeTruthy();
    expect(scheduleProblem(new Date('bad'), now)).toBeTruthy();
    expect(scheduleProblem(new Date('2027-02-04T10:00:00Z'), now)).toBeTruthy();
    expect(scheduleProblem(new Date('2026-12-04T10:05:00Z'), now)).toBeNull();
  });
});

describe('pace and progress', () => {
  it('one message every 10 seconds is 6 a minute; 34 people take 5 and a half minutes', () => {
    expect(perMinute(10, 1)).toBe(6);
    expect(secondsToSend(34, 10, 1)).toBe(330);
    expect(perMinute(10, 5)).toBe(30);
    expect(secondsToSend(34, 10, 5)).toBe(60);
    expect(secondsToSend(0, 10, 1)).toBe(0);
  });
  it('the next slot is one full interval after the batch went', () => {
    expect(nextSlot(new Date('2026-12-04T10:00:03Z'), 10).toISOString()).toBe('2026-12-04T10:00:13.000Z');
  });
  it('progress is a share of the list and never above 100', () => {
    const c = countsFrom([{ status: 'sent', n: 3 }, { status: 'failed', n: 1 }, { status: 'pending', n: 4 }, { status: 'weird', n: 9 }]);
    expect(progressPercent(c)).toBe(50);
    expect(isFinished(c)).toBe(false);
    expect(isFinished(countsFrom([{ status: 'sent', n: 3 }, { status: 'skipped', n: 1 }]))).toBe(true);
    expect(progressPercent(countsFrom([]))).toBe(0);
  });
  it('pauses itself only after a full run of failures', () => {
    const n = CAMPAIGN_LIMITS.failuresBeforePause;
    expect(shouldAutoPause(Array(n).fill('failed'))).toBe(true);
    expect(shouldAutoPause([...Array(n - 1).fill('failed'), 'sent'])).toBe(false);
    expect(shouldAutoPause(Array(n - 1).fill('failed'))).toBe(false);
  });
});
