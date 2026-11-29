import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DASHBOARDS, dashboardsPayload, stripMention } from './slackBot.js';

const ADMIN_PAGES = fileURLToPath(new URL('../../../admin/src/app/(dash)/', import.meta.url));

describe('the assistant\'s dashboard list', () => {
  it('names only admin pages that exist', () => {
    const missing = DASHBOARDS.map(([, path]) => path.split('?')[0]).filter((dir) => !existsSync(`${ADMIN_PAGES}${dir}/page.tsx`));
    expect(missing, 'remove or rename these in DASHBOARDS (lib/slackBot.ts)').toEqual([]);
  });
  it('does not list the pages removed on 23 Nov 2026', () => {
    const paths = DASHBOARDS.map(([, path]) => path);
    for (const gone of ['onboarding', 'leads', 'messages', 'calls', 'analytics']) expect(paths).not.toContain(gone);
  });
  it('gives links only when the admin address is set, never localhost', () => {
    expect(dashboardsPayload('')[0]).toEqual({ name: 'Dashboard', about: expect.any(String) });
    expect(dashboardsPayload(undefined).every((d) => !('url' in d) || !String(d.url).includes('localhost'))).toBe(true);
    expect(dashboardsPayload('https://admin.example.test/')[1]).toMatchObject({ url: 'https://admin.example.test/customers' });
  });
});

describe('stripMention', () => {
  it('removes the bot mention and tidies spaces', () => {
    expect(stripMention('<@U012ABC>   how many   downloads today?')).toBe('how many downloads today?');
  });
});
