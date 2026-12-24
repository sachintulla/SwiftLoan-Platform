jest.mock('react-native-webrtc', () => ({ RTCSessionDescription: class {} }), { virtual: true });
import { WebRTCAgent } from '../src/voice/transports/webrtc/WebRTCAgent';

// Seen live on 2026-12-24: the server refused the call and the button stayed on "Listening…" for minutes.
describe('a call the server refused', () => {
  const make = () => {
    const a: any = new WebRTCAgent({ apiKey: 'k', assistantId: 'a', apiBaseUrl: 'http://x' } as any, async () => true);
    const errors: any[] = [];
    a.on('error', (e: any) => errors.push(e));
    a.pc = { close: jest.fn(), setRemoteDescription: () => Promise.resolve() };
    a.setStatus('listening');
    return { a, errors };
  };
  const err = (message: string) => ({ type: 'error-occurred', error: { message } });

  it('ends when it was never answered, and says so once', () => {
    const { a, errors } = make();
    a.handleMessage(err('Error handling offer: 488 Not Acceptable Here'));
    a.handleMessage(err('Session not found'));
    expect(a.getStatus()).toBe('idle');
    expect(errors.filter(e => e.code === 'call_refused')).toHaveLength(1);
  });

  it('a passing error on an answered call does not hang up; "no active call" does', () => {
    const { a, errors } = make();
    a.answered = true;
    a.handleMessage(err('tool rejected'));
    expect(a.getStatus()).toBe('listening');
    expect(errors[0].code).toBeUndefined();
    a.handleMessage(err('No active call associated with this connection yet'));
    expect(a.getStatus()).toBe('idle');
  });
});

it('a screen update asked for before the call exists waits for the answer', () => {
  jest.useFakeTimers();
  const a: any = new WebRTCAgent({ apiKey: 'k', assistantId: 'a', apiBaseUrl: 'http://x' } as any, async () => true);
  const send = jest.fn();
  a.pageContextFn = () => ({ page: 'help' });
  a.pc = { close: jest.fn(), setRemoteDescription: () => Promise.resolve() };
  a.socket = { send, close: jest.fn(), readyState: 1 };
  a.callReady = false;
  a.setStatus('listening');
  a.updatePageContext();
  jest.advanceTimersByTime(5000);
  expect(send).not.toHaveBeenCalled();
  a.handleMessage({ type: 'answer', sdp: 'x' });
  jest.advanceTimersByTime(5000);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'client-tools-update' }));
  jest.useRealTimers();
});
