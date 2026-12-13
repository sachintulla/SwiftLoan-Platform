/**
 * A Revasure (AryseFin ONDC) offer opens AryseFin's one-lender page. That page is built for phones
 * only (a ~480 px column) and opens the lender's KYC step in a NEW TAB (window.open), so the lender
 * page gives it a phone-width frame and a note saying the KYC tab is expected.
 */
export function isRevasureLenderUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).pathname.startsWith('/ondc/loanapprovefetch');
  } catch {
    return false;
  }
}
