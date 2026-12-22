// The link in our ticket emails: /account/support?ticket=<id>. On a phone with the SwiftLoan app the
// same address opens the app (Android App Links / iOS Universal Links: see public/.well-known); here it
// tells the Support page which ticket to open.

const TICKET_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The ticket id named in a page address's query (`?ticket=<id>`), or null when there is none or it is not a plain id. */
export function linkedTicketId(search: string): string | null {
  const id = (new URLSearchParams(search).get('ticket') ?? '').trim();
  return TICKET_ID.test(id) ? id : null;
}

const RETURN_KEY = 'sl_ticket_return';

/**
 * A signed-out visitor followed a ticket link: the account pages send them to the login, which would lose the
 * ticket. Remember it for this tab, so the login can bring them back to it (takeTicketReturn).
 */
export function rememberTicketLink(pathname: string, search: string): void {
  if (pathname.replace(/\/+$/, '') !== '/account/support') return;
  const id = linkedTicketId(search);
  if (!id) return;
  try {
    window.sessionStorage.setItem(RETURN_KEY, id);
  } catch {
    /* storage blocked: they land on the usual page after login */
  }
}

/** After login: the Support page address for the ticket link that was waiting, or null. Used once. */
export function takeTicketReturn(): string | null {
  try {
    const id = window.sessionStorage.getItem(RETURN_KEY) ?? '';
    window.sessionStorage.removeItem(RETURN_KEY);
    return TICKET_ID.test(id) ? `/account/support?ticket=${id}` : null;
  } catch {
    return null;
  }
}
