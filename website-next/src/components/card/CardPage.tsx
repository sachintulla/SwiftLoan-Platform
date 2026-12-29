'use client';

/* eslint-disable @next/next/no-img-element -- small fixed-size offer artwork from /public/card; the image optimiser adds nothing here */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopy, useLang } from '@/lib/i18n';
import { cardCopy } from '@/i18n/card';
import { apiBase } from '@/lib/leads';
import { useCardOffer, useCardRewards } from '@/lib/cardOffer';
import { appInstallUrl, countUpValue, rupees } from '@/lib/cardOfferLogic';
import { BrandLogo } from '@/components/site/BrandLogo';
import { ApplyOnNovio } from './ApplyOnNovio';
import { CardStage, Tick } from './NovioCard';
import './card.css';

/** novio's headline saving (their figure, shown as they state it). */
const SAVED_TARGET = 23000;
const COUNT_MS = 1800;

const OFFER_IMAGES: ReadonlyArray<{ src: string; w: number; h: number }> = [
  { src: '/card/offer_amazon.webp', w: 249, h: 230 },
  { src: '/card/offer_bms.webp', w: 331, h: 306 },
  { src: '/card/offer_zepto.webp', w: 249, h: 230 },
  { src: '/card/offer_swiggy.webp', w: 249, h: 230 },
  { src: '/card/reward_welcome.webp', w: 331, h: 300 },
  { src: '/card/reward_spends.webp', w: 331, h: 300 },
];
const BOB = ['nc-bob', 'nc-bob2', 'nc-bob3'];

/** Brand names are names: the same in every language. */
const BRANDS: ReadonlyArray<{ file: string; name: string }> = [
  { file: 'amazon', name: 'Amazon Pay' },
  { file: 'flipkart', name: 'Flipkart' },
  { file: 'swiggy', name: 'Swiggy' },
  { file: 'jio', name: 'Jio' },
  { file: 'bms', name: 'BookMyShow' },
  { file: 'pvr', name: 'PVR' },
  { file: 'fresh', name: 'Amazon Fresh' },
  { file: 'myntra', name: 'Myntra' },
  { file: 'dominos', name: "Domino's" },
  { file: 'ajio', name: 'AJIO' },
  { file: 'bigbasket', name: 'BigBasket' },
  { file: 'kfc', name: 'KFC' },
  { file: 'westside', name: 'Westside' },
  { file: 'trip', name: 'MakeMyTrip' },
  { file: 'decathlon', name: 'Decathlon' },
  { file: 'cafe', name: 'Cafe Coffee Day' },
];

const COIN_PCT = ['10%', '5%', '5%'];

const icon = { 'aria-hidden': true, focusable: false, fill: 'none', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', viewBox: '0 0 24 24' } as const;

const TRAVEL_ICONS = [
  { bg: 'linear-gradient(135deg, #9B2C8F, #5E1A66)', path: <path d="M10.5 3.5c0-1 3-1 3 0V9l7 4v2l-7-2v4l2 1.5V20l-3.5-1L8.5 20v-1.5l2-1.5v-4l-7 2v-2l7-4z" /> },
  { bg: 'linear-gradient(135deg, #9A4A1E, #5E2A10)', path: <><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M14 6v12" strokeDasharray="2 3" /></> },
  { bg: 'linear-gradient(135deg, #1F6E8C, #12445A)', path: <path d="M4 20V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v14M3 20h12M7 8h4M14 11h2a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0V9l-3-3" /> },
];

const FD_ICONS = [
  { color: '#B9A8FF', path: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></> },
  { color: '#7FE3C4', path: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></> },
  { color: '#F5C563', path: <><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></> },
  { color: '#FF9A8A', path: <path d="M13 2L4 14h7l-1 8 9-12h-7z" /> },
  { color: '#8FD3FF', path: <><path d="M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" /><path d="M9 9l3 3-3 3M14 15h1" /></> },
  { color: '#F5C563', path: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></> },
];

/** Counts up to novio's saving once, on arrival. Reduced motion (or no animation frame): the final number at once. */
function useSavedCountUp(): number {
  const [value, setValue] = useState(SAVED_TARGET);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof window.requestAnimationFrame !== 'function') return;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = now - t0;
      setValue(countUpValue(SAVED_TARGET, elapsed, COUNT_MS));
      if (elapsed < COUNT_MS) raf = window.requestAnimationFrame(tick);
    };
    setValue(0);
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);
  return value;
}

