// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ path: '/apply/step-1', replace: vi.fn() }));
vi.mock('next/navigation', () => {
  const router = { push() {}, replace: nav.replace };
  return { usePathname: () => nav.path, useRouter: () => router, useSearchParams: () => new URLSearchParams() };
});

const answer = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

// session.ts keeps the token in module memory: load it (and the gate) fresh for every case.
async function open(path: string, fetchMock: ReturnType<typeof vi.fn>) {
  nav.path = path;
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
  const { ApplySignInGate } = await import('./ApplySignInGate');
  const ui = <ApplySignInGate><p>the step</p></ApplySignInGate>;
  return { ...render(ui), ui };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => nav.replace.mockClear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('ApplySignInGate', () => {
  it.each(['step-1', 'step-2', 'step-3', 'finding', 'offers', 'compare', 'confirm', 'lender', 'success'])(
    'signed out on /apply/%s: hides the step and goes to sign-in', async (p) => {
      await open(`/apply/${p}`, answer(401));
      await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/apply'));
      expect(screen.queryByText('the step')).toBeNull();
    });

  it('shows the sign-in page once it opens', async () => {
    const { rerender, ui } = await open('/apply/step-1', answer(401));
    await waitFor(() => expect(nav.replace).toHaveBeenCalled());
    nav.path = '/apply';
    rerender(<div>{ui}</div>);
    expect(screen.getByText('the step')).toBeTruthy();
  });

  it.each(['/apply', '/apply/verify', '/apply/'])('never checks on %s', async (p) => {
    const f = answer(401);
    await open(p, f);
    await settle();
    expect(f).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['signed in', answer(200, { data: { accessToken: 'tok' } })],
    ['server error', answer(500)],
    ['too many requests', answer(429)],
    ['no connection', vi.fn(async () => { throw new TypeError('Failed to fetch'); })],
  ])('%s: stays on the step', async (_n, f) => {
    await open('/apply/step-2', f);
    await settle();
    expect(f).toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.getByText('the step')).toBeTruthy();
  });
});
