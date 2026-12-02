import { describe, expect, it, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  userFindMany: vi.fn(),
  customerFindMany: vi.fn(),
}));
vi.mock('./prisma.js', () => ({
  prisma: {
    user: { findMany: db.userFindMany },
    customer: { findMany: db.customerFindMany },
  },
}));

const f = await import('./listFilters.js');

beforeEach(() => {
  db.userFindMany.mockReset();
  db.customerFindMany.mockReset();
});

describe('buildLoanWhere', () => {
  it('defaults to genuine leads — hides technical failures', () => {
    expect(f.buildLoanWhere({})).toEqual({ AND: [{ NOT: f.aurixChipWhere('failed') }] });
    // allStatuses=1 is the escape that shows every status (incl. failed).
    expect(f.buildLoanWhere({ allStatuses: '1' })).toEqual({});
  });

  it('a chip status uses that chip\'s where; a raw stored status without a chip stays raw', () => {
    for (const k of f.AURIX_CHIP_KEYS) expect(f.buildLoanWhere({ status: k })).toEqual({ AND: [f.aurixChipWhere(k)] });
    expect(f.buildLoanWhere({ status: 'draft' })).toEqual({ status: 'draft' });
    expect(f.buildLoanWhere({ status: 'nonsense' })).toEqual({});
  });

  it('searches reference, name and mobile', () => {
    const w = f.buildLoanWhere({ search: '  98765 ' });
    expect(w.OR).toEqual([
      { ref: { contains: '98765', mode: 'insensitive' } },
      { user: { fullName: { contains: '98765', mode: 'insensitive' } } },
      { user: { phone: { contains: '98765' } } },
    ]);
  });

  it('ignores a blank search (still hides failures by default)', () => {
    expect(f.buildLoanWhere({ search: '   ' })).toEqual(f.buildLoanWhere({}));
  });

  it('takes the first value when a param is repeated', () => {
    expect(f.buildLoanWhere({ status: ['approved', 'draft'] })).toEqual({ AND: [f.aurixChipWhere('approved')] });
  });

  it('expresses each lenderResult over applied offers', () => {
    const lr = (r: string) => f.buildLoanWhere({ lenderResult: r, allStatuses: '1' }).AND;
    expect(lr('any')).toEqual([{ offers: { some: { applied: true } } }]);
    expect(lr('approved')).toEqual([
      { offers: { some: { applied: true, lenderStatus: 'approved' } } },
    ]);
    expect(lr('disbursed')).toEqual([
      { offers: { some: { applied: true, lenderStatus: 'disbursed' } } },
    ]);
  });

  it('counts failed as rejected, as the page summary does', () => {
    expect(f.buildLoanWhere({ lenderResult: 'rejected', allStatuses: '1' }).AND).toEqual([
      { offers: { some: { applied: true, lenderStatus: { in: ['rejected', 'failed'] } } } },
    ]);
  });

  it('in_progress includes applied offers with no status yet', () => {
    const and = f.buildLoanWhere({ lenderResult: 'in_progress', allStatuses: '1' }).AND as any[];
    const inner = and[0].offers.some;
    expect(inner.applied).toBe(true);
    expect(inner.OR).toEqual([
      { lenderStatus: null },
      { lenderStatus: { notIn: ['approved', 'disbursed', 'rejected', 'failed'] } },
    ]);
  });

  it('ignores an unknown lenderResult', () => {
    expect(f.buildLoanWhere({ lenderResult: 'weird' })).toEqual(f.buildLoanWhere({}));
  });

  it('applies a created-on date range and ignores invalid dates', () => {
    const w = f.buildLoanWhere({ from: '2026-10-01T00:00:00.000Z', to: '2026-10-31T23:59:59.999Z' });
    expect(w.createdAt).toEqual({ gte: new Date('2026-10-01T00:00:00.000Z'), lte: new Date('2026-10-31T23:59:59.999Z') });
    expect(f.buildLoanWhere({ from: 'not a date', to: 'also not' })).toEqual(f.buildLoanWhere({}));
    expect(f.buildLoanWhere({ from: 'not a date', to: '2026-10-31T00:00:00.000Z' }).createdAt)
      .toEqual({ lte: new Date('2026-10-31T00:00:00.000Z') });
  });
});

/**
 * A tiny in-memory reading of the Prisma where shapes the Aurix chips use (AND / OR / NOT, status, offers.some with
 * applied + lenderStatus eq / in / notIn / null), so the chip wheres can be checked against fixtures without a database.
 */
