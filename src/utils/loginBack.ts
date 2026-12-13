// SL-19 (2026-12-10): a back arrow on the "Enter your mobile number" step, ONLY when the person came to login from inside
// the app (Basic details / PAN asked them to sign in, or Intro's "Get started"). On the first-launch path (splash →
// language → privacy → login) there is nothing to go back to: the privacy policy is accepted once and never shown again,
// so the step stays without a back arrow and Android Back leaves the app, as before.

/** Screens that are a one-time gate in front of login, never a place to go back to. */
const GATES = new Set(['splash', 'language', 'privacy', 'mobile', 'otp']);

/** Whether the login's number step may offer Back: the screen before it is a real screen inside the app. */
export function loginCanGoBack(history: readonly string[]): boolean {
  const prev = history[history.length - 1];
  return !!prev && !GATES.has(prev);
}
