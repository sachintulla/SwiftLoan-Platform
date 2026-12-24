import { confirmOrHandBack } from '../src/voice/tools';
import { subscribeConfirmationRequests } from '../src/voice/ui/confirmationBridge';

// The pop-up only the user can answer must never hold the agent's action open (Skip / Log out, 2026-12-24).
describe('confirmOrHandBack', () => {
  let answer: ((yes: boolean) => void) | null = null;
  let stop: () => void;
  beforeEach(() => {
    jest.useFakeTimers();
    answer = null;
    stop = subscribeConfirmationRequests(r => { if (r) answer = r.resolve; });
  });
  afterEach(() => { stop(); jest.useRealTimers(); });
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  it('answers "waiting" when nobody taps, and still runs on a late yes', async () => {
    const run = jest.fn();
    const p = confirmOrHandBack('Skip this step?', undefined, run);
    jest.advanceTimersByTime(1600);
    await expect(p).resolves.toBe('waiting');
    expect(run).not.toHaveBeenCalled();
    answer!(true);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does nothing on a late no', async () => {
    const run = jest.fn();
    const p = confirmOrHandBack('Log out?', undefined, run);
    jest.advanceTimersByTime(1600);
    await p;
    answer!(false);
    await flush();
    expect(run).not.toHaveBeenCalled();
  });

  it('a quick yes runs once; a second request while one is up opens nothing', async () => {
    const run = jest.fn();
    const p = confirmOrHandBack('Skip this step?', undefined, run);
    const second = jest.fn();
    await expect(confirmOrHandBack('Skip this step?', undefined, second)).resolves.toBe('waiting');
    answer!(true);
    await expect(p).resolves.toBe('yes');
    expect(run).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});