type Fx = { status: string; offers: { applied: boolean; lenderStatus: string | null }[] };
function matchField(v: unknown, cond: any): boolean {
  if (cond === null) return v === null;
  if (typeof cond !== 'object') return v === cond;
  if ('in' in cond) return v !== null && cond.in.includes(v);
  if ('notIn' in cond) return v !== null && !cond.notIn.includes(v); // SQL: NOT IN skips NULL
  if ('not' in cond) return v !== cond.not;
  throw new Error('unsupported ' + JSON.stringify(cond));
}
function matchOffer(o: Fx['offers'][number], w: any): boolean {
  return Object.entries(w).every(([k, c]) =>
    k === 'OR' ? (c as any[]).some((x) => matchOffer(o, x)) : matchField((o as any)[k], c));
}
function matches(a: Fx, w: any): boolean {
  return Object.entries(w).every(([k, c]: [string, any]) => {
    if (k === 'AND') return (c as any[]).every((x) => matches(a, x));
    if (k === 'OR') return (c as any[]).some((x) => matches(a, x));
    if (k === 'NOT') return (Array.isArray(c) ? c : [c]).every((x: any) => !matches(a, x));
    if (k === 'status') return matchField(a.status, c);
    if (k === 'offers') return a.offers.some((o) => matchOffer(o, c.some));
    throw new Error('unsupported key ' + k);
  });
}
const off = (lenderStatus: string | null, applied = true) => ({ applied, lenderStatus });

describe('Aurix chips (one place for the list and the counts)', () => {
  const STORED = ['draft', 'pan_pending', 'prequalifying', 'offers_ready', 'handoff', 'under_review', 'approved', 'rejected', 'disbursed', 'closed', 'failed'];
  const OFFER_SETS: Fx['offers'][] = [
    [], [off('offers_ready', false)], [off(null)], [off('offers_ready')], [off('handoff')], [off('under_review')],
    [off('approved')], [off('disbursed')], [off('closed')], [off('rejected')], [off('failed')],
    [off('handoff'), off('offers_ready')], [off('handoff'), off('under_review')], [off('rejected'), off('under_review')],
    [off('rejected'), off('handoff')], [off('rejected'), off('failed')], [off('approved'), off('disbursed')],
    [off('under_review'), off('rejected', false)], [off('rejected'), off('handoff', false)],
  ];
  const fixtures: Fx[] = STORED.flatMap((status) => OFFER_SETS.map((offers) => ({ status, offers })));

  it('puts every application in exactly one chip, the one aurixChipOf names', () => {
    for (const a of fixtures) {
      const hits = f.AURIX_CHIP_KEYS.filter((k) => matches(a, f.aurixChipWhere(k)));
      expect(hits, JSON.stringify(a)).toEqual([f.aurixChipOf(a)]);
    }
  });

  it('the default list is everything but the Failed chip', () => {
    for (const a of fixtures) expect(matches(a, f.buildLoanWhere({}))).toBe(f.aurixChipOf(a) !== 'failed');
  });

  it('an applied offer decides by the lender\'s furthest progress, not the stored status', () => {
    expect(f.aurixChipOf({ status: 'offers_ready', offers: [off('offers_ready')] })).toBe('handoff');
    expect(f.aurixChipOf({ status: 'offers_ready', offers: [off('under_review')] })).toBe('under_review');
    expect(f.aurixChipOf({ status: 'rejected', offers: [off('handoff')] })).toBe('handoff');
    expect(f.aurixChipOf({ status: 'rejected', offers: [off('under_review')] })).toBe('under_review');
    expect(f.aurixChipOf({ status: 'rejected', offers: [off('rejected')] })).toBe('lender_rejected');
    expect(f.aurixChipOf({ status: 'rejected', offers: [off('failed')] })).toBe('lender_rejected');
    expect(f.aurixChipOf({ status: 'under_review', offers: [off('rejected'), off('under_review')] })).toBe('under_review');
    expect(f.aurixChipOf({ status: 'handoff', offers: [off(null)] })).toBe('handoff');
    expect(f.aurixChipOf({ status: 'under_review', offers: [off('approved'), off('disbursed')] })).toBe('disbursed');
    expect(f.aurixChipOf({ status: 'under_review', offers: [off('closed')] })).toBe('disbursed');
  });

  it('with no applied offer the stored status decides', () => {
    expect(f.aurixChipOf({ status: 'rejected', offers: [] })).toBe('rejected');
    expect(f.aurixChipOf({ status: 'offers_ready', offers: [off('handoff', false)] })).toBe('offers_ready');
    expect(f.aurixChipOf({ status: 'pan_pending', offers: [] })).toBe('filling');
    expect(f.aurixChipOf({ status: 'failed', offers: [] })).toBe('failed');
    expect(f.aurixChipOf({ status: 'under_review', offers: [] })).toBe('under_review');
  });
});

