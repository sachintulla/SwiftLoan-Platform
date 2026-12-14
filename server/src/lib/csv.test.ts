import { describe, it, expect } from 'vitest';
import { csvCell, istDateTime, toCsv } from './csv.js';

describe('CSV dates are India time (SL-116)', () => {
  it('writes a date as India time, to the second', () => {
    expect(istDateTime(new Date('2026-12-10T07:01:05.000Z'))).toBe('2026-12-10 12:31:05');
    expect(csvCell(new Date('2026-12-09T20:00:00.000Z'))).toBe('2026-12-10 01:30:00'); // after midnight in India = next day
  });
  it('leaves other values and the formula guard as they were', () => {
    expect(csvCell('=cmd')).toBe("'=cmd");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(toCsv(['a'], [[null]])).toBe('a\r\n');
  });
});
