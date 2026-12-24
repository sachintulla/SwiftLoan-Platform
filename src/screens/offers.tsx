import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, StyleSheet, Animated, Easing, Linking, Alert, Platform } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { Screen, AppHeader } from '../components/Frame';
import Icon from '../components/Icon';
import { Chips, PrimaryButton } from '../components/Controls';
import { Loading } from '../components/common/Loading';
import { ErrorState } from '../components/common/ErrorState';
import { Empty } from '../components/common/Empty';
import AltOfferTile from '../components/AltOfferTile';
import { confirmApply } from '../components/ApplyConfirm';
import { colors, font, rupee } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { api, Offer } from '../api/client';
import { offersErrorText } from '../utils/offersError';
import { isRevasureLenderUrl, kycNewTabText, opensInApp } from '../utils/lenderFrame';
import { agent } from '../voice';
import { useVoiceTarget } from '../voice/useVoiceTarget';


/** Primary CTA with a repeating "sparkle" shine sweeping across it. */
// accessibilityLabel is declared here (unused internally — the Text below
// already renders `label`) purely so callers can pass one on the
// <SparkleButton .../> element itself. The voice screen-scraper
// (src/voice/screenGraph.ts) walks the *unrendered* element tree via
// props.children — it never actually executes SparkleButton, so it can only
// see props declared at the call site, not this component's own <Text>{label}</Text>.
// Without a label set there, every Apply/Apply Again/Select Offer button on
// the offers screen was invisible to screen_overview and available_actions —
// confirmed live as the agent returning not_found for "apply to this offer."
function SparkleButton({ label, onPress, accessibilityLabel }: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  const shine = useRef(new Animated.Value(0)).current;
  const twinkle = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.delay(700),
        Animated.timing(shine, { toValue: 1, duration: 1000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(shine, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    ).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(twinkle, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(twinkle, { toValue: 0, duration: 700, useNativeDriver: true }),
      ]),
    ).start();
  }, [shine, twinkle]);

  const translateX = shine.interpolate({ inputRange: [0, 1], outputRange: [-140, 420] });
  const sparkOpacity = twinkle.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] });
  const sparkScale = twinkle.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.15] });

  return (
    <Pressable style={styles.selectBtn} onPress={onPress} accessibilityLabel={accessibilityLabel || label}>
      <Animated.View style={{ opacity: sparkOpacity, transform: [{ scale: sparkScale }] }}>
        <Icon name="auto_awesome" size={16} color="#fff" />
      </Animated.View>
      <Text style={[font(700), { color: '#fff', fontSize: 15 }]}>{label}</Text>
      <Icon name="arrow_forward" size={17} color="#fff" />
      {/* Diagonal shine sweep, clipped to the button. */}
      <Animated.View style={[styles.shine, { transform: [{ translateX }, { rotate: '20deg' }] }]} pointerEvents="none">
        <LinearGradient
          colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.55)', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ flex: 1 }}
        />
      </Animated.View>
    </Pressable>
  );
}

/**
 * Shared offer-selection behavior, reused by the Offers result screen and the
 * My Offers tab: applied → My Loans; a real lender (deep link) → in-app web
 * flow; otherwise create the per-lender application and go to handoff.
 * `onApplied` lets the caller optimistically flag the tile as applied.
 */
