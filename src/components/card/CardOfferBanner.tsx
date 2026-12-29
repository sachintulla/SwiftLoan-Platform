/**
 * The novio credit card advertisement on Home (design: AppHome): the turning card, the slogan, an
 * "Apply now" pill, a scrolling line of features and an X. Shown only while the server's `cardOffer`
 * switch is on; the X hides it for 24 hours on this phone. Tapping it opens the card screen.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from '../Icon';
import { font } from '../../theme/tokens';
import { card } from '../../theme/cardTheme';
import { useStore, useT } from '../../state/store';
import { trackEvent } from '../../api/client';
import { bannerHidden, loadBannerClosedAt, saveBannerClosedAt } from '../../utils/cardReferral';
import { NovioCard } from './NovioCard';
import { Marquee } from './Marquee';
import { CtaPulse, GlowPulse, Sheen, Sparkle } from './fx';

export function CardOfferBanner() {
  const t = useT();
  const { state, go } = useStore();
  const on = state.cardFlags.cardOffer;
  // undefined = not read from storage yet (draw nothing rather than flash a banner that was closed).
  const [closedAt, setClosedAt] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    loadBannerClosedAt().then(at => { if (alive) setClosedAt(at); });
    return () => { alive = false; };
  }, [on]);

  if (!on || closedAt === undefined || bannerHidden(closedAt, Date.now())) return null;

  const open = () => {
    if (state.welcomePending) return; // Home is frozen while the welcome intro plays
    trackEvent('card', 'card_banner_tapped', 'home');
    go('cardoffer');
  };
  const close = () => {
    const now = Date.now();
    setClosedAt(now);
    saveBannerClosedAt(now);
    trackEvent('card', 'card_banner_closed', 'home');
  };
  const line = [t.cdNoCibil, t.cdNoIncomeProof, t.cdLifetimeFree, t.cdLimit90, t.cdFdFrom];

  return (
    <View style={styles.wrap}>
      <View style={styles.banner}>
        <LinearGradient pointerEvents="none" colors={[card.bannerTo, card.bannerMid, card.bannerFrom]} locations={[0, 0.5, 1]} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        <Sheen band={0.3} strength={0.14} duration={4000} />
        <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={t.cdBannerA11y} style={({ pressed }) => pressed && { opacity: 0.9 }}>
          <View style={styles.row}>
            <View style={styles.copy}>
              <Text style={[font(800), styles.tag]}>{t.cdAdTag}</Text>
              <Text style={[font(800), styles.slogan]}>{t.cdSlogan}</Text>
              <View style={styles.pillWrap}>
                <CtaPulse radius={999} />
                <View style={styles.applyPill}><Text style={[font(700), { fontSize: 13, color: card.mintInk }]}>{t.cdApplyNow}</Text></View>
              </View>
            </View>
            <View style={styles.stage}>
              <GlowPulse size={140} />
              <Sparkle size={9} color={card.gold} style={{ top: 10, left: 6 }} />
              <Sparkle size={7} color={card.mintSoft} style={{ bottom: 12, right: 4 }} duration={5200} delay={600} />
              <Sparkle size={5} color={card.white} style={{ top: 22, right: 10 }} duration={5200} delay={1400} />
              <NovioCard width={66} />
            </View>
          </View>
          <View style={styles.strip}>
            <Marquee speed={55}>
              <Text numberOfLines={1} style={[font(600), styles.stripText]}>{line.map(s => `${s}  ·  `).join('')}</Text>
            </Marquee>
          </View>
        </Pressable>
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={t.cdCloseAd} style={styles.close}>
          <View style={styles.closeDot}><Icon name="close" size={16} color={card.white} /></View>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The shadow sits on the outer view: the inner one clips its children to the rounded corners.
  wrap: {
    marginTop: 16, borderRadius: 20, backgroundColor: card.bannerTo,
    shadowColor: '#079FA0', shadowOpacity: 0.35, shadowRadius: 15, shadowOffset: { width: 0, height: 14 }, elevation: 6,
  },
  banner: { borderRadius: 20, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 14, paddingBottom: 10, paddingLeft: 16, paddingRight: 8 },
  copy: { flex: 1, minWidth: 0, gap: 5, alignItems: 'flex-start' },
  tag: { fontSize: 11, letterSpacing: 1, color: card.gold },
  slogan: { fontSize: 18, lineHeight: 22, color: card.white },
  pillWrap: { marginTop: 4 },
  applyPill: { borderRadius: 999, backgroundColor: card.mint, paddingHorizontal: 14, paddingVertical: 8 },
  stage: { width: 112, height: 128, alignItems: 'center', justifyContent: 'center', marginRight: 24 },
  strip: { paddingVertical: 7, backgroundColor: 'rgba(255,255,255,0.08)' },
  stripText: { fontSize: 12, color: card.pale },
  close: { position: 'absolute', top: 0, right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: card.closeBtn, alignItems: 'center', justifyContent: 'center' },
});
