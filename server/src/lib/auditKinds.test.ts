import { describe, it, expect } from 'vitest';
import { auditKindOf, auditSummary, clientIp } from './auditKinds.js';
import { deriveAction } from './adminSecurity.js';

const kind = (method: string, path: string) => auditKindOf(method, deriveAction(method, path).action, path);

describe('auditKindOf: important admin actions only', () => {
  it('add / edit / delete', () => {
    expect(kind('POST', '/api/admin/test-numbers')).toBe('added');
    expect(kind('PATCH', '/api/admin/test-numbers/6f0e9b16-ff77-4ca4-9962-741326f77d3c')).toBe('edited');
    expect(deriveAction('PATCH', '/api/admin/test-numbers/cmxhcskue0000w4xkdelot8aq')).toEqual({ action: 'test-number.update', entity: 'test-number', entityId: 'cmxhcskue0000w4xkdelot8aq' });
    expect(kind('PUT', '/api/admin/timings')).toBe('edited');
    expect(kind('DELETE', '/api/admin/customers/6f0e9b16-ff77-4ca4-9962-741326f77d3c')).toBe('deleted');
    expect(kind('POST', '/api/admin/prequalifying-offers')).toBe('added');
  });
  it('removes and sends', () => {
    expect(kind('POST', '/api/admin/wa-campaigns/6f0e9b16-ff77-4ca4-9962-741326f77d3c/cancel')).toBe('deleted');
    expect(kind('POST', '/api/admin/support/6f0e9b16-ff77-4ca4-9962-741326f77d3c/reply')).toBe('sent');
    expect(kind('POST', '/api/notify')).toBe('sent');
  });
  it('a change of state counts as an edit', () => {
    expect(kind('POST', '/api/admin/wa-campaigns/6f0e9b16-ff77-4ca4-9962-741326f77d3c/start')).toBe('edited');
  });
  it('reads and routine writes are not recorded', () => {
    expect(kind('GET', '/api/admin/customers')).toBeNull();
    expect(kind('POST', '/api/admin/auth/refresh')).toBeNull();
    expect(kind('POST', '/api/admin/costs/meta/sync')).toBeNull();
    expect(kind('POST', '/api/admin/wa-campaigns/parse')).toBeNull();
  });
});

describe('auditSummary', () => {
  it('says what happened in words, naming the thing when the body does', () => {
    expect(auditSummary('deleted', 'customer.delete', 'customer')).toBe('Deleted customer');
    expect(auditSummary('edited', 'timing.update', 'timing', { key: 'install.schedule' })).toBe('Edited timing setting · install.schedule');
    expect(auditSummary('added', 'test-number.create', 'test-number', { phone: '9000000101' })).toBe('Added test number · 9000000101');
    expect(auditSummary('deleted', 'wa-campaign.cancel', 'wa-campaign')).toBe('Cancelled WhatsApp campaign');
    expect(auditSummary('edited', 'wa-campaign.start', 'wa-campaign')).toBe('Start · WhatsApp campaign');
  });
});

describe('clientIp', () => {
  it('uses the trusted address and drops the IPv6 prefix', () => {
    expect(clientIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientIp(undefined, '10.0.0.4')).toBe('10.0.0.4');
    expect(clientIp(null, null)).toBeNull();
    expect(clientIp('::1')).toBe('127.0.0.1');
  });
});
