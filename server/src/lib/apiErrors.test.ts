import { describe, it, expect } from 'vitest';
import { buildApiErrorWhere, statusClassWhere, classifyRow, isNoiseRow, baseErrorWhere, facetWheres, IS_ERROR, IS_NOISE, NOT_NOISE } from './apiErrors.js';

describe('buildApiErrorWhere', () => {
  it('always constrains to errors, and returns the bare condition when everything is asked for', () => {
    expect(buildApiErrorWhere({ includeNoise: true })).toEqual(IS_ERROR);
  });

  it('leaves our own expired-login (401) and rate-limit (429) rows out unless asked', () => {
    expect(buildApiErrorWhere({})).toEqual({ AND: [IS_ERROR, NOT_NOISE] });
    expect(baseErrorWhere(false)).toEqual({ AND: [IS_ERROR, NOT_NOISE] });
    expect(baseErrorWhere(true)).toEqual(IS_ERROR);
  });

  it('counts only INBOUND 401 / 429 as routine: a lender refusing us is a real failure', () => {
    expect(isNoiseRow({ direction: 'inbound', status: 401 })).toBe(true);
    expect(isNoiseRow({ direction: 'inbound', status: 429 })).toBe(true);
    expect(isNoiseRow({ direction: 'outbound', status: 401 })).toBe(false);
    expect(isNoiseRow({ direction: 'outbound', status: 429 })).toBe(false);
    expect(isNoiseRow({ direction: 'inbound', status: 400 })).toBe(false);
    expect(isNoiseRow({ direction: 'inbound', status: 500 })).toBe(false);
    expect(isNoiseRow({ direction: 'outbound', status: null })).toBe(false);
  });

  it('ANDs each chosen filter onto the error condition', () => {
    const w = buildApiErrorWhere({ direction: 'outbound', target: 'aurix', q: 'offers', includeNoise: true });
    expect(w).toEqual({
      AND: [
        IS_ERROR,
        { direction: 'outbound' },
        { target: 'aurix' },
        { url: { contains: 'offers', mode: 'insensitive' } },
      ],
    });
  });

  it('builds a date range when from/to are given', () => {
    const from = new Date('2026-11-01T00:00:00Z');
    const to = new Date('2026-11-02T00:00:00Z');
    expect(buildApiErrorWhere({ from, to, includeNoise: true })).toEqual({ AND: [IS_ERROR, { createdAt: { gte: from, lte: to } }] });
  });
});

describe('statusClassWhere', () => {
  it('maps each class to its status range', () => {
    expect(statusClassWhere('4xx')).toEqual({ status: { gte: 400, lt: 500 } });
    expect(statusClassWhere('5xx')).toEqual({ status: { gte: 500 } });
    expect(statusClassWhere('errored')).toEqual({ error: { not: null }, OR: [{ status: null }, { status: { lt: 400 } }] });
  });
});

describe('classifyRow', () => {
  it('ranks 5xx over 4xx over a bare error', () => {
    expect(classifyRow({ status: 503, error: null })).toBe('5xx');
    expect(classifyRow({ status: 401, error: null })).toBe('4xx');
    expect(classifyRow({ status: null, error: 'ECONNREFUSED' })).toBe('errored');
    expect(classifyRow({ status: 200, error: null })).toBe('ok');
  });
});

describe('facetWheres (tiles = list totals)', () => {
  const f = { direction: 'outbound' as const, target: 'aurix', statusClass: '5xx' as const, q: 'offers', from: new Date('2026-11-01T00:00:00Z'), to: null };

  it('counts each class with exactly the where the list uses when that class is chosen', () => {
    const w = facetWheres(f);
    for (const c of w.byClass) expect(c.where).toEqual(buildApiErrorWhere({ ...f, statusClass: c.statusClass }));
  });

  it('counts the total with the list where minus the status class, under the other filters', () => {
    expect(facetWheres(f).total).toEqual(buildApiErrorWhere({ ...f, statusClass: null }));
  });

  it('keeps the other targets and directions listed while one is chosen', () => {
    const w = facetWheres(f);
    expect(w.byTarget).toEqual(buildApiErrorWhere({ ...f, statusClass: null, target: null }));
    expect(w.byDirection).toEqual(buildApiErrorWhere({ ...f, statusClass: null, direction: null }));
  });

  it('counts the hidden routine refusals under the same filters', () => {
    expect(facetWheres({}).noise).toEqual({ AND: [IS_ERROR, IS_NOISE] });
  });
});

describe('status classes split every error exactly once (same rule as classifyRow)', () => {
  const rows = [
    { status: 503, error: null }, { status: 500, error: 'boom' }, { status: 404, error: null }, { status: 400, error: 'bad' },
    { status: null, error: 'ECONNREFUSED' }, { status: 200, error: 'parse failed' }, { status: 302, error: 'x' },
  ];
  const matches = (where: Record<string, any>, r: { status: number | null; error: string | null }): boolean => {
    if (where.AND) return where.AND.every((w: any) => matches(w, r));
    if (where.OR) { const { OR, ...rest } = where; return OR.some((w: any) => matches(w, r)) && matches(rest, r); }
    return Object.entries(where).every(([k, v]: [string, any]) => {
      const val = (r as any)[k];
      if (v === null) return val == null;
      if (v && typeof v === 'object') {
        if ('not' in v) return val != null;
        if (val == null) return false;
        return (v.gte == null || val >= v.gte) && (v.lt == null || val < v.lt);
      }
      return val === v;
    });
  };
  it('puts each row in the class classifyRow gives it, and in no other', () => {
    for (const r of rows) {
      const hits = (['4xx', '5xx', 'errored'] as const).filter((c) => matches(statusClassWhere(c), r));
      expect(hits).toEqual([classifyRow(r)]);
    }
  });
});
