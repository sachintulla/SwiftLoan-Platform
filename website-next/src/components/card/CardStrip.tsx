'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCopy, useLang } from '@/lib/i18n';
import { cardCopy } from '@/i18n/card';
import { STRIP_DISMISS_KEY, cardPageHref } from '@/lib/cardOfferLogic';
import { useCardAd } from './useCardAd';
import { CloseButton } from './NovioCard';
import './card.css';

/**
 * The thin announcement at the very top of the marketing pages (mounted in the root layout, above
 * the header). Only when the card offer is on; closing it lasts for the browser session. Not shown
 * on the card page itself.
 */
export function CardStrip() {
  const t = useCopy(cardCopy);
  const { lang } = useLang();
  const pathname = usePathname();
  const { show, close } = useCardAd({ key: STRIP_DISMISS_KEY, storage: 'session' });
  const open = show && pathname !== '/card';
  const line = `${t.strip.items.join('  ·  ')}  ·  `;
  return (
    <div className={`nc nc-reveal${open ? ' is-open' : ''}`}>
      <div className="nc-reveal-in">
        {open && (
          <aside lang={lang} aria-label={t.strip.label} className="nc-strip" data-testid="card-strip">
            <span className="nc-strip-tag">{t.strip.tag}</span>
            <div className="nc-strip-line nc-marq-clip">
              <div className="nc-marq">
                {/* The same line four times so the loop has no gap; only the first is read out. */}
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} aria-hidden={i > 0 ? true : undefined} style={{ whiteSpace: 'pre' }}>{line}</span>
                ))}
              </div>
            </div>
            <Link href={cardPageHref('web_strip')} className="nc-strip-link">{t.strip.cta}</Link>
            <CloseButton label={t.strip.close} onClick={close} />
          </aside>
        )}
      </div>
    </div>
  );
}