describe('loanLenderSummary', () => {
  it('shows a dash when no lender was applied to', () => {
    expect(f.loanLenderSummary([])).toBe('-');
    expect(f.loanLenderSummary(undefined)).toBe('-');
  });

  it('matches the page wording', () => {
    expect(f.loanLenderSummary([{ lenderStatus: 'rejected' }])).toBe('1 lender - 1 Rejected');
    expect(f.loanLenderSummary([
      { lenderStatus: 'disbursed' }, { lenderStatus: 'approved' }, { lenderStatus: 'failed' }, { lenderStatus: null },
    ])).toBe('4 lenders - 1 Active, 1 Approved, 1 Rejected, 1 in progress');
  });
});

describe('buildRevasureWhere', () => {
  it('defaults to genuine leads only (Revasure actually responded)', () => {
    expect(f.buildRevasureWhere({})).toEqual({ status: { in: ['success', 'duplicate', 'ineligible', 'low_income'] } });
  });

  it('counts every status when allStatuses is set (for the stat tiles)', () => {
    expect(f.buildRevasureWhere({ allStatuses: '1' })).toEqual({});
  });

  it('passes a specific status through (chip overrides the genuine default)', () => {
    expect(f.buildRevasureWhere({ status: 'failed' })).toEqual({ status: 'failed' });
  });

  it('searches lead ids, plus customers resolved by the caller', () => {
    expect(f.buildRevasureWhere({ search: 'abc' }, ['u1', 'u2']).OR).toEqual([
      { sourceLeadId: { contains: 'abc', mode: 'insensitive' } },
      { leadId: { contains: 'abc', mode: 'insensitive' } },
      { userId: { in: ['u1', 'u2'] } },
    ]);
  });

  it('leaves out the customer clause when no user matched', () => {
    const or = f.buildRevasureWhere({ search: 'abc' }, []).OR as unknown[];
    expect(or).toHaveLength(2);
  });

  it('filters on updatedAt', () => {
    expect(f.buildRevasureWhere({ from: '2026-10-01T00:00:00.000Z' }).updatedAt)
      .toEqual({ gte: new Date('2026-10-01T00:00:00.000Z') });
  });
});

describe('buildYubiWhere', () => {
  it('is always Yubi-only and genuine applicants only', () => {
    expect(f.buildYubiWhere({})).toEqual({ provider: 'ympl', appliedAt: { not: null } });
    expect(f.buildYubiWhere({ applied: '1' })).toEqual({ provider: 'ympl', appliedAt: { not: null } });
  });

  it('cannot be relaxed to show pre-warm (Aurix-application) rows via applied=0', () => {
    // The pre-warm rows are dormant Aurix applications, not Yubi leads, so the
    // escape hatch is gone: the guard holds whatever `applied` is passed.
    expect(f.buildYubiWhere({ applied: '0' })).toEqual({ provider: 'ympl', appliedAt: { not: null } });
    expect(f.buildYubiWhere({ applied: 'false' })).toEqual({ provider: 'ympl', appliedAt: { not: null } });
  });

  it('filters status on lastStatus', () => {
    expect(f.buildYubiWhere({ status: 'REJECTED' }).lastStatus).toBe('REJECTED');
  });

  it('combines the applied rule with the date range on appliedAt', () => {
    expect(f.buildYubiWhere({ from: '2026-10-01T00:00:00.000Z' }).appliedAt)
      .toEqual({ not: null, gte: new Date('2026-10-01T00:00:00.000Z') });
  });

  it('searches by the customers the caller resolved, and matches nobody when none did', () => {
    expect(f.buildYubiWhere({ search: 'asha' }, ['u9']).userId).toEqual({ in: ['u9'] });
    expect(f.buildYubiWhere({ search: 'asha' }, []).userId).toEqual({ in: [] });
    expect(f.buildYubiWhere({ search: 'asha' }).userId).toEqual({ in: [] });
  });
});

