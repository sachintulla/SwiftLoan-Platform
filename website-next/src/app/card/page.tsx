import type { Metadata } from 'next';
import { SITE_NAME, SITE_URL } from '@/lib/seo';
import { CardPage } from '@/components/card/CardPage';

const title = `novio credit card on a fixed deposit — lifetime free RuPay card | ${SITE_NAME}`;
const description =
  'A lifetime free RuPay credit card from DCB Bank, offered by novio, on a fixed deposit from ₹2,000. No CIBIL score and no income proof needed. See the benefits and apply on novio.';

// Not in lib/seo.ts PUBLIC_PAGES (so not in the sitemap): the offer can be switched off from the
// admin, and the page then only says it is not available.
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${SITE_URL}/card` },
  openGraph: { title, description, url: `${SITE_URL}/card` },
};

/** /card: the novio credit card offer (sits inside the normal site header and footer). */
export default function Page() {
  return <CardPage />;
}
