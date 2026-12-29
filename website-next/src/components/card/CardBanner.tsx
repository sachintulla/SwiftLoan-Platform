'use client';

import Link from 'next/link';
import { useCopy, useLang } from '@/lib/i18n';
import { cardCopy } from '@/i18n/card';
import { BANNER_DISMISS_KEY, BANNER_DISMISS_MS, cardPageHref } from '@/lib/cardOfferLogic';
import { useCardAd } from './useCardAd';
import { CardStage, CloseButton, Tick } from './NovioCard';
import './card.css';

/**
 * The large card advertisement on the home page, between the hero and the next section. Only when
 * the card offer is on; closing it lasts 24 hours. It takes no room until it is shown and then
 * grows open, so the hero above it never moves.
 */
export function CardBanner() {
  const t = useCopy(cardCopy);
  const { lang } = useLang();
  const { show, close } = useCardAd({ key: BANNER_DISMISS_KEY, storage: 'local', ttlMs: BANNER_DISMISS_MS });
  return (
    <div className={`nc nc-reveal${show ? ' is-open' : ''}`}>
      <div className="nc-reveal-in">
        {show && (
          <section lang={lang} aria-label={t.strip.label} className="shell nc-banner-wrap" data-testid="card-banner">
            <div className="nc-banner">
              <div className="nc-banner-row">
                <div className="nc-banner-text">
                  <span className="nc-banner-badge">{t.banner.badge}</span>
                  <h2 className="nc-banner-title">{t.banner.slogan}</h2>
                  <p className="nc-banner-body">{t.banner.body}</p>
                  <ul className="nc-chips">
                    {t.banner.chips.map((c) => (
                      <li key={c} className="nc-chip"><Tick />{c}</li>
                    ))}
                  </ul>
                  <Link href={cardPageHref('web_banner')} className="nc-cta nc-cta-sm">{t.banner.cta}</Link>
                </div>
                <CardStage width={180} pulse={340} label={t.cardAlt} />
              </div>
              <CloseButton label={t.banner.close} onClick={close} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
