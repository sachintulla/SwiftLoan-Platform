/**
 * Upshot's web script calls `sessionStorage.clear()` when it starts a visit. It loads late, so on a slow connection that wiped what
 * the visitor had just given us (the details from their PAN, the application they are on) and step 2 opened blank.
 * After this, a `clear()` on sessionStorage removes everybody's keys except our own; removing one of ours by name still works.
 */
const OURS = /^(sl_|swiftloan\.)/;
let installed = false;

export function keepOwnSessionOnClear(): void {
  if (installed || typeof window === 'undefined') return;
  try {
    const session = window.sessionStorage;
    const proto = Object.getPrototypeOf(session) as Storage;
    const clearAll = proto.clear;
    proto.clear = function clear(this: Storage) {
      if (this !== session) return clearAll.call(this);
      for (const key of Object.keys(session)) if (!OURS.test(key)) session.removeItem(key);
    };
    installed = true;
  } catch {
    /* storage blocked: there is nothing to protect */
  }
}
