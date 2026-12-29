import React, { useEffect, useState } from 'react';
import { Animated, Easing, Image, ImageSourcePropType, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import Icon from '../components/Icon';
import { LogoMark } from '../components/Logo';
import { font, inr } from '../theme/tokens';
import { card } from '../theme/cardTheme';
import { useStore, useT } from '../state/store';
import { api, CardApiError, CardOfferInfo, trackEvent } from '../api/client';
import { fillText } from '../utils/cardReferral';
import { useDrive } from '../utils/useDrive';
import { NovioCard } from '../components/card/NovioCard';
import { Marquee } from '../components/card/Marquee';
import { Bob, GlowPulse, GoldCoin, motionAllowed, Sheen, Sparkle, useLoop } from '../components/card/fx';
import { DARK_PAD, DarkNote, DarkScreen, FinePrint, Hl, MintButton, Step, TextButton, Tile } from '../components/card/ui';

/**
 * The novio credit card: every feature and benefit on one long page (design: Main). A partner offer:
 * "Apply on novio" records the tap on our server and opens novio's own page in the phone's browser.
 * SwiftLoan collects no card details here. The claims on this page are novio's, shown as in the design.
 */

const OFFER_TILES: { src: ImageSourcePropType; ratio: number; alt: string }[] = [
  { src: require('../../assets/card/offer_amazon.png'), ratio: 249 / 230, alt: 'cdAltAmazon' },
  { src: require('../../assets/card/offer_bms.png'), ratio: 331 / 306, alt: 'cdAltBms' },
  { src: require('../../assets/card/offer_zepto.png'), ratio: 331 / 306, alt: 'cdAltZepto' },
  { src: require('../../assets/card/offer_swiggy.png'), ratio: 331 / 306, alt: 'cdAltSwiggy' },
  { src: require('../../assets/card/reward_welcome.png'), ratio: 331 / 300, alt: 'cdAltWelcome' },
  { src: require('../../assets/card/reward_spends.png'), ratio: 331 / 300, alt: 'cdAltSpends' },
];
// The order of the design's scrolling row.
const BRANDS: ImageSourcePropType[] = [
  require('../../assets/card/brand_amazon.png'), require('../../assets/card/brand_flipkart.png'),
  require('../../assets/card/brand_swiggy.png'), require('../../assets/card/brand_jio.png'),
  require('../../assets/card/brand_bms.png'), require('../../assets/card/brand_pvr.png'),
  require('../../assets/card/brand_fresh.png'), require('../../assets/card/brand_myntra.png'),
  require('../../assets/card/brand_dominos.png'), require('../../assets/card/brand_ajio.png'),
  require('../../assets/card/brand_bigbasket.png'), require('../../assets/card/brand_kfc.png'),
  require('../../assets/card/brand_westside.png'), require('../../assets/card/brand_trip.png'),
  require('../../assets/card/brand_decathlon.png'), require('../../assets/card/brand_cafe.png'),
];
const BOBS = [{ duration: 4500, delay: 0 }, { duration: 5200, delay: 700 }, { duration: 4800, delay: 1400 }];
const SAVING = 23000; // novio's own figure, as in the design

export default function CardOffer() {
  const t = useT();
  const { state, go, back, showToast } = useStore();
  const { width: winW } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  // Reward numbers for the "Refer and earn" teaser; the switches in the store decide what is shown.
  const [offer, setOffer] = useState<CardOfferInfo | null>(null);
  const flags = state.cardFlags;
  const saved = Math.round(SAVING * useDrive(1800, motionAllowed()));

  useEffect(() => {
    trackEvent('card', 'card_offer_viewed', 'cardoffer');
    let alive = true;
    api.cardOffer().then(o => { if (alive) setOffer(o); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const apply = async () => {
    if (busy) return;
    setBusy(true);
    trackEvent('card', 'card_offer_apply_tapped', 'cardoffer');
    try {
      const { url } = await api.cardClick('card_screen');
      if (!url) throw new Error('no url');
      await Linking.openURL(url);
    } catch (e) {
      // The server's own sentence in English; the app's translated one otherwise (the server answers in English only).
      const fromServer = e instanceof CardApiError && (state.lang ?? 'en') === 'en' ? e.message : '';
      showToast(fromServer || t.cdApplyFailed, { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // The offer was switched off (or the app was opened from an old link): say so instead of an advertisement.
  if (!flags.cardOffer) {
    return (
      <DarkScreen>
        <DarkNote icon="credit_card_off" title={t.cdUnavailableTitle} body={t.cdUnavailableBody}
          action={<MintButton label={t.cdBack} onPress={back} />} />
      </DarkScreen>
    );
  }

  const tileW = (winW - DARK_PAD * 2 - 12) / 2;
  const referOn = flags.cardReferral && (offer ? offer.cardReferral : true);
  const reward = offer?.rewardPerFriend ?? 0;

  return (
    <DarkScreen
      bare
      footer={
        <View style={styles.footer}>
          <TextButton label={t.cdNotNow} onPress={back} color={card.soft} labelStyle={font(600)} />
          <MintButton label={busy ? t.cdOpening : t.cdApplyOnNovio} onPress={apply} busy={busy} pulse style={{ flex: 1 }} />
        </View>
      }
    >
      {/* ── The card ─────────────────────────────────────────────────────── */}
      <View style={styles.hero}>
        <View style={styles.stage}>
          <GlowPulse size={300} />
          <Sparkle size={14} color={card.gold} style={{ top: '12%', left: '12%' }} />
          <Sparkle size={10} color={card.mintSoft} style={{ bottom: '14%', right: '10%' }} duration={5200} delay={600} />
          <Sparkle size={6} color={card.white} style={{ top: '20%', right: '18%' }} duration={5200} delay={1400} />
          <NovioCard width={160} />
        </View>
        <Text style={[font(700), styles.heroTag]}>{t.cdHeroTag}</Text>
        <Text style={[font(800), styles.heroTitle]}>
          {t.cdSloganA}{' '}<Text style={{ color: card.gold }}>{t.cdSloganB}</Text>
        </Text>
        <View style={styles.chips}>
          {[t.cdAssured, t.cdNoCibil, t.cdNoIncomeProof, t.cdLifetimeFree].map(label => (
            <View key={label} style={styles.chip}>
              <Icon name="check" size={15} color={card.mintSoft} />
              <Text style={[font(600), { fontSize: 12, color: card.pale }]}>{label}</Text>
            </View>
          ))}
        </View>
        <View style={styles.startPill}><Text style={[font(700), { fontSize: 13, color: card.gold }]}>{t.cdStartFd}</Text></View>
      </View>

      {/* ── Rewards ──────────────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: card.night }]}>
        <SectionRule label={t.cdSecRewards} />
        <Hl text={fillText(t.cdSave, { amount: inr(saved) })} style={[font(800), styles.h2]} hl={[styles.goldGlow, { fontSize: 40, lineHeight: 48, letterSpacing: -1 }]} />
        <View style={styles.grid}>
          {OFFER_TILES.map((tile, i) => (
            <Bob key={tile.alt} {...BOBS[i % 3]} style={{ width: tileW }}>
              <Image source={tile.src} accessible accessibilityLabel={t[tile.alt]} resizeMode="contain"
                style={{ width: tileW, height: tileW / tile.ratio, borderRadius: 18 }} />
            </Bob>
          ))}
        </View>
        <Text style={[font(700), { fontSize: 16, color: card.white, textAlign: 'center', marginTop: 8 }]}>{t.cdEarnEvery}</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {[['10%', t.cdCoinFuel], ['5%', t.cdCoinUpi], ['5%', t.cdCoinStore]].map(([pct, where]) => (
            <View key={where} style={styles.coinTile}>
              <Text style={[font(800), styles.goldGlow, { fontSize: 28 }]}>{pct}</Text>
              <Text style={[font(600), { fontSize: 12, color: card.white, textAlign: 'center' }]}>{t.cdCoins}</Text>
              <Text style={[font(400), { fontSize: 12, color: card.cream, textAlign: 'center' }]}>{where}</Text>
            </View>
          ))}
        </View>
        <View style={styles.brandBox}>
          <Hl text={t.cdUseCoins} style={[font(700), { fontSize: 15, color: card.white, textAlign: 'center', paddingHorizontal: 12 }]} hl={{ color: card.gold }} />
          <View accessible accessibilityLabel={t.cdBrandsA11y}>
            <Marquee speed={44}>
              {BRANDS.map((src, i) => <Image key={i} source={src} style={styles.brand} />)}
            </Marquee>
          </View>
        </View>
      </View>

      {/* ── Premium upgrade ──────────────────────────────────────────────── */}
      <LinearGradient colors={[card.premiumFrom, card.premiumTo]} style={styles.section}>
        <SectionRule label={t.cdSecPremium} />
        <Hl text={t.cdTravelTitle} style={[font(800), styles.h2]} hl={{ color: card.gold }} />
        <Perk icon="flight" from={card.loungeFrom} to={card.loungeTo} title={t.cdLounge} sub={t.cdLoungeSub} />
        <Perk icon="confirmation_number" from={card.flightFrom} to={card.flightTo} title={t.cdFlights} sub={t.cdFlightsSub} />
        <Perk icon="local_gas_station" from={card.fuelFrom} to={card.fuelTo} title={t.cdFuel} sub={t.cdFuelSub} />
      </LinearGradient>

      {/* ── Credit score ─────────────────────────────────────────────────── */}
      <View style={styles.section}>
        {/* A plain top-to-bottom gradient: the stretched SVG ground did not fill the section on Android. */}
        <LinearGradient pointerEvents="none" colors={[card.scoreFrom, card.scoreTo]} style={StyleSheet.absoluteFill} />
        <SectionRule label={t.cdSecScore} />
        <Hl text={t.cdScoreTitle} style={[font(800), styles.h2]} hl={{ color: card.mintSoft }} />
        <ScoreGauge label={t.cdGaugeA11y} />
        <Text style={[font(400), { fontSize: 14, lineHeight: 21, color: card.lilac, textAlign: 'center' }]}>{t.cdScoreBody}</Text>
        <View style={styles.scorePill}><Text style={[font(600), { fontSize: 13, color: card.white, textAlign: 'center' }]}>{t.cdScorePill}</Text></View>
      </View>

      {/* ── Fixed deposit ────────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: card.ground }]}>
        <SectionRule label={t.cdSecFd} />
        <Text style={[font(800), styles.h2]}>{t.cdFdTitle}</Text>
        <Bob style={styles.rateGlow}>
          <LinearGradient colors={[card.fdFrom, card.fdTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.rateTile}>
            <Sheen band={0.3} strength={0.2} duration={4500} />
            <View>
              <Text style={[font(600), { fontSize: 13, color: card.pale }]}>{t.cdUpTo}</Text>
              <Text allowFontScaling={false} style={[font(800), styles.goldGlow, { fontSize: 54, lineHeight: 58, letterSpacing: -2 }]}>7%</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[font(800), { fontSize: 18, color: card.white }]}>{t.cdFdRate}</Text>
              <Text style={[font(400), { fontSize: 13, lineHeight: 18, color: card.soft }]}>{t.cdFdRateSub}</Text>
            </View>
          </LinearGradient>
        </Bob>
        <View style={styles.grid}>
          <FdTile w={tileW} icon="credit_card" tint={card.iconLilac} title={t.cdFd1T} sub={t.cdFd1S} />
          <FdTile w={tileW} icon="verified_user" tint={card.mintSoft} title={t.cdFd2T} sub={t.cdFd2S} />
          <FdTile w={tileW} icon="database" tint={card.gold} title={t.cdFd3T} sub={t.cdFd3S} />
          <FdTile w={tileW} icon="bolt" tint={card.iconCoral} title={t.cdFd4T} sub={t.cdFd4S} />
          <FdTile w={tileW} icon="smartphone" tint={card.iconSky} title={t.cdFd5T} sub={t.cdFd5S} />
          <FdTile w={tileW} icon="schedule" tint={card.gold} title={t.cdFd6T} sub={t.cdFd6S} />
        </View>
      </View>

      {/* ── How it works ─────────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: card.night }]}>
        <SectionRule label={t.cdSecHow} />
        <Text style={[font(800), styles.h2]}>{t.cdHowTitle}</Text>
        <Step size={34} n={1} title={t.cdHow1T} body={t.cdHow1B} />
        <Step size={34} n={2} title={t.cdHow2T} body={t.cdHow2B} />
        <Step size={34} n={3} title={t.cdHow3T} body={t.cdHow3B} />
        <Step size={34} n={4} title={t.cdHow4T} body={t.cdHow4B} />
      </View>

      <LinearGradient colors={[card.scoreTo, card.night]} style={styles.trust}>
        <Text allowFontScaling={false} style={[font(800), styles.goldGlow, { fontSize: 38, letterSpacing: -1 }]}>44,90,000+</Text>
        <Text style={[font(600), { fontSize: 15, color: card.white, textAlign: 'center' }]}>{t.cdTrust}</Text>
      </LinearGradient>

      {/* ── Brought to you by SwiftLoan ──────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: card.ground }]}>
        <View style={styles.brandGlow}>
          <LinearGradient colors={[card.brandFrom, card.brandTo]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={styles.brandCard}>
            <Sheen band={0.26} strength={0.16} duration={4500} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <LogoMark size={40} style={{ borderRadius: 11, shadowOpacity: 0 }} />
              <Text style={[font(800), { fontSize: 24, letterSpacing: -0.5 }]}>
                <Text style={{ color: card.mintLogo }}>Swift</Text><Text style={{ color: card.white }}>Loan</Text>
              </Text>
            </View>
            <Text style={[font(800), { fontSize: 22, lineHeight: 27.5, color: card.white }]}>{t.cdBroughtBy}</Text>
            <Text style={[font(400), { fontSize: 14, lineHeight: 21, color: card.pale }]}>{t.cdBroughtBody}</Text>
            <View style={{ gap: 10 }}>
              {[t.cdBrought1, t.cdBrought2, t.cdBrought3].map(line => (
                <View key={line} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                  <Icon name="check" size={18} color={card.mintLogo} style={{ marginTop: 2 }} />
                  <Text style={[font(400), { flex: 1, fontSize: 14, lineHeight: 20, color: card.pale }]}>{line}</Text>
                </View>
              ))}
            </View>
          </LinearGradient>
        </View>

        {referOn ? (
          <Pressable
            onPress={() => go('refer')} accessibilityRole="button"
            accessibilityLabel={reward > 0 ? fillText(t.cdReferTeaser, { amount: inr(reward) }) : t.rfTitle}
            style={({ pressed }) => [styles.referCard, pressed && { opacity: 0.8 }]}
          >
            <GoldCoin size={44} spinning />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[font(800), { fontSize: 16, color: card.white }]}>
                {reward > 0 ? fillText(t.cdReferTeaser, { amount: inr(reward) }) : t.rfTitle}
              </Text>
              <Text style={[font(400), { fontSize: 13, lineHeight: 18, color: card.soft }]}>{t.cdReferTeaserSub}</Text>
            </View>
            <Icon name="chevron_right" size={22} color={card.gold} />
          </Pressable>
        ) : null}
      </View>

      {/* ── Small print ──────────────────────────────────────────────────── */}
      <View style={styles.small}>
        <Text style={[font(700), { fontSize: 14, color: card.white }]}>{t.cdGoodToKnow}</Text>
        <FinePrint>{t.cdFees}</FinePrint>
        <FinePrint>{t.cdDisclosure}</FinePrint>
      </View>
      {/* Room for the floating Ruby button, so the last lines can be scrolled clear of it. */}
      <View style={{ height: 96 }} />
    </DarkScreen>
  );
}

/** "──── REWARDS ────": the gold label between two fading lines. */
function SectionRule({ label }: { label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <LinearGradient colors={['rgba(245,197,99,0)', 'rgba(245,197,99,0.7)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.rule} />
      <Text style={[font(700), { fontSize: 12, letterSpacing: 3, color: card.gold }]}>{label}</Text>
      <LinearGradient colors={['rgba(245,197,99,0.7)', 'rgba(245,197,99,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.rule} />
    </View>
  );
}

function Perk({ icon, from, to, title, sub }: { icon: string; from: string; to: string; title: string; sub: string }) {
  return (
    <Tile style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 16 }}>
      <LinearGradient colors={[from, to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.perkIcon}>
        <Icon name={icon} size={22} color={card.white} />
      </LinearGradient>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[font(700), { fontSize: 16, color: card.white }]}>{title}</Text>
        <Text style={[font(400), { fontSize: 13, lineHeight: 18, color: card.soft }]}>{sub}</Text>
      </View>
    </Tile>
  );
}

function FdTile({ w, icon, tint, title, sub }: { w: number; icon: string; tint: string; title: string; sub: string }) {
  return (
    <Tile style={{ width: w, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 12, gap: 6 }}>
      <View style={styles.fdIcon}><Icon name={icon} size={20} color={tint} /></View>
      <Text style={[font(800), { fontSize: 17, color: card.white }]}>{title}</Text>
      <Text style={[font(400), { fontSize: 12.5, lineHeight: 17, color: card.soft }]}>{sub}</Text>
    </Tile>
  );
}

/** The half-circle score gauge: the needle sweeps from the low end up to "750+" and rests there. */
const GAUGE_W = 230;
const GAUGE_K = GAUGE_W / 200; // the design's 200-unit drawing → points
const NEEDLE = 64 * GAUGE_K;
function ScoreGauge({ label }: { label: string }) {
  const v = useLoop(5000, { easing: Easing.linear });
  const moving = motionAllowed();
  // At rest (reduced motion, tests) the needle simply points at the score.
  // (The native driver takes no easing inside an interpolation, so the design's ease-out is spelled as points.)
  const turn = v.interpolate({
    inputRange: [0, 0.12, 0.24, 0.4, 0.6, 1],
    outputRange: moving
      ? ['-30deg', '-30deg', '-8deg', '30deg', '45deg', '45deg']
      : ['45deg', '45deg', '45deg', '45deg', '45deg', '45deg'],
  });
  const pivot = 100 * GAUGE_K;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ alignSelf: 'center', alignItems: 'center' }}>
      <View style={{ width: GAUGE_W, height: 124 * GAUGE_K }}>
        <Svg width={GAUGE_W} height={124 * GAUGE_K} viewBox="0 0 200 124">
          <Defs>
            <SvgGradient id="gg" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={card.red} />
              <Stop offset="0.5" stopColor={card.gold} />
              <Stop offset="1" stopColor={card.mint} />
            </SvgGradient>
          </Defs>
          <Path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={14} strokeLinecap="round" />
          <Path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="url(#gg)" strokeWidth={14} strokeLinecap="round" />
        </Svg>
        {/* The needle is a square centred on the pivot, so turning the square turns the needle about the pivot. */}
        <Animated.View
          pointerEvents="none"
          style={{ position: 'absolute', left: pivot - NEEDLE - 8, top: pivot - NEEDLE - 8, width: (NEEDLE + 8) * 2, height: (NEEDLE + 8) * 2, alignItems: 'center', transform: [{ rotate: turn }] }}
        >
          <View style={{ marginTop: 2, width: 11.5, height: 11.5, borderRadius: 6, backgroundColor: card.white }} />
          <View style={{ marginTop: -5, width: 4.6, height: NEEDLE, borderRadius: 2.3, backgroundColor: card.white }} />
        </Animated.View>
        <View pointerEvents="none" style={{ position: 'absolute', left: pivot - 9, top: pivot - 9, width: 18, height: 18, borderRadius: 9, backgroundColor: card.white }} />
        <Text allowFontScaling={false} style={[font(600), styles.gaugeEnd, { left: 20 * GAUGE_K - 20 }]}>300</Text>
        <Text allowFontScaling={false} style={[font(600), styles.gaugeEnd, { left: 180 * GAUGE_K - 20 }]}>900</Text>
      </View>
      <Text allowFontScaling={false} style={[font(800), styles.goldGlow, { fontSize: 34, color: card.white, marginTop: 2 }]}>750+</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hero: { paddingHorizontal: DARK_PAD, paddingBottom: 28, gap: 14 },
  stage: { height: 290, alignItems: 'center', justifyContent: 'center' },
  heroTag: { alignSelf: 'center', textAlign: 'center', fontSize: 12, letterSpacing: 1, color: card.gold },
  heroTitle: { fontSize: 28, lineHeight: 32, letterSpacing: -0.5, color: card.white, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    backgroundColor: card.mintChip, borderWidth: 1, borderColor: card.mintChipLine,
  },
  startPill: {
    alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999,
    backgroundColor: card.goldSoft, borderWidth: 1, borderColor: card.goldLine,
  },
  section: { paddingHorizontal: DARK_PAD, paddingVertical: 28, gap: 16, overflow: 'hidden' },
  h2: { fontSize: 24, lineHeight: 29, letterSpacing: -0.3, color: card.white, textAlign: 'center' },
  goldGlow: { color: card.gold, textShadowColor: 'rgba(245,197,99,0.6)', textShadowRadius: 18, textShadowOffset: { width: 0, height: 0 } },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  coinTile: {
    flex: 1, alignItems: 'center', gap: 2, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 6,
    backgroundColor: card.tile, borderWidth: 1, borderColor: card.goldLineSoft,
  },
  brandBox: { borderRadius: 16, paddingVertical: 16, gap: 8, backgroundColor: card.tileSoft, borderWidth: 1, borderColor: 'rgba(245,197,99,0.3)', overflow: 'hidden' },
  brand: { width: 88, height: Math.round((88 * 220) / 208), marginRight: 10, borderRadius: 12 },
  rule: { flex: 1, height: 1 },
  perkIcon: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  scorePill: { alignSelf: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: card.tileStrong },
  gaugeEnd: { position: 'absolute', top: 110 * GAUGE_K, width: 40, textAlign: 'center', fontSize: 11, color: card.soft },
  rateGlow: { borderRadius: 20, shadowColor: card.mint, shadowOpacity: 0.35, shadowRadius: 20, shadowOffset: { width: 0, height: 0 } },
  rateTile: { borderRadius: 20, padding: 20, flexDirection: 'row', alignItems: 'center', gap: 16, overflow: 'hidden' },
  fdIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: card.tileStrong, alignItems: 'center', justifyContent: 'center' },
  trust: { alignItems: 'center', gap: 4, paddingHorizontal: DARK_PAD, paddingVertical: 28 },
  brandGlow: { borderRadius: 24, shadowColor: card.mint, shadowOpacity: 0.4, shadowRadius: 22, shadowOffset: { width: 0, height: 0 } },
  brandCard: { borderRadius: 24, paddingVertical: 24, paddingHorizontal: 20, gap: 14, overflow: 'hidden' },
  referCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, borderRadius: 20, padding: 16,
    backgroundColor: card.goldBox, borderWidth: 1, borderColor: card.goldLine,
  },
  small: { paddingHorizontal: DARK_PAD, paddingTop: 24, paddingBottom: 24, gap: 10, backgroundColor: card.ground },
});
