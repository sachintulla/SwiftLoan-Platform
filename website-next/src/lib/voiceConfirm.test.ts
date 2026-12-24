import { beforeEach, describe, expect, it } from 'vitest';
import { createConfirmHandshake } from './voiceConfirm';

let sound = 0;
let time = 0;
let gate: ReturnType<typeof createConfirmHandshake>;
const visitor = () => (sound += 12);
const agent = () => gate.agentTurnEnded();
beforeEach(() => {
  sound = 0;
  time = 1_000_000;
  gate = createConfirmHandshake(() => sound, () => time);
});

describe('confirmation handshake', () => {
  it('request, question, yes: allowed', () => {
    agent(); visitor(); agent(); visitor();
    expect(gate.allow('logout', true)).toBe(true);
  });
  it('a question spoken in several bursts is still one question', () => {
    agent(); visitor(); agent(); agent(); agent(); visitor();
    expect(gate.allow('logout', true)).toBe(true);
  });
  it('never on the first sentence, never without an answer, never without the flag', () => {
    agent(); visitor();
    expect(gate.allow('apply-offer', true)).toBe(false);
    agent();
    expect(gate.allow('apply-offer', true)).toBe(false);
    agent(); // a second burst is not an answer either
    expect(gate.allow('apply-offer', true)).toBe(false);
    visitor();
    expect(gate.allow('apply-offer', false)).toBe(false);
  });
  it('one question unlocks one action; that action may be pressed again in its dialog', () => {
    visitor(); agent(); visitor();
    expect(gate.allow('logout', true)).toBe(true);
    expect(gate.allow('apply-offer', true)).toBe(false);
    expect(gate.allow('logout', true)).toBe(true);
    time += 61_000;
    expect(gate.allow('logout', true)).toBe(false);
  });
  it('a click or a breath is not an answer', () => {
    visitor(); agent(); sound += 2;
    expect(gate.allow('logout', true)).toBe(false);
  });
  it('starts again with each call', () => {
    visitor(); agent(); visitor();
    gate.allow('logout', true);
    sound = 0;
    gate.reset();
    expect(gate.allow('logout', true)).toBe(false);
    visitor(); agent(); visitor();
    expect(gate.allow('logout', true)).toBe(true);
  });
});
