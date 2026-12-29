/**
 * The pop-up advertisement for the novio credit card (design: AppPopup). Mounted by Home.
 *
 * It appears only when ALL of these hold: the server's `cardOffer` and `cardPopup` switches are on, the
 * person is signed in, Home has been on screen for two seconds, nothing else is open over it (the support
 * sheet, the welcome intro, the "continue where you left off" pop-up, a confirmation) and no voice call is
 * running, and it was last shown on this install at least `cardPopupEveryDays` days ago.
 * It is a real Modal window, so it sits above the floating assistant.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from '../Icon';
import { font } from '../../theme/tokens';
import { card } from '../../theme/cardTheme';
import { useStore, useT } from '../../state/store';
import { trackEvent } from '../../api/client';
import { agent } from '../../voice';
import { pendingConfirmation } from '../../voice/ui/confirmationBridge';
import { loadPopupShownAt, popupDue, POPUP_DELAY_MS, savePopupShownAt } from '../../utils/cardReferral';
import { NovioCard } from './NovioCard';
import { GlowPulse, motionAllowed, Sparkle } from './fx';
import { MintButton, TextButton } from './ui';

const callRunning = (): boolean => {
  try {
    const s = agent.getStatus();
    return s !== 'idle' && s !== 'ended';
  } catch {
    return false;
  }
};

export function CardOfferPopup() {
  const t = useT();
  const { state, go } = useStore();
  const { height: winH } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const pop = useRef(new Animated.Value(1)).current;

  const { cardOffer, cardPopup, cardPopupEveryDays } = state.cardFlags;
  const clear =
    cardOffer && cardPopup && state.screen === 'home' && !!state.authUser?.id &&
    !state.supportOpen && !state.welcomePending && !state.resumePrompt;
  // The timer below reads the latest answer when it fires, not the one from when it was set.
  const clearRef = useRef(clear);
  clearRef.current = clear;

  useEffect(() => {
    if (!clear || open) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      const last = await loadPopupShownAt();
      if (!alive || !clearRef.current || callRunning() || pendingConfirmation()) return;
      if (!popupDue(last, cardPopupEveryDays, Date.now())) return;
      await savePopupShownAt();
      if (!alive) return;
      if (motionAllowed()) {
        pop.setValue(0);
        Animated.timing(pop, { toValue: 1, duration: 600, easing: Easing.bezier(0.2, 1.3, 0.4, 1), useNativeDriver: true }).start();
      }
      setOpen(true);
      trackEvent('card', 'card_popup_shown', 'home');
    }, POPUP_DELAY_MS);
    return () => { alive = false; clearTimeout(timer); };
    // `open` is left out on purpose: closing the pop-up must not arm it again while Home stays up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clear, cardPopupEveryDays]);

  // Something else took the screen (a call started, the person left Home): step aside.
  useEffect(() => { if (open && !clear) setOpen(false); }, [open, clear]);

  if (!open) return null;

  const close = () => { setOpen(false); trackEvent('card', 'card_popup_closed', 'home'); };
  const see = () => {
    setOpen(false);
    trackEvent('card', 'card_popup_opened', 'home');
    go('cardoffer');
  };
  // A short phone gets a smaller card so the whole pop-up fits without scrolling.
  const stageH = Math.max(150, Math.min(250, winH - 470));
  const cardW = Math.round(Math.min(136, (stageH - 30) * 0.62));

  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="fade" visible onRequestClose={close}>
      <View style={styles.scrim} accessibilityViewIsModal>
        <Animated.View
          style={[
            styles.sheetGlow,
            { opacity: pop.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1] }), transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.82, 1] }) }] },
          ]}
        >
          <View style={styles.sheet}>
            <LinearGradient pointerEvents="none" colors={[card.bannerFrom, card.popupMid, card.bannerTo]} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
            <View style={styles.badge}><Text style={[font(800), styles.badgeText]}>{t.cdPopupBadge}</Text></View>
            <View style={[styles.stage, { height: stageH }]}>
              <GlowPulse size={Math.min(280, stageH + 30)} />
              <Sparkle size={12} color={card.gold} style={{ top: '12%', left: '12%' }} />
              <Sparkle size={9} color={card.mintSoft} style={{ bottom: '14%', right: '10%' }} duration={5200} delay={600} />
              <NovioCard width={cardW} />
            </View>
            <Text style={[font(800), styles.title]}>{t.cdSlogan}</Text>
            <Text style={[font(400), styles.body]}>{t.cdPopupBody}</Text>
            <MintButton label={t.cdSeeCard} onPress={see} pulse height={52} style={{ alignSelf: 'stretch' }} />
            <TextButton label={t.cdMaybeLater} onPress={close} color={card.soft} labelStyle={font(600)} />
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={t.cdCloseAd} style={styles.close}>
              <View style={styles.closeDot}><Icon name="close" size={16} color={card.white} /></View>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: card.scrim, alignItems: 'center', justifyContent: 'center', padding: 24 },
  sheetGlow: {
    width: '100%', maxWidth: 400, borderRadius: 28, backgroundColor: card.popupMid,
    shadowColor: card.mint, shadowOpacity: 0.45, shadowRadius: 30, shadowOffset: { width: 0, height: 0 }, elevation: 12,
  },
  sheet: {
    borderRadius: 28, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(127,227,196,0.3)',
    paddingTop: 24, paddingHorizontal: 22, paddingBottom: 16, alignItems: 'center', gap: 12,
  },
  badge: { borderRadius: 999, backgroundColor: card.gold, paddingHorizontal: 10, paddingVertical: 5 },
  badgeText: { fontSize: 11, letterSpacing: 0.8, color: card.goldInk },
  stage: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 23, lineHeight: 28, color: card.white, textAlign: 'center' },
  body: { fontSize: 13, lineHeight: 19.5, color: card.soft, textAlign: 'center' },
  close: { position: 'absolute', top: 6, right: 6, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: card.closeBtn, alignItems: 'center', justifyContent: 'center' },
});