/** /card: the whole novio credit card offer. Shown only when the server says the offer is on. */
export function CardPage() {
  const t = useCopy(cardCopy);
  const { lang } = useLang();
  const { ready, cardOffer, cardReferral } = useCardOffer();

  if (!ready) {
    return (
      <main lang={lang} className="nc nc-page">
        <div className="nc-state" aria-busy="true">
          <p>{t.loading}</p>
        </div>
      </main>
    );
  }
  if (!cardOffer) {
    return (
      <main lang={lang} className="nc nc-page" data-testid="card-off">
        <div className="nc-state">
          <h1>{t.off.title}</h1>
          <p>{t.off.body}</p>
          <Link href="/" className="nc-link">{t.off.home}</Link>
        </div>
      </main>
    );
  }
  return <Offer referral={cardReferral} />;
}

function Offer({ referral }: { referral: boolean }) {
  const t = useCopy(cardCopy);
  const { lang } = useLang();
  const saved = useSavedCountUp();
  const rewards = useCardRewards(referral);
  const base = referral ? apiBase() : '';

  return (
    <main lang={lang} className="nc nc-page" data-testid="card-page">
      {/* Hero */}
      <section className="nc-hero">
        <div className="nc-hero-text">
          <span className="nc-eyebrow">{t.hero.eyebrow}</span>
          <h1 className="nc-h1">
            {t.hero.sloganA}
            <span className="nc-gold">{t.hero.sloganB}</span>
          </h1>
          <p className="nc-lead">{t.hero.body}</p>
          <ul className="nc-chips">
            {t.hero.chips.map((c) => (
              <li key={c} className="nc-chip"><Tick />{c}</li>
            ))}
          </ul>
          <div className="nc-row" style={{ alignItems: 'flex-start' }}>
            <ApplyOnNovio note />
            <span className="nc-pill-gold" style={{ marginTop: 6 }}>{t.hero.startFd}</span>
          </div>
        </div>
        <CardStage width={240} pulse={420} label={t.cardAlt} sparkle />
      </section>

      {/* Rewards */}
      <section className="nc-sec" style={{ background: '#0A0B12' }}>
        <div className="nc-label">{t.rewards.label}</div>
        <h2 className="nc-h2">
          {t.rewards.saveBefore} <span className="nc-glow nc-saved">₹{rupees(saved)}</span>
          <br />
          {t.rewards.saveAfter}
        </h2>
        <ul className="nc-offers">
          {OFFER_IMAGES.map((img, i) => (
            <li key={img.src} className={BOB[i % 3]}>
              <img src={img.src} alt={t.rewards.offerAlts[i]} width={img.w} height={img.h} loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
        <span className="nc-center-line">{t.rewards.earnEvery}</span>
        <ul className="nc-coins">
          {t.rewards.coins.map((sub, i) => (
            <li key={sub}>
              <b className="nc-glow">{COIN_PCT[i]}</b>
              <span>{t.rewards.coinsLabel}</span>
              <small>{sub}</small>
            </li>
          ))}
        </ul>
        <div className="nc-brands">
          <p>
            {t.rewards.useCoins} <span className="nc-gold">20%</span>
          </p>
          <div className="nc-marq-clip">
            <div className="nc-marq">
              {BRANDS.map((b) => (
                <img key={b.file} src={`/card/brand_${b.file}.webp`} alt={t.rewards.brandAlt(b.name)} width={208} height={220} loading="lazy" decoding="async" />
              ))}
              {/* The same row again so the loop has no gap: decoration only. */}
              {BRANDS.map((b) => (
                <img key={`${b.file}-2`} src={`/card/brand_${b.file}.webp`} alt="" aria-hidden="true" width={208} height={220} loading="lazy" decoding="async" />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Travel */}
      <section className="nc-sec" style={{ background: 'linear-gradient(180deg, #3A2C12, #1E170B)' }}>
        <div className="nc-label">{t.travel.label}</div>
        <h2 className="nc-h2">
          {t.travel.headingBefore}
          <span className="nc-gold">{t.travel.headingMark}</span>
          {t.travel.headingAfter}
        </h2>
        <ul className="nc-grid-wide">
          {t.travel.items.map((item, i) => (
            <li key={item.title} className="nc-travel-item">
              <span className="nc-travel-icon" style={{ background: TRAVEL_ICONS[i]!.bg }}>
                <svg {...icon} width="22" height="22" stroke="#FFFFFF">{TRAVEL_ICONS[i]!.path}</svg>
              </span>
              <span className="nc-pair">
                <b>{item.title}</b>
                <span>{item.sub}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Credit score (novio's own claim, worded as novio words it) */}
      <section className="nc-sec nc-score">
        <div className="nc-label">{t.score.label}</div>
        <h2 className="nc-h2">
          {t.score.headingBefore}
          <span className="nc-mint">750+</span>
          {t.score.headingAfter}
        </h2>
        <div className="nc-gauge">
          <svg role="img" aria-label={t.score.gaugeAlt} viewBox="0 0 200 124" fontFamily="Inter, system-ui, sans-serif">
            <defs>
              <linearGradient id="nc-gauge-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#EE4A2F" />
                <stop offset="0.5" stopColor="#F5C563" />
                <stop offset="1" stopColor="#2FB183" />
              </linearGradient>
            </defs>
            <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="14" strokeLinecap="round" />
            <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="url(#nc-gauge-grad)" strokeWidth="14" strokeLinecap="round" />
            <g className="nc-needle">
              <path d="M100 100 L100 36" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
              <circle cx="100" cy="36" r="5" fill="#FFFFFF" />
            </g>
            <circle cx="100" cy="100" r="8" fill="#FFFFFF" />
            <text x="20" y="121" fontSize="11" fontWeight="600" fill="#BFEDE2" textAnchor="middle">300</text>
            <text x="180" y="121" fontSize="11" fontWeight="600" fill="#BFEDE2" textAnchor="middle">900</text>
          </svg>
          <span className="nc-glow nc-gauge-num" aria-hidden="true">750+</span>
        </div>
        <p className="nc-score-body">{t.score.body}</p>
        <span className="nc-pill-soft">{t.score.pill}</span>
      </section>

      {/* Fixed deposit */}
      <section className="nc-sec">
        <div className="nc-label">{t.fd.label}</div>
        <h2 className="nc-h2">{t.fd.heading}</h2>
        <div className="nc-rate nc-bob">
          <div className="nc-sheen" aria-hidden="true" />
          <span style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ color: '#EAFBF6', fontSize: 13, fontWeight: 600 }}>{t.fd.upTo}</span>
            <span className="nc-glow nc-rate-num">7%</span>
          </span>
          <span className="nc-pair">
            <b style={{ fontSize: 18, fontWeight: 800 }}>{t.fd.rateTitle}</b>
            <span>{t.fd.rateSub}</span>
          </span>
        </div>
        <ul className="nc-tiles">
          {t.fd.tiles.map((tile, i) => (
            <li key={tile.sub}>
              <span className="nc-tile-icon">
                <svg {...icon} width="20" height="20" stroke={FD_ICONS[i]!.color}>{FD_ICONS[i]!.path}</svg>
              </span>
              <b>{tile.title}</b>
              <span className="nc-tile-sub">{tile.sub}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* How it works */}
      <section className="nc-sec" style={{ background: '#0A0B12' }}>
        <div className="nc-label">{t.how.label}</div>
        <h2 className="nc-h2">{t.how.heading}</h2>
        <ol className="nc-steps">
          {t.how.steps.map((step, i) => (
            <li key={step.title}>
              <span className="nc-step-num" aria-hidden="true">{i + 1}</span>
              <span className="nc-pair">
                <b>{step.title}</b>
                <span>{step.sub}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {/* Trust */}
      <section className="nc-sec nc-trust">
        <b className="nc-glow">{t.trust.number}</b>
        <span>{t.trust.line}</span>
      </section>

      {/* Brought to you by SwiftLoan */}
      <section className="nc-sec">
        <div className="nc-sl">
          <div className="nc-sheen" aria-hidden="true" />
          <BrandLogo size={40} tone="dark" wordmarkClassName="text-2xl" className="self-start" />
          <h2>{t.swiftloan.heading}</h2>
          <p>{t.swiftloan.body}</p>
          <ul className="nc-ticks">
            {t.swiftloan.points.map((p) => (
              <li key={p}><Tick size={18} color="#5FE0B5" /><span>{p}</span></li>
            ))}
          </ul>
        </div>
      </section>

      {/* Refer friends: done in the app only. The website just says how it works and where to get the app. */}
      {referral && rewards && base && (
        <section className="nc-sec" style={{ paddingTop: 0 }} data-testid="card-refer">
          <div className="nc-refer">
            <div className="nc-label">{t.refer.label}</div>
            <h2 className="nc-h2">{t.refer.heading(rupees(rewards.rewardPerFriend))}</h2>
            <ol className="nc-steps">
              {t.refer.points(rupees(rewards.payoutAmount), String(rewards.friendsPerPayout)).map((p, i) => (
                <li key={p}>
                  <span className="nc-step-num" aria-hidden="true">{i + 1}</span>
                  <span className="nc-pair"><span style={{ color: '#EAFBF6', fontSize: 14 }}>{p}</span></span>
                </li>
              ))}
            </ol>
            <div className="nc-row">
              <a className="nc-cta nc-cta-sm" href={appInstallUrl(base)} target="_blank" rel="noopener noreferrer">{t.refer.cta}</a>
            </div>
            <p className="nc-refer-note">{t.refer.note}</p>
          </div>
        </section>
      )}

      {/* Good to know + who issues the card */}
      <section className="nc-fine">
        <b>{t.good.title}</b>
        <p>{t.good.fees}</p>
        <p>{t.good.disclosure}</p>
      </section>
      <section className="nc-final">
        <ApplyOnNovio />
        <Link href="/apply" className="nc-link">{t.loansLink}</Link>
      </section>
    </main>
  );
}
