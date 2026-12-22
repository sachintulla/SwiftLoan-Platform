// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { linkedTicketId, rememberTicketLink, takeTicketReturn } from './ticketLink';

describe('linkedTicketId', () => {
  it('reads the ticket named in the link', () => {
    expect(linkedTicketId('?ticket=cmabc123xyz')).toBe('cmabc123xyz');
    expect(linkedTicketId('?utm_source=mail&ticket=abc-123_Z')).toBe('abc-123_Z');
  });
  it('is null when there is no ticket or it is not a plain id', () => {
    expect(linkedTicketId('')).toBeNull();
    expect(linkedTicketId('?ticket=')).toBeNull();
    expect(linkedTicketId('?ticket=a%20b')).toBeNull();
    expect(linkedTicketId('?ticket=<script>')).toBeNull();
    expect(linkedTicketId(`?ticket=${'a'.repeat(65)}`)).toBeNull();
  });
});

describe('a ticket link followed while signed out', () => {
  it('is kept through the login and used once', () => {
    rememberTicketLink('/account/support', '?ticket=abc-123');
    expect(takeTicketReturn()).toBe('/account/support?ticket=abc-123');
    expect(takeTicketReturn()).toBeNull();
  });
  it('nothing is kept for another page or a link with no ticket', () => {
    rememberTicketLink('/account/profile', '?ticket=abc-123');
    rememberTicketLink('/account/support', '');
    rememberTicketLink('/account/support', '?ticket=a%20b');
    expect(takeTicketReturn()).toBeNull();
  });
});