export function useOfferSelect(onApplied?: (offerId: string) => void) {
  const { state, set, mergeApiContext, go, showToast, markUrgentContext } = useStore();
  const t = useT();
  return useCallback(async (offer: Offer, emiOptionId?: string, opts?: { amountChosen?: boolean }) => {
    // A Revasure (AryseFin ONDC) lender that wants the customer to choose a loan amount first gets our own
    // screen ('revasureamount') instead of AryseFin's; it comes back here with amountChosen once the lender
    // has updated the offer, and AryseFin's page then continues from the lender's next step (KYC).
    if (offer.offerType === 'revasure_ondc' && !opts?.amountChosen && state.applicationId) {
      const step = await api.revasureAmountStep(state.applicationId, offer.id).catch(() => null);
      if (step?.needsAmount && step.min != null && step.max != null) {
        set({ revasureAmountOffer: { offer, min: step.min, max: step.max, step: step.step ?? 1000 } });
        go('revasureamount');
        return;
      }
    }
    // The link to open. The apply response carries the hand-off copy (for an Aurix offer it includes the
    // customer's token, so the lender page skips its own OTP); the offer's stored link is the fallback.
    let lenderUrl = offer.redirectionUrl;
    // Ask first: "You are about to apply for this loan with <lender>". Nothing is recorded or sent until Proceed.
    const lenderName = displayLenderName(offer.lenderName || offer.partner?.name);
    mergeApiContext({ applyConfirm: { open: true, lender: lenderName } });
    const ok = await confirmApply({ lenderName, logoUrl: offer.lenderLogoUrl || offer.partner?.logoUrl });
    mergeApiContext({ applyConfirm: { open: false, lender: lenderName, proceeded: ok } });
    if (!ok) return;
    // A user can apply to the same lender more than once — but ONLY with a
    // different loan amount. Same lender + same amount is a duplicate: the
    // server returns the existing application and we send the user to its
    // tracker instead of creating (or reopening) another.
    if (state.applicationId) {
      const res: any = await api.applyOffer(state.applicationId, offer.id, emiOptionId).catch(() => null);
      // A real apply result just landed — Ruby may still be mid-sentence
      // from asking "shall we apply?"; same reasoning as finding.tsx's
      // offers-found case, this is consequential enough to interrupt
      // whatever she's saying rather than queue behind it.
      // The hand-off link can carry the customer's lender token: it never goes into the voice agent's context.
      if (res) { const forAgent = { ...res }; delete forAgent.redirectionUrl; mergeApiContext({ offerApplyResult: { ...forAgent, note: "Only the lender's page is opening. Nothing is submitted or approved until the customer finishes the steps there." } }); markUrgentContext(); }
      // A Revasure (AryseFin ONDC) journey has several steps (amount, KYC, bank details…), so applying
      // again means "continue": reopen the lender's page, which picks up where the customer left off.
      const resumeRevasure = !!res?.duplicate && offer.offerType === 'revasure_ondc' && !!lenderUrl;
      if (res?.duplicate && !resumeRevasure) {
        set({
          applicationId: res.applicationId ?? state.applicationId,
          selectedOfferId: offer.id,
          selectedLenderApplicationId: res.lenderApplicationId ?? null,
        });
        showToast(res.message || t.alreadyAppliedSameAmount, { kind: 'warning' });
        go('status');
        return;
      }
      set({ selectedOfferId: offer.id, selectedLenderApplicationId: res?.lenderApplicationId ?? null });
      if (res?.redirectionUrl) lenderUrl = res.redirectionUrl;
      onApplied?.(offer.id);
    }
    // New application recorded — open the lender web page if there's a deep
    // link, else the handoff screen. If the user abandons/fails on the lender
    // page, lenderweb marks THIS application failed (via selectedLenderApplicationId).
    if (lenderUrl) {
      // The in-app browser only loads https (iOS ATS / Android network security config), except
      // Revasure's staging page in an Android debug build (utils/lenderFrame.ts opensInApp). Any other
      // plain-http link opens in the phone's own browser. Production lender pages are https.
      if (!opensInApp(lenderUrl, Platform.OS, __DEV__)) {
        const open = (u: string) => {
          Linking.openURL(u).catch(() => showToast(t.offersLoadProblem, { kind: 'warning' }));
          go('loans');
        };
        // Revasure's page opens the lender's KYC as another tab: say so before the browser opens.
        if (isRevasureLenderUrl(lenderUrl)) {
          const target = lenderUrl;
          Alert.alert(t.kycNewTabTitle, kycNewTabText(t.kycNewTab, lenderName), [{ text: t.continueBtn, onPress: () => open(target) }], { cancelable: false });
          return;
        }
        open(lenderUrl);
        return;
      }
      set({
        webUrl: lenderUrl,
        webTitle: offer.lenderName || t.completeApplicationTitle,
        webLogo: offer.lenderLogoUrl || offer.partner?.logoUrl || '',
        webOffer: offer.offerType === 'revasure_ondc' ? offer : null,
        webAutoNext: !!opts?.amountChosen,
      });
      go('lenderweb');
      return;
    }
    go('handoff');
  }, [state.applicationId, set, mergeApiContext, go, onApplied, showToast, markUrgentContext, t]);
}