describe('buildCustomerExportWhere', () => {
  it('accepts every funnel stage plus rejected and lost', () => {
    for (const stage of ['lead_captured', 'kyc_started', 'disbursed', 'rejected', 'lost']) {
      expect(f.buildCustomerExportWhere({ stage }).currentStage).toBe(stage);
    }
  });

  it('ignores an unknown stage, as the list does', () => {
    expect(f.buildCustomerExportWhere({ stage: 'nope' })).toEqual({});
  });

  it('maps source and campaign', () => {
    expect(f.buildCustomerExportWhere({ source: 'app', campaignId: 'c1' })).toEqual({ firstSource: 'app', campaignId: 'c1' });
  });

  it('searches name, mobile and email', () => {
    expect(f.buildCustomerExportWhere({ search: 'Asha' }).OR).toEqual([
      { name: { contains: 'Asha', mode: 'insensitive' } },
      { phone: { contains: 'Asha' } },
      { email: { contains: 'Asha', mode: 'insensitive' } },
    ]);
  });

  it('filters the joined date range and ignores invalid dates', () => {
    expect(f.buildCustomerExportWhere({ from: '2026-10-01T00:00:00.000Z', to: 'bad' }).createdAt)
      .toEqual({ gte: new Date('2026-10-01T00:00:00.000Z') });
  });

  it('adds the inactivity rule only for a positive number of minutes', () => {
    expect(f.buildCustomerExportWhere({ stalledMinutes: '0' }).events).toBeUndefined();
    expect(f.buildCustomerExportWhere({ stalledMinutes: 'x' }).events).toBeUndefined();
    const w = f.buildCustomerExportWhere({ stalledMinutes: '60' });
    expect((w.events as any).none.channel).toEqual({ in: ['website', 'app'] });
    expect(w.AND).toEqual([{ currentStage: { notIn: ['rejected', 'disbursed', 'lost'] } }]);
  });
});

describe('redactRevasurePayload', () => {
  it('drops pan, aadhaar, otp, password and token keys at any depth', () => {
    const body = {
      first_name: 'Asha',
      pan: 'ABCDE1234F',
      PAN_Number: 'ABCDE1234F',
      aadhaar_number: '1234',
      applicant: { otp: '123456', city: 'Pune', nested: { access_token: 'x', loan_amount: 100000 } },
      people: [{ name: 'A', Aadhar: '1' }, { name: 'B', password: 'p' }],
    };
    expect(f.redactRevasurePayload(body)).toEqual({
      first_name: 'Asha',
      applicant: { city: 'Pune', nested: { loan_amount: 100000 } },
      people: [{ name: 'A' }, { name: 'B' }],
    });
  });

  it('leaves other keys and plain values alone', () => {
    expect(f.redactRevasurePayload({ status: 'ok', n: 1, ok: true, none: null })).toEqual({ status: 'ok', n: 1, ok: true, none: null });
    expect(f.redactRevasurePayload(null)).toBeNull();
    expect(f.redactRevasurePayload('text')).toBe('text');
  });

  it('does not change the input', () => {
    const body = { pan: 'x', keep: { otp: '1', a: 1 } };
    f.redactRevasurePayload(body);
    expect(body).toEqual({ pan: 'x', keep: { otp: '1', a: 1 } });
  });
});

