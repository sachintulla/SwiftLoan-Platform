// Android freezes JS timers while another app is in front: the agent's actions must answer at once, not hang.
import { AppState, Platform } from 'react-native';
import { AWAY_RESULT, LEFT_RESULT, whileInFront } from '../src/voice/foreground';

let change: (s: string) => void;
const remove = jest.fn();
const never = () => new Promise<any>(() => {});
beforeEach(() => {
  remove.mockClear();
  Platform.OS = 'android';
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: any) => { change = fn; return { remove }; }) as any);
});
afterEach(() => { jest.restoreAllMocks(); Platform.OS = 'ios'; });

it('returns the action\'s own result while the app is in front', async () => {
  await expect(whileInFront(async () => ({ ok: true }))).resolves.toEqual({ ok: true });
  await expect(whileInFront(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
  expect(remove).toHaveBeenCalledTimes(2);
});
it('answers at once when the action opens another app', async () => {
  const p = whileInFront(never);
  change('background');
  await expect(p).resolves.toBe(LEFT_RESULT);
});
it('does not run the action at all when another app is already in front', async () => {
  AppState.currentState = 'background';
  const run = jest.fn(never);
  await expect(whileInFront(run)).resolves.toBe(AWAY_RESULT);
  expect(run).not.toHaveBeenCalled();
});
it('leaves iOS alone: a call keeps its timers there', async () => {
  Platform.OS = 'ios';
  AppState.currentState = 'background';
  await expect(whileInFront(async () => 1)).resolves.toBe(1);
});