export default function Offers() {
  const { state, set, mergeApiContext, go } = useStore();
  const t = useT();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(!!state.applicationId);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!state.applicationId) { setOffers([]); setLoading(false); return; }
    setErr(null); setLoading(true);
    try {
      const r: any = await api.getApplication(state.applicationId);
      const list = (r.application?.offers || []) as Offer[];
      // This screen is now the error/failed fallback only — when offers actually
      // exist, My Offers is the single place they're shown. Bounce there.
      if (list.length > 0) { setLoading(false); go('fare'); return; }
      setOffers(list);
      mergeApiContext({ applicationDetail: r.application });
      // Give the voice agent a one-line summary of what came back (or the issue),
      // then push a fresh page-context so it can proactively talk about the offers.
      const top = list[0];
      const topEmi = top?.emiOptions?.[0]?.monthlyEmi;
      const summary = list.length
        ? `${list.length} offer${list.length > 1 ? 's' : ''} available. Top match: ` +
          `${top.lenderName || top.partner?.name || 'a lending partner'}` +
          `${top.apr ? ` at ${top.apr}% p.a.` : ''}` +
          `${topEmi ? `, monthly EMI ${rupee(topEmi)}` : ''}.`
        : (offersErrorText(state.offersError, t) || t.noOffersReturned);
      set({ offersSummary: summary });
    } catch (e: any) {
      setErr(e?.message || t.couldNotLoadOffers);
      set({ offersSummary: t.offersLoadProblem });
    } finally {
      setLoading(false);
    }
  }, [state.applicationId, state.offersError, set, mergeApiContext, t]);

  // Push the page-context update from an effect on the committed value, not
  // synchronously after set() above — set() dispatches to the store
  // asynchronously, so calling updatePageContext() in the same tick read
  // pageContextFn() before React had re-rendered, sending the *previous*
  // (often empty) offersSummary. The agent silently had nothing to say about
  // offers that had, from the user's point of view, already loaded on screen.
  useEffect(() => {
    if (state.offersSummary) agent.updatePageContext();
  }, [state.offersSummary]);

  useEffect(() => { load(); }, [load]);

  const select = useOfferSelect(id =>
    setOffers(prev => prev.map(o => (o.id === id ? { ...o, applied: true, lenderStatus: o.lenderStatus || 'offers_ready' } : o))),
  );

  // Retry: re-run eligibility (→ Aurix) through the same animated "finding
  // offers" loader as the first attempt, which then lands on My Offers.
  const retry = () => {
    if (!state.applicationId) return;
    go('finding');
  };

  return (
    <Screen scroll padded={false} contentStyle={{ paddingBottom: 96 }}>
      <View style={{ paddingHorizontal: 20 }}>
        <AppHeader title={<View />} />
      </View>
      <View style={{ paddingHorizontal: 20 }}>
        <Text style={[font(800), { fontSize: 24, letterSpacing: -0.5, color: colors.text, marginTop: 14 }]}>{t.reviewOffers}</Text>
        <Text style={[font(400), { fontSize: 13.5, color: colors.textSoft, marginTop: 4 }]}>
          {offers.length > 0
            ? t.foundOffersTemplate.replace('{n}', String(offers.length))
            : t.startApplicationPrompt}
        </Text>

        {/* CIBIL score is shown only on My Loans, not here (see bug #8). */}

        {loading ? (
          <Loading label={t.fetchingOffers} />
        ) : err ? (
          <ErrorState message={err} onRetry={load} />
        ) : offers.length === 0 ? (
          // No offers — a clean, purposeful failure/empty state. We do NOT show
          // the "Offer Validity"/"Flexible Adjustments" cards here (they only make
          // sense once real offers exist); instead the recovery actions lead.
          !state.applicationId ? (
            <View>
              <Empty icon="description" title={t.noApplicationTitle} message={t.noApplicationMsg} />
              <View style={{ marginTop: 8 }}>
                <PrimaryButton label={t.applyForLoan} icon="arrow_forward" onPress={() => go('basicpan')} />
              </View>
            </View>
          ) : (
            <View>
              <Empty
                icon={state.offersError ? 'error' : 'search_off'}
                title={state.offersError ? t.couldntFetchOffers : t.noOffersYet}
                // Show the offer API's own message verbatim (no hardcoded rephrasing).
                message={offersErrorText(state.offersError, t) || t.noOffersMsgGeneric}
              />
              <View style={{ gap: 10, marginTop: 8 }}>
                <PrimaryButton label={t.retryLabel} icon="refresh" onPress={retry} />
                <Pressable style={styles.updateBtn} onPress={() => go('basicpan')}>
                  <Icon name="tune" size={18} color={colors.text} />
                  <Text style={[font(600), { color: colors.text, fontSize: 14 }]}>{t.updateDetailsRetry}</Text>
                </Pressable>
              </View>
              {/* Alternative-offers facility — shown even when Aurix found none. */}
              <View style={{ marginTop: 16 }}>
                <AltOfferTile variant="empty" />
              </View>
            </View>
          )
        ) : (
          <>
            <View style={{ gap: 14, marginTop: 18 }}>
              {offers.map(o => (
                <OfferCard key={o.id} offer={o} onSelect={select} />
              ))}
            </View>

            {/* Alternative-offers facility — an extra partner web journey. */}
            <View style={{ marginTop: 16 }}>
              <AltOfferTile variant="default" />
            </View>

            {/* Offer validity — only meaningful when there are real offers. */}
            <View style={styles.info}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="info" size={18} color={colors.blue} />
                <Text style={[font(700), { fontSize: 14, color: colors.text }]}>{t.offerValidityTitle}</Text>
              </View>
              <Text style={[font(400), { fontSize: 12.5, lineHeight: 18, color: colors.textSoft, marginTop: 6 }]}>
                {t.offerValidityBody}
              </Text>
              <View style={{ gap: 6, marginTop: 10 }}>
                <ValidRow text={t.ratesLocked48h} />
                <ValidRow text={t.noImpactComparison} />
              </View>
            </View>

            {/* Flexible adjustments */}
            <View style={styles.flex}>
              <View style={styles.flexIcon}>
                <Icon name="payments" size={20} color={colors.primary} />
              </View>
              <Text style={[font(800), { fontSize: 16, color: colors.text, marginTop: 10 }]}>{t.flexibleAdjustmentsTitle}</Text>
              <Text style={[font(400), { fontSize: 12.5, lineHeight: 18, color: colors.textSoft, marginTop: 2 }]}>
                {t.flexibleAdjustmentsBody}
              </Text>
              <Pressable style={styles.updateBtn} onPress={() => go('basicpan')}>
                <Icon name="tune" size={18} color={colors.text} />
                <Text style={[font(600), { color: colors.text, fontSize: 14 }]}>{t.updateDetailsBtn}</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
    </Screen>
  );
}

// Friendly label key for an applied lender's tracked status (shown on the
// tile) — resolved against the current language at render time.
const LENDER_STATUS_KEY: Record<string, string> = {
  offers_ready: 'statusInProgress', // tapped Apply; the lender hasn't confirmed anything yet
  handoff: 'lenderStatusApplied',
  under_review: 'lenderStatusUnderReview',
  approved: 'statusApproved',
  disbursed: 'lenderStatusDisbursed',
  rejected: 'statusRejected',
  failed: 'statusFailed',
  closed: 'statusClosed',
};

/**
 * One lender offer — a multi-tenure EMI picker (Chips) drives which
 * OfferEmiOption's numbers are shown, defaulting to whichever option the
 * server marked `recommended`. Mirrors the sample lender-API response shape
 * (rating/RBI badge, fee + GST breakdown, net disbursal, feature bullets).
 */
/**
 * Lender names come from the partner/Aurix feed in inconsistent casing —
 * brand-cased ("Herofin", "MoneyView"), or SCREAMING ALL-CAPS
 * ("UNITY SMALL FINANCE BANK"). Normalise so every offer tile reads the same:
 * title-case screaming multi-word names, but leave brand casing and short
 * single-word acronyms (IDFC, HDFC, SBI) untouched.
 */
export function displayLenderName(raw?: string | null): string {
  const name = (raw || '').trim();
  if (!name) return 'Lender';
  const isAllUpper = name === name.toUpperCase() && /[A-Z]/.test(name);
  if (!isAllUpper) return name; // already brand-cased — leave it
  if (!name.includes(' ') && name.length <= 5) return name; // acronym
  return name.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

export function OfferCard({ offer, onSelect }: { offer: Offer; onSelect: (offer: Offer, emiOptionId?: string) => void }) {
  const t = useT();
  const lenderName = displayLenderName(offer.lenderName || offer.partner?.name);
  // emiOptions can be undefined for a cached/locally-stored offer (e.g. the My
  // Offers tab) or a lender whose BRE hasn't priced anything — guard every use.
  const emiOptions = offer.emiOptions ?? [];
  const recommendedOption = emiOptions.find(o => o.recommended) ?? emiOptions[0];
  const [tenureMonths, setTenureMonths] = useState<number | undefined>(recommendedOption?.tenureMonths);
  const selected = emiOptions.find(o => o.tenureMonths === tenureMonths) ?? recommendedOption;
  // Some lenders (or a real integration whose BRE hasn't priced anything yet —
  // an empty offers/options response is a real case, not just a bug) don't
  // give a fixed EMI upfront. The card still needs to render something useful
  // instead of quietly disappearing.
  const hasEmi = !!selected;

  // Labelled "Apply to <lender>", not bare lenderName: findTarget matches by
  // label, and a bare "MoneyView" never matches a generic "apply"/"apply for
  // this offer" query — only a query that names the lender specifically.
  // Confirmed live: telling the agent to apply (without naming a lender)
  // returned not_found even though this target was registered the whole
  // time. "Apply to MoneyView" satisfies all of: a bare "apply" (startsWith),
  // a bare "moneyview" (substring), and the full natural phrase "apply to
  // moneyview" (exact) a user is just as likely to say.
  useVoiceTarget(
    `Apply to ${lenderName}`,
    { kind: 'button', onTap: () => onSelect(offer, selected?.id) },
    [offer, selected],
  );

  const tt: Record<string, string> = t as any;
  const badgeText = offer.badgeText || (offer.recommended ? t.recommendedBadge : null);
  const appliedLabel = offer.applied ? (tt[LENDER_STATUS_KEY[offer.lenderStatus || 'offers_ready']] || t.lenderStatusApplied) : null;

  return (
    <View style={[styles.card, offer.recommended && styles.cardRecommended]}>
      <View style={styles.cardTop}>
        <View style={[styles.bank, (offer.lenderLogoUrl || offer.partner?.logoUrl) && styles.bankLogo]}>
          {(offer.lenderLogoUrl || offer.partner?.logoUrl) ? (
            <Image source={{ uri: (offer.lenderLogoUrl || offer.partner?.logoUrl)! }} style={{ width: 42, height: 42 }} resizeMode="contain" />
          ) : (
            <Icon name={offer.partner?.icon || "account_balance"} size={22} color={colors.primary} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          {/* Real lender's name (from the partner API) headlines; the aggregator
              partner it came through is shown small underneath. */}
          <Text style={[font(800), { fontSize: 17, color: colors.text, letterSpacing: -0.2 }]} numberOfLines={1}>{lenderName}</Text>
          {offer.lenderName && offer.partner?.name ? (
            <Text style={[font(500), { fontSize: 10.5, color: colors.muted, marginTop: 1 }]}>{t.viaPrefix} {offer.partner.name}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
            {offer.applied ? (
              <View style={styles.appliedPill}>
                <Icon name="check_circle" size={12} color={colors.primary} />
                <Text style={[font(700), { fontSize: 10.5, color: colors.primary }]}>{appliedLabel}</Text>
              </View>
            ) : null}
            {offer.offerLikelihood && offer.offerLikelihood !== '0' ? (
              <View style={styles.trustPill}>
                <Icon name="bolt" size={11} color={colors.greenDeep} />
                <Text style={[font(700), { fontSize: 10.5, color: colors.greenDeep }]}>{t.highMatchLabel}</Text>
              </View>
            ) : null}
            {offer.partner?.rbiApproved ? (
              <View style={styles.trustPill}>
                <Icon name="verified" size={12} color={colors.greenDeep} />
                <Text style={[font(700), { fontSize: 10.5, color: colors.greenDeep }]}>{t.rbiApprovedLabel}</Text>
              </View>
            ) : null}
            {offer.partner?.rating != null ? (
              <View style={styles.ratingPill}>
                <Icon name="star" size={11} color={colors.amber} />
                <Text style={[font(700), { fontSize: 11, color: colors.text }]}>{offer.partner?.rating.toFixed(1)}</Text>
              </View>
            ) : null}
          </View>
        </View>
        {badgeText ? (
          <View style={styles.badge}>
            <Text style={[font(700), { fontSize: 10.5, color: '#fff', letterSpacing: 0.2 }]}>{badgeText}</Text>
          </View>
        ) : null}
      </View>

      {hasEmi ? (
        <>
          {emiOptions.length > 1 ? (
            <Chips
              group="Tenure"
              style={{ marginTop: 16 }}
              options={emiOptions.map(o => ({ label: `${o.tenureMonths} mo`, value: String(o.tenureMonths) }))}
              value={String(tenureMonths)}
              onChange={v => setTenureMonths(Number(v))}
            />
          ) : null}

          {/* Hero metric — the one number that matters most, set apart from the
              secondary interest/repayment figures rather than three equal columns. */}
          <View style={styles.emiHero}>
            <View>
              <Text style={[font(600), { fontSize: 11.5, color: colors.greenDeep }]}>{t.monthlyEmiLabel}</Text>
              <Text style={[font(800), { fontSize: 26, color: colors.primary, letterSpacing: -0.5, marginTop: 2 }]}>{rupee(selected!.monthlyEmi)}</Text>
            </View>
            <View style={styles.heroDiv} />
            <View style={{ flex: 1, gap: 8 }}>
              <MiniStat label={t.fareTotalInterest} value={rupee(selected!.totalInterestPayable)} />
              <MiniStat label={t.totalRepaymentLabel} value={rupee(selected!.totalRepaymentAmount)} />
            </View>
          </View>
        </>
      ) : (
        // No priced EMI yet — a real lender whose rate is only known after
        // approval (e.g. UnitySFB/MoneyView elsewhere in this app), or a BRE
        // that hasn't returned any options. Still shows what IS known —
        // amount/rate/disbursal — rather than an empty placeholder.
        <View style={styles.pendingBox}>
          <Metric label={t.eligibleAmount} value={rupee(offer.amount)} highlight />
          <Metric label={t.fareRateLabel} value={`${offer.apr}% p.a.`} />
          <Metric label={t.disbursalTimeLabel} value={offer.partner?.disbursalTimeHrs ? `${offer.partner?.disbursalTimeHrs} ${t.hrSuffix}` : t.instantWord} />
        </View>
      )}

      {/* Fee breakdown — a compact "receipt" strip rather than another metrics row. */}
      <View style={styles.receipt}>
        <View style={{ flex: 1 }}>
          <Text style={[font(500), { fontSize: 11, color: colors.muted }]}>{t.processingFeeLabel}</Text>
          <Text style={[font(700), { fontSize: 13, color: colors.text, marginTop: 1 }]}>
            {rupee(offer.processingFeeAmount)} <Text style={{ color: colors.textSoft, fontSize: 11 }}>+ {rupee(offer.gstOnProcessingFee)} GST</Text>
          </Text>
        </View>
        <Icon name="arrow_forward" size={14} color={colors.muted} />
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          <Text style={[font(500), { fontSize: 11, color: colors.muted }]}>{t.youReceiveLabel}</Text>
          <Text style={[font(800), { fontSize: 14, color: colors.greenDeep, marginTop: 1 }]}>{rupee(offer.netDisbursalAmount)}</Text>
        </View>
      </View>

      {offer.partner?.features?.length ? (
        <View style={styles.featuresBox}>
          {offer.partner?.features.map((f, i) => <ValidRow key={i} text={f} />)}
        </View>
      ) : null}

      <View style={{ marginTop: 16 }}>
        {/* Record the selection in our funnel; select() then opens the lender's
            page in the in-app WebView (or the handoff screen when there's no
            deep link). */}
        <SparkleButton
          label={offer.applied ? t.applyAgainLabel : (offer.redirectionUrl ? t.applyLoan : t.selectOffer)}
          onPress={() => onSelect(offer, selected?.id)}
          // Includes the lender name — the offers screen can show several
          // cards at once, each with an otherwise-identical "Apply"/"Apply
          // Again" label; without this every card registered under the same
          // id and the agent could only ever reach the first one in the list.
          accessibilityLabel={`${offer.applied ? t.applyAgainLabel : (offer.redirectionUrl ? t.applyLoan : t.selectOffer)} — ${lenderName}`}
        />
      </View>
    </View>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  // Label stacked above the value so large currency amounts (e.g. ₹1,87,03,860)
  // get the full column width and never overflow the card. adjustsFontSizeToFit
  // is a final safeguard for extreme amounts.
  return (
    <View>
      <Text style={[font(500), { fontSize: 11, color: colors.textSoft }]} numberOfLines={1}>{label}</Text>
      <Text
        style={[font(700), { fontSize: 13, color: colors.text }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {value}
      </Text>
    </View>
  );
}
function Metric({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[font(500), { fontSize: 10.5, color: colors.muted }]}>{label}</Text>
      <Text style={[font(800), { fontSize: highlight ? 16 : 13.5, color: highlight ? colors.primary : colors.text, marginTop: 2 }]}>{value}</Text>
    </View>
  );
}
function ValidRow({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="check_circle" size={15} color={colors.mint} />
      <Text style={[font(500), { fontSize: 12, color: colors.textMid }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 18,
    shadowColor: '#0A3F41',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  // Border only — a whole-card translucent tint looked patchy once the hero
  // EMI/receipt/pending boxes (each with their own opaque background) sat on
  // top of it, breaking the wash into uneven visible rectangles.
  cardRecommended: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  bank: { width: 48, height: 48, borderRadius: 13, backgroundColor: '#E1F3F3', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  // A real lender logo already carries its own colours — show it on plain white
  // (no mint tint/frame) so it renders cleanly and reads well.
  bankLogo: { backgroundColor: '#FFFFFF' },
  trustPill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.chip, borderRadius: 20, paddingHorizontal: 7, paddingVertical: 2.5 },
  appliedPill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(7,159,160,0.12)', borderWidth: 1, borderColor: 'rgba(7,159,160,0.35)', borderRadius: 20, paddingHorizontal: 7, paddingVertical: 2.5 },
  ratingPill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(245,166,36,0.14)', borderRadius: 20, paddingHorizontal: 7, paddingVertical: 2.5 },
  badge: { backgroundColor: colors.primary, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, shadowColor: '#0A3F41', shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  emiHero: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    backgroundColor: colors.surfaceSoft,
    borderRadius: 14,
    padding: 14,
    gap: 14,
  },
  heroDiv: { width: 1, height: 40, backgroundColor: colors.lineSoft },
  pendingBox: {
    flexDirection: 'row',
    marginTop: 16,
    backgroundColor: colors.surfaceSoft,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  featuresBox: { gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  selectBtn: { width: '100%', flexDirection: 'row', gap: 6, height: 48, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  shine: { position: 'absolute', top: -16, height: 80, width: 40 },
  info: { marginTop: 16, backgroundColor: 'rgba(44,110,143,0.07)', borderRadius: 16, padding: 16 },
  flex: { marginTop: 14, backgroundColor: 'rgba(255,255,255,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)', borderRadius: 16, padding: 16 },
  flexIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#E1F3F3', alignItems: 'center', justifyContent: 'center' },
  updateBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, marginTop: 14 },
});