describe('export columns', () => {
  it('never include a forbidden field', () => {
    for (const headers of [f.LOAN_CSV_HEADERS, f.REVASURE_CSV_HEADERS, f.YUBI_CSV_HEADERS]) {
      for (const h of headers) expect(h).not.toMatch(f.FORBIDDEN_EXPORT_COLUMN);
    }
  });

  it('the guard itself catches the fields we must never export', () => {
    for (const bad of ['pan', 'panNumber', 'panEnc', 'aadhaarLast4', 'otp', 'requestBody', 'responseBody', 'accessToken']) {
      expect(bad).toMatch(f.FORBIDDEN_EXPORT_COLUMN);
    }
  });

  it('row builders match their headers in length', () => {
    const now = new Date('2026-10-27T10:00:00Z');
    expect(f.loanCsvRow({
      ref: 'SL-1', loanType: 'personal', amount: 100000, status: 'approved', createdAt: now,
      user: { fullName: 'Asha', phone: '9876543210' }, offers: [],
    })).toHaveLength(f.LOAN_CSV_HEADERS.length);
    expect(f.revasureCsvRow({
      sourceLeadId: 's', leadId: null, status: 'failed', httpStatus: 500, message: null, lastError: 'boom', updatedAt: now,
    }, null)).toHaveLength(f.REVASURE_CSV_HEADERS.length);
    expect(f.yubiCsvRow({ appliedLender: 'X', lastStatus: null, status: 'created', appliedAt: now }, null))
      .toHaveLength(f.YUBI_CSV_HEADERS.length);
  });

  it('cuts the Revasure message to 300 characters and falls back to the last error', () => {
    const long = 'x'.repeat(500);
    const row = f.revasureCsvRow({
      sourceLeadId: 's', leadId: 'L', status: 'failed', httpStatus: 400, message: long, lastError: null, updatedAt: new Date(),
    }, { name: 'Asha', phone: '9876543210' });
    expect((row[6] as string).length).toBe(300);
    const fallback = f.revasureCsvRow({
      sourceLeadId: 's', leadId: null, status: 'failed', httpStatus: null, message: null, lastError: 'timeout', updatedAt: new Date(),
    }, null);
    expect(fallback[6]).toBe('timeout');
  });

  it('puts the lender summary in the loans row', () => {
    const row = f.loanCsvRow({
      ref: 'SL-1', loanType: 'personal', amount: 50000, status: 'rejected', createdAt: new Date(),
      user: null, offers: [{ lenderStatus: 'rejected' }],
    });
    expect(row[6]).toBe('1 lender - 1 Rejected');
  });
});

describe('pickFilters', () => {
  it('keeps only the keys a list understands and drops blanks', () => {
    expect(f.pickFilters('loans', { status: 'approved', search: ' ', lenderResult: 'rejected', applied: '1', evil: 'x' }))
      .toEqual({ status: 'approved', lenderResult: 'rejected' });
    expect(f.pickFilters('yubi', { applied: '0', lenderResult: 'rejected' })).toEqual({ applied: '0' });
    expect(f.pickFilters('revasure', { status: 'failed', applied: '0' })).toEqual({ status: 'failed' });
  });

  it('ignores values that are not strings', () => {
    expect(f.pickFilters('loans', { status: { $ne: 'x' } as any })).toEqual({});
  });
});

describe('findUserIdsBySearch', () => {
  it('does not query when there is no search', async () => {
    expect(await f.findUserIdsBySearch(undefined)).toBeUndefined();
    expect(db.userFindMany).not.toHaveBeenCalled();
  });

  it('looks up name and mobile, capped', async () => {
    db.userFindMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    expect(await f.findUserIdsBySearch('asha')).toEqual(['u1', 'u2']);
    const arg = db.userFindMany.mock.calls[0][0];
    expect(arg.take).toBe(2000);
    expect(arg.where.OR).toHaveLength(3);
  });
});

describe('personsByUserId', () => {
  it('joins the user and the customer', async () => {
    db.userFindMany.mockResolvedValue([
      { id: 'u1', fullName: 'Asha Rao', firstName: 'Asha', phone: '9876543210' },
      { id: 'u2', fullName: null, firstName: null, phone: '9000000000' },
    ]);
    db.customerFindMany.mockResolvedValue([{ id: 'c1', userId: 'u1', name: 'A', phone: '9876543210' }]);
    const m = await f.personsByUserId(['u1', 'u2', 'u1', null]);
    expect(m.get('u1')).toEqual({ id: 'c1', name: 'Asha Rao', phone: '9876543210' });
    expect(m.get('u2')).toEqual({ id: null, name: null, phone: '9000000000' });
  });
});

describe('people who asked for an OTP and never entered it are never counted or listed (owner, 2026-12-02)', () => {
  const requested = { AND: [{ events: { some: { name: 'otp_requested' } } }, { events: { none: { name: 'otp_verified' } } }] };
  it('always leaves them out; there is no view that shows them', () => {
    for (const v of [undefined, 'nonsense', 'unverified', 'all', 'verified']) expect(f.customerOtpWhere(v)).toEqual({ NOT: requested });
  });
  it('the account rule is a proven number', () => {
    expect(f.VERIFIED_USER).toEqual({ phoneVerified: true });
  });
  it('the raw-SQL twin checks the same two events on the customer', () => {
    const sql = f.VERIFIED_CUSTOMER_SQL.sql;
    expect(sql).toContain(`je."name" = 'otp_requested'`);
    expect(sql).toContain(`AND NOT EXISTS`);
    expect(sql).toContain(`je."name" = 'otp_verified'`);
    expect(sql.trim().startsWith('NOT (')).toBe(true);
  });
});
