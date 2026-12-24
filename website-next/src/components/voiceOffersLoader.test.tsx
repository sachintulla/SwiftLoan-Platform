// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The offers loader must never make Ruby take a turn: she used to speak her own "say nothing" instruction aloud ("stop speech").
// Mounts the real widget, presses the real button through her tool, and counts what is sent to her.
let path = '/apply/step-3';
vi.mock('next/navigation', () => ({
  usePathname: () => path,
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.stubEnv('NEXT_PUBLIC_API_BASE', 'http://localhost:9/api');

type Voice = {
  ws: unknown; conversationId: string; status: string;
  debugSimulateToolCall(name: string, args?: Record<string, unknown>): Promise<void>;
};
type Sent = { type: string; page_context?: { currentPage: { key: string } }; result?: { pathAfter?: string; heading?: string; reason?: string; still_checking?: boolean } };

beforeEach(() => {
  path = '/apply/step-3';
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: 20, height: 20, top: 0, left: 0, right: 20, bottom: 20, x: 0, y: 0, toJSON() {} }) as DOMRect;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
  Object.defineProperty(document.body, 'innerText', { configurable: true, get: () => document.body.textContent });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function start() {
  const { default: VoiceWidget } = await import('./VoiceWidget');
  const sent: Sent[] = [];
  const ui = (heading: string, onClick?: () => void) => (<><main><h1>{heading}</h1>{onClick ? <button onClick={onClick}>See my offers</button> : null}</main><VoiceWidget /></>);
  let view: ReturnType<typeof render>;
  const go = (p: string, heading: string) => { path = p; view.rerender(ui(heading)); };
  const onPress = vi.fn();
  view = render(ui('Optional details', () => onPress()));
  const voice = (window as unknown as { __swiftloanVoice: Voice }).__swiftloanVoice;
  Object.assign(voice, { ws: { readyState: WebSocket.OPEN, send: (m: string) => sent.push(JSON.parse(m)), close() {} }, conversationId: 'c1', status: 'listening' });
  const pages = () => sent.filter((m) => m.type === 'client-tools-update').map((m) => m.page_context!.currentPage.key);
  return { voice, sent, go, onPress, pages };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Ruby while the offers load', () => {
  it('no note sent to her contains stage directions she could read aloud', async () => {
    const { readFileSync } = await import('node:fs');
    const notes = readFileSync('src/components/VoiceWidget.tsx', 'utf8').split('\n').filter((l) => /^\s*(note|purpose|message):|purpose:/.test(l));
    expect(notes.length).toBeGreaterThan(5);
    for (const n of notes) expect(n).not.toMatch(/stop (speech|speaking|talking)|say nothing|stay silent/i);
  });

  it('her own press ends once, on the offers page, with nothing sent for the loader', async () => {
    const t = await start();
    t.onPress.mockImplementation(() => {
      setTimeout(() => t.go('/apply/finding', 'Finding offers…'), 50);
      setTimeout(() => t.go('/apply/offers', 'Your offers'), 5000);
    });
    await t.voice.debugSimulateToolCall('press_button', { label: 'See my offers' });
    await wait(1500);
    expect(t.onPress).toHaveBeenCalledTimes(1);
    const results = t.sent.filter((m) => m.type === 'client-tool-result');
    expect(results).toHaveLength(1);
    expect(results[0].result).toMatchObject({ pathAfter: '/apply/offers', heading: 'Your offers' });
    expect(t.pages()).toEqual(['apply_offers']);
  }, 20_000);

  it('a slow lender check is answered before Ello gives up on the call, then the offers are reported once they open', async () => {
    const t = await start();
    t.onPress.mockImplementation(() => { setTimeout(() => t.go('/apply/finding', 'Finding offers…'), 50); });
    const from = Date.now();
    await t.voice.debugSimulateToolCall('press_button', { label: 'See my offers' });
    expect(Date.now() - from).toBeLessThan(9000);
    const results = t.sent.filter((m) => m.type === 'client-tool-result');
    expect(results).toHaveLength(1);
    expect(results[0].result).toMatchObject({ success: true, still_checking: true });
    await wait(1200);
    expect(t.pages()).toEqual([]);
    t.go('/apply/offers', 'Your offers');
    await wait(1500);
    expect(new Set(t.pages())).toEqual(new Set(['apply_offers']));
  }, 20_000);

  it('a marked step button waits for a real yes, but a disabled one says why at once', async () => {
    const t = await start();
    const btn = document.querySelector('main button') as HTMLButtonElement;
    btn.dataset.voiceGate = 'see-offers';
    await t.voice.debugSimulateToolCall('press_button', { label: 'See my offers', user_confirmed: true });
    expect(t.onPress).not.toHaveBeenCalled();
    btn.disabled = true;
    await t.voice.debugSimulateToolCall('press_button', { label: 'See my offers', user_confirmed: true });
    expect(t.sent.filter((m) => m.type === 'client-tool-result').map((m) => m.result!.reason)).toEqual(['needs_confirmation', 'disabled']);
  });

  it('the visitor pressing it by hand: silent on the loader, one update when the offers open', async () => {
    const t = await start();
    t.go('/apply/finding', 'Finding offers…');
    await wait(2500);
    expect(t.sent).toEqual([]);
    t.go('/apply/offers', 'Your offers');
    await wait(1500);
    expect(t.pages().length).toBeGreaterThan(0);
    expect(new Set(t.pages())).toEqual(new Set(['apply_offers']));
  }, 20_000);
});
