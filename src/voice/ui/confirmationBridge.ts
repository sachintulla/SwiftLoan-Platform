// Bridges the imperative ConfirmFn contract ElloAgent needs ((message) =>
// Promise<boolean>) to the React-rendered ConfirmationSheet mounted once near
// the app root — replacing the browser SDK's tools/confirmation.ts (which
// appends a DOM chip into the widget's shadow root).
export interface ConfirmationOptions {
  /** Defaults to the generic voice-confirm "Allow" — pass a specific verb
   *  ("Log out", "Delete") for a manually-triggered confirmation so the
   *  button reads as what it actually does, not a generic permission grant. */
  confirmLabel?: string;
  /** Defaults to the generic voice-confirm "Deny". */
  cancelLabel?: string;
  /** Optional animated illustration at the top of the sheet. Used by the manual
   *  destructive actions (logout / delete account) to signal what's about to
   *  happen; voice confirmations leave it unset and stay text-only. */
  art?: 'logout' | 'delete';
}
type ConfirmationRequest = { message: string; options?: ConfirmationOptions; resolve: (allowed: boolean) => void };
type Listener = (req: ConfirmationRequest | null) => void;

let listener: Listener | null = null;
let pendingMessage: string | null = null;

/** The question on the confirmation sheet right now, or null. The agent is told it is waiting; it can never answer it. */
export const pendingConfirmation = (): string | null => pendingMessage;

let applyOpen = false;
/** The "You are about to apply with <lender>" pop-up is up: the Apply button behind it is busy only because it waits for the user. */
export const isApplyPopupOpen = (): boolean => applyOpen;
export const setApplyPopupOpen = (open: boolean): void => { applyOpen = open; };

export function subscribeConfirmationRequests(fn: Listener): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

export function requestConfirmation(message: string, options?: ConfirmationOptions): Promise<boolean> {
  return new Promise(resolve => {
    if (!listener) {
      resolve(false); // no ConfirmationSheet mounted — fail closed, never silently allow
      return;
    }
    pendingMessage = message;
    listener({
      message,
      options,
      resolve: allowed => {
        pendingMessage = null;
        resolve(allowed);
        listener?.(null);
      },
    });
  });
}
