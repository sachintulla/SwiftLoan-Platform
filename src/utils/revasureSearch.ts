/**
 * Revasure offers arrive in the background, 30-75 s after the eligibility check (the server asks
 * Revasure's ONDC lenders and saves their offers as ordinary offers). The server reports the search
 * as `revasureOffers.state` on prequalify and GET /applications/:id; while it is 'searching' the
 * offers screen checks again every few seconds.
 */
export const REVASURE_POLL_MS = 5_000;
/** Stop checking after this long even if the server still says 'searching' (it keeps the page open ~75 s). */
export const REVASURE_MAX_POLL_MS = 120_000;

export function revasureStillSearching(res: unknown): boolean {
  return (res as { revasureOffers?: { state?: unknown } } | null | undefined)?.revasureOffers?.state === 'searching';
}

/** Whether the screen should check again: still searching on the server and not past the time limit. */
export function shouldPollRevasure(res: unknown, startedAt: number, now: number): boolean {
  return revasureStillSearching(res) && now - startedAt < REVASURE_MAX_POLL_MS;
}
