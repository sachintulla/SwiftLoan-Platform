// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElloAgent } from './ello-agent';
import { isSilenceMarker } from './silenceMarker';

describe('silence words the model writes when it has nothing to say', () => {
  it.each(['(No speech)', '<no speech>{pause}', '[silence]', 'Stop speech', 'Stop speech.', '(stop speaking)', 'Say nothing.', 'no_speech', '(silent)', 'Stay silent', '<no speech> (thinking)', 'Stop speech. Stop speech.', 'response:fill_field{applied:65,000,field:Monthly income (₹),success:true}', 'call:press_button{label:Continue}'])('%s is dropped', (t) => {
    expect(isSilenceMarker(t)).toBe(true);
  });
  it.each(['', 'You have three offers.', 'Stop speaking to that lender and choose another?', 'No, speech is fine.', 'Silence your phone if you like.', 'There is no pause in your EMI.', 'I can stay quiet while you read.', 'नमस्ते', 'In response: yes, you can (if you like).', 'Call: 14416 is free.'])('"%s" is kept', (t) => {
    expect(isSilenceMarker(t)).toBe(false);
  });
});

describe('a loading page is never sent as a turn', () => {
  afterEach(() => vi.useRealTimers());
  const setup = () => {
    vi.useFakeTimers();
    const agent = new ElloAgent({ sessionUrl: 'http://localhost' });
    const sent: Array<{ type: string; page_context: { page: string } }> = [];
    const inner = agent as unknown as { ws: unknown; conversationId: string; status: string; handleMessage(raw: string): Promise<void>; purgePlayback(): void };
    inner.ws = { readyState: WebSocket.OPEN, send: (m: string) => sent.push(JSON.parse(m)) };
    inner.conversationId = 'c1';
    inner.status = 'listening';
    let ctx: Record<string, unknown> = {};
    agent.registerPageContext(() => ctx);
    return { agent, inner, sent, page: (page: string, loading: boolean) => { ctx = { page, loading }; } };
  };

  it('skips the loader and sends the offers after it', async () => {
    const { agent, sent, page } = setup();
    page('Finding offers', true);
    agent.updatePageContext({ immediate: true });
    agent.updatePageContext();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toHaveLength(0);
    page('Your offers', false);
    agent.updatePageContext({ urgent: true, immediate: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.map((m) => m.page_context.page)).toEqual(['Your offers']);
  });

  it('cuts a spoken silence word and does not show it, but leaves real lines and the visitor alone', async () => {
    const { agent, inner } = setup();
    const purge = vi.spyOn(inner, 'purgePlayback').mockImplementation(() => undefined);
    const shown: unknown[] = [];
    agent.on('transcript', (t) => shown.push(t));
    const say = (source: string, text: string) => inner.handleMessage(JSON.stringify({ type: 'conversation-text', data: { source, text } }));
    await say('agent', 'Stop speech');
    expect(purge).toHaveBeenCalledTimes(1);
    await say('agent', 'You have three offers.');
    await say('user', 'silence');
    expect(purge).toHaveBeenCalledTimes(1);
    expect(shown).toEqual([{ role: 'agent', text: 'You have three offers.' }, { role: 'user', text: 'silence' }]);
  });
});
