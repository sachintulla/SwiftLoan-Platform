import { AppState, Platform } from 'react-native';

/**
 * Android freezes every JS timer while another app is in front (React Native's JavaTimerManager stops on pause). Each of
 * the agent's screen actions waits on timers (scroll, ring, press), so an action that opened the dialler ("Call us"), the
 * mail app or a browser never finished: it and every action after it hung until the server gave up 10 s later, and the
 * agent told the user to do it by hand. These answer at once instead. iOS keeps timers running during a call: untouched.
 */
export const AWAY_RESULT = {
  ok: false,
  reason: 'app_not_in_front',
  message:
    'Another app (the dialler, mail, a browser or a phone pop-up) is in front of SwiftLoan, so nothing can be done on screen now. ' +
    'Tell the user briefly and wait. When they are back in SwiftLoan, call this again.',
};
export const LEFT_RESULT = {
  ok: true,
  app_left_foreground: true,
  message:
    'Another app (the dialler, mail or a browser) has just opened over SwiftLoan, which is what this button does. ' +
    'Nothing more can be done on screen until the user comes back; then use read_screen before acting.',
};

const isAway = (s: string | null | undefined): boolean => Platform.OS === 'android' && s === 'background';

/** Runs a tool, answering straight away when SwiftLoan is not in front, or stops being in front while it runs. */
export function whileInFront<T>(run: () => Promise<T>): Promise<T | typeof AWAY_RESULT | typeof LEFT_RESULT> {
  if (isAway(AppState.currentState)) return Promise.resolve(AWAY_RESULT);
  return new Promise((resolve, reject) => {
    const sub = AppState.addEventListener('change', s => {
      if (!isAway(s)) return;
      sub.remove();
      resolve(LEFT_RESULT);
    });
    run().then(
      v => { sub.remove(); resolve(v); },
      e => { sub.remove(); reject(e); },
    );
  });
}
