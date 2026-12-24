import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Image, ScrollView } from 'react-native';
import { Screen } from '../components/Frame';
import Icon from '../components/Icon';
import { PrimaryButton } from '../components/Controls';
import { colors, font, rupee } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { api, isAuthed, Offer } from '../api/client';
import { loadOffersCache, saveOffersCache, clearOffersCache } from '../state/session';
import { useOfferSelect, displayLenderName } from './offers';
import { useVoiceTarget } from '../voice/useVoiceTarget';
import { useAgentFx, AgentRing } from '../feedback/useAgentFx';
import { agentApproach, agentSettle, registerScroller } from '../feedback/agentFx';
import { registerFocusHandler } from '../voice/agentFocus';
import { parseFocusQuery } from '../voice/focusTargets';
import { useCallActive } from '../voice/useCallActive';
import YubiOffersTab from '../components/YubiOffersTab';
import { LogoLockup } from '../components/Logo';
import { offersViewFor, unappliedOffers } from '../utils/pastApplication';
import { offersErrorKeyFor, offersErrorText } from '../utils/offersError';
import { REVASURE_POLL_MS, shouldPollRevasure } from '../utils/revasureSearch';
import RevasureSearchCard, { type RevasureSearchInfo } from '../components/RevasureSearchCard';

/** "just now / 5m ago / 2h ago / on 24 Aug" for the saved-offers timestamp,
 *  in the current language ('t' from useT()). */
function agoLabel(ts: number | null, t: Record<string, string>): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return t.agoJustNow;
  if (diff < 3_600_000) return t.agoMinutesTemplate.replace('{n}', String(Math.floor(diff / 60_000)));
  if (diff < 86_400_000) return t.agoHoursTemplate.replace('{n}', String(Math.floor(diff / 3_600_000)));
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/**
 * My Offers — the user's saved eligible (Aurix) offers, cached locally so they
 * appear instantly and offline, shown as the same rich tiles as the result
 * screen. A top-right Refresh re-runs prequalify on the backend (which re-calls
 * Aurix). With no offers, the screen becomes an engaging "apply for a loan" CTA.
 */
export default function MyOffers() {
  const { state, set, mergeApiContext, go, showToast } = useStore();
  const t = useT();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [appId, setAppId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  // No open offers, but the server says this person already applied (to every offer we had, or
  // with a partner lender): show "track it in My Loans" instead of the first-time screen.
  const [pastApplied, setPastApplied] = useState(false);
  // Two sources of offers: 'knight' = our matched (Aurix/Knight Fintech) offers;
  // 'yubi' = the Yubi Markets web journey hosted inline in its own tab.
  const [tab, setTab] = useState<'knight' | 'yubi'>('knight');
  // Explore-lenders webview is lazily mounted on first visit, then kept alive
  // (hidden) across tab switches so the partner journey keeps its place instead
  // of reloading every time. Bumping `yubiKey` remounts it — a fresh start from
  // the refresh icon beside the tab label.
  const [yubiMounted, setYubiMounted] = useState(false);
  const [yubiKey, setYubiKey] = useState(0);
  const openYubi = () => { setYubiMounted(true); setTab('yubi'); };
  const refreshYubi = () => { setYubiMounted(true); setTab('yubi'); setYubiKey(k => k + 1); };

  // Apply from My Offers → back from the offers result returns here (not into
  // the funnel). See back() in store.ts.
  const startApply = () => { set({ offersReturn: 'fare', applicationId: null, offersError: '' }); go('basicpan'); };

  // Tapping a tile applies inline via the shared handler. Removed from the
  // list, not just re-labelled — once applied, an offer is tracked in My
  // Loans, not shown here (same reasoning, same behaviour as the website).
  const select = useOfferSelect(id => setOffers(prev => {
    const left = prev.filter(o => o.id !== id);
    // Also drop it from the saved copy: this screen shows that copy first every time it opens, and an
    // offer already applied to would look brand new there (a tap then said "already applied").
    if (state.applicationId) saveOffersCache({ applicationId: state.applicationId, savedAt: Date.now(), offers: left }).catch(() => {});
    return left;
  }));
  const callLive = useCallActive();
  // The offers list scrolls inside its own ScrollView (the <Screen> is scroll={false}),
  // so register it as the agent's scroller — lets both Ruby's `highlight` and the
  // ambient demo scroll a card into view before ringing it.
  const listRef = useRef<ScrollView>(null);
  const listOffset = useRef(0);
  // Pause the ambient "look through the offers" demo the moment the user touches
  // the list (so it never scrolls a card out from under a tap), then resume.
  const [demoPaused, setDemoPaused] = useState(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pauseDemo = () => {
    setDemoPaused(true);
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setDemoPaused(false), 5000);
  };
  useEffect(() => () => { if (resumeTimer.current) clearTimeout(resumeTimer.current); }, []);

  // The agent's `highlight` tool points at the offer it is talking about: scroll
  // that lender's card into view and ring it (no change to the offer).
  useEffect(() => {
    const names = offers.map(o => displayLenderName(o.lenderName || o.partner?.name));
    if (!names.length) return undefined;
    return registerFocusHandler(state.screen, (query) => {
      const { lender } = parseFocusQuery(query, names);
      const name = lender ?? (names.length === 1 ? names[0] : undefined);
      if (!name) return false;
      const label = `offer ${name}`;
      agentApproach(state.screen, { label }).then(() => setTimeout(() => agentSettle({ label }), 2600));
      return true;
    });
  }, [offers, state.screen]);

  // Register the offers ScrollView as this screen's scroller so reveal-into-view works.
  useEffect(() => {
    if (!offers.length) return undefined;
    return registerScroller(state.screen, {
      scrollToY: y => listRef.current?.scrollTo({ y, animated: true }),
      getOffset: () => listOffset.current,
      measureViewport: cb => {
        const node = listRef.current as unknown as import('react-native').View | null;
        if (!node) return;
        node.measureInWindow((_x, y, _w, h) => cb(y, h));
      },
      topInset: 0,
      bottomInset: 120,
    });
  }, [offers.length, state.screen]);

  // Ambient demo: when NO call is live, Ruby "looks through" the offers on her
  // own — scrolling each card into view and ringing it in turn. Silent (no agent
  // sound when nobody is on a call) and pauses the moment a real call starts.
  useEffect(() => {
    const names = offers.map(o => displayLenderName(o.lenderName || o.partner?.name));
    if (names.length < 2 || callLive || demoPaused) return undefined;
    let i = 0;
    let stopped = false;
    const step = () => {
      if (stopped) return;
      const label = `offer ${names[i % names.length]}`;
      agentApproach(state.screen, { label }, { silent: true }).then(() => {
        if (!stopped) setTimeout(() => agentSettle({ label }), 1500);
      });
      i += 1;
    };
    const id = setInterval(step, 2800);
    const first = setTimeout(step, 600);
    return () => { stopped = true; clearInterval(id); clearTimeout(first); };
  }, [offers, callLive, demoPaused, state.screen]);

  // Local-first: show cached offers immediately, then reconcile with the backend.
  const hydrate = useCallback(async () => {
    const cache = await loadOffersCache();
    if (cache) {
      const cached = (cache.offers as Offer[]).filter(o => !o.applied);
      setOffers(cached);
      setAppId(cache.applicationId);
      setSavedAt(cache.savedAt);
      if (cache.applicationId) set({ applicationId: cache.applicationId, offersReturn: 'fare' });
    }
    setLoading(false);
    if (!isAuthed()) return;
    try {
      const r: any = await api.listApplications();
      const apps: any[] = r?.applications || [];
      mergeApiContext({ applications: apps });
      // What to show is read from the server's applications alone (utils/pastApplication.ts), so
      // it is the same right after a logout → login as it was before. "Has offers" means offers
      // still worth showing: ones already applied to are tracked in My Loans, not here.
      const view = offersViewFor(apps);
      if (view.kind === 'offers') {
        const withOffers = view.application;
        const list = unappliedOffers(withOffers) as Offer[];
        const now = Date.now();
        setOffers(list);
        setAppId(withOffers.id);
        setSavedAt(now);
        setPastApplied(false);
        set({ applicationId: withOffers.id, offersReturn: 'fare' });
        saveOffersCache({ applicationId: withOffers.id, savedAt: now, offers: list });
      } else {
        // The backend authoritatively has NO open offers for this account. The fetch succeeded,
        // so the cache is stale — clear it and the display instead of leaving the previous
        // offers on screen. (On a fetch FAILURE we fall to the catch below and keep the cache,
        // for offline resilience.)
        setOffers([]);
        setAppId(null);
        setSavedAt(null);
        await clearOffersCache().catch(() => {});
        // A fresh offersError (or the no-offers pop-up) means we just landed here straight from
        // the loader: this screen already holds that attempt's reason and application — leave
        // both alone, or Retry / the Explore-lenders tab have nothing left to work on.
        if (state.offersError || state.offersFallback) return;
        if (view.kind === 'no_offers') {
          // An earlier check found nothing. That result lived only in memory and was lost on
          // logout; restore it from the server so the screen is the one they left (the reason,
          // Retry, Update details, Explore lenders) and not the first-time "Apply for a loan".
          // A strings-table KEY, not the sentence: it is turned into text when shown, so it
          // follows the app language even if that changes later (utils/offersError.ts).
          const friendly = offersErrorKeyFor(view.reason) || 'findingErrNotEligible';
          setPastApplied(false);
          set({ applicationId: view.application.id, offersReturn: 'fare', offersError: friendly });
        } else if (view.kind === 'applied') {
          setPastApplied(true);
          set({ applicationId: view.application.id, offersReturn: 'fare' });
        } else {
          setPastApplied(false);
          set({ applicationId: null });
        }
      }
    } catch {
      /* offline / not signed in — keep whatever the cache gave us */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { hydrate(); }, [hydrate]);
  // The server's live search status (lenders asked, offers found) for the searching card.
  const [searchInfo, setSearchInfo] = useState<RevasureSearchInfo | null>(null);

  // Revasure's lenders are still being asked (utils/revasureSearch.ts): check the application again
  // every few seconds and show each offer as it is saved. When the search ends with no offer at all,
  // carry on as the loader would have (the Explore-lenders tab when Yubi is on).
  useEffect(() => {
    if (!state.revasureSearching || !state.applicationId) return undefined;
    const id = state.applicationId;
    const startedAt = Date.now();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let r: any = null;
      try { r = await api.getApplication(id); } catch { /* offline: try again next tick */ }
      if (stopped) return;
      const app = r?.application;
      if (r?.revasureOffers) setSearchInfo(r.revasureOffers);
      const list = app ? (unappliedOffers(app) as Offer[]) : [];
      if (list.length) {
        const now = Date.now();
        setOffers(list);
        setAppId(id);
        setSavedAt(now);
        setPastApplied(false);
        set({ offersError: '' });
        saveOffersCache({ applicationId: id, savedAt: now, offers: list });
      }
      if (r && !shouldPollRevasure(r, startedAt, Date.now())) {
        set({ revasureSearching: false });
        if (!list.length && state.altOffersEnabled) openYubi();
        return;
      }
      timer = setTimeout(tick, REVASURE_POLL_MS);
    };
    timer = setTimeout(tick, REVASURE_POLL_MS);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.revasureSearching, state.applicationId]);

  // Retry: re-run eligibility (→ Aurix) through the same animated "finding
  // offers" loader as the first attempt. finding.tsx makes the prequalify call
  // and lands back here with the offers or the failure state.
  const retryEligibility = () => {
    if (!state.applicationId) return;
    go('finding');
  };

  const hasOffers = offers.length > 0;

  // Show the "Explore lenders" tab only once the user has actually applied and
  // has a result to build on (an eligibility run exists → applicationId set).
  // Before that, the Yubi tab has nothing to refer and would just repeat the
  // "Apply for a loan" CTA that Instant offers already shows — a confusing
  // duplicate. So first-timers see a single, tab-less Instant-offers screen;
  // the tab bar appears after the first apply, positive or negative.
  const showTabs = state.altOffersEnabled && !!state.applicationId;

  // Arrived from the loading screen's no-offers pop-up (utils/offersFallback.ts): open straight on
  // the Yubi tab so the applicant carries on with other lenders. Read once, then cleared.
  useEffect(() => {
    if (!state.offersFallback) return;
    set({ offersFallback: false });
    if (showTabs) openYubi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tell the voice agent which lenders are on screen. Without this she only had "not eligible" and told a customer who was
  // looking at other lenders' offers that the application was not approved (2026-12-24).
  useEffect(() => {
    mergeApiContext({
      explore_lenders: tab === 'yubi' ? {
        showing: true,
        note: 'The first lenders had no matching offer, so the app is now showing the user MORE LENDERS inside this page (you cannot read or press it). The application is not over: never say rejected, declined or not approved. Tell them we are trying other lenders for them, and to look through the offers here and tap Proceed on one they like.',
      } : undefined,
    });
  }, [tab, mergeApiContext]);

  // If the tabs disappear (e.g. after a logout/reset clears applicationId while
  // parked on the Yubi tab), fall back to the Instant-offers view.
  useEffect(() => {
    if (!showTabs && tab === 'yubi') setTab('knight');
  }, [showTabs, tab]);

  // Title + (conditional) two-source tab bar, shared by both tab layouts.
  const header = (
    <>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[font(800), styles.title]}>{t.myOffersTitle}</Text>
          <Text style={[font(400), styles.sub]} numberOfLines={2}>
            {tab === 'yubi'
              ? t.offersTabYubiSub
              : hasOffers ? t.savedUpdatedTemplate.replace('{n}', String(offers.length)).replace('{ago}', agoLabel(savedAt, t as any)) : t.myOffersSubGeneric}
          </Text>
        </View>
        {/* SwiftLoan branding lockup — shown on both tabs in place of the old
            "Recheck offers" action, so the marketplace always reads as ours. */}
        <LogoLockup size={26} />
      </View>
      {/* Tab bar only once an application exists (develop) — each tab opens/refreshes the
          partner journey as on main: Explore lenders reopens it, the refresh icon restarts it. */}
      {showTabs && (
        <View style={styles.tabsRow}>
          {(['knight', 'yubi'] as const).map(k => (
            <Pressable key={k} onPress={() => (k === 'yubi' ? openYubi() : setTab(k))} accessibilityRole="tab" style={styles.tabBtn}>
              <View style={styles.tabLabelRow}>
                {/* Sparkle marks the lender marketplace tab as the richer, exciting
                    destination — not a secondary "more" option. */}
                {k === 'yubi' ? <Icon name="auto_awesome" size={15} color={tab === k ? colors.primary : colors.textSoft} /> : null}
                <Text style={[font(tab === k ? 800 : 600), styles.tabTxt, tab === k && styles.tabTxtOn]}>
                  {k === 'knight' ? t.offersTabKnight : t.offersTabYubi}
                </Text>
                {/* Refresh beside the active Explore-lenders label: restart the
                    partner journey from the beginning (the tab otherwise keeps its
                    state across switches). */}
                {k === 'yubi' && tab === 'yubi' ? (
                  <Pressable onPress={refreshYubi} hitSlop={10} accessibilityRole="button" accessibilityLabel={t.recheckOffers}>
                    <Icon name="refresh" size={16} color={colors.primary} />
                  </Pressable>
                ) : null}
              </View>
              <View style={[styles.tabUnderline, tab === k && styles.tabUnderlineOn]} />
            </Pressable>
          ))}
        </View>
      )}
    </>
  );

  // One stable layout for both tabs: the <Screen> wrapper, the branding header
  // and the tab bar stay mounted across switches — only the body below swaps.
  // Previously each tab returned its own <Screen> (scroll vs non-scroll), so
  // switching remounted the whole screen and the header/tabs visibly jumped.
  return (
    <Screen scroll={false} bottomNav padded={false}>
      <View style={{ paddingHorizontal: 18 }}>{header}</View>
      {/* Body area below the header + tab bar. Both tab bodies live here and fill
          it exactly (absolute). The Explore-lenders body is lazily mounted on first
          visit, then kept MOUNTED and on-screen-sized across tab switches — when it
          is not the active tab it is moved BEHIND (opacity 0, zIndex -1), NOT set to
          display:none. Toggling a react-native-webview (or an ancestor) to
          display:none detaches the native web view, which RELOADS the partner page
          on return and loses the user's place in the journey; keeping it laid out
          and attached preserves it. `yubiKey` remounts it on an explicit refresh. */}
      <View style={{ flex: 1, marginTop: 8 }}>
        {yubiMounted ? (
          <View
            style={tab === 'yubi' ? styles.tabBody : styles.tabBodyHidden}
            pointerEvents={tab === 'yubi' ? 'auto' : 'none'}
          >
            <YubiOffersTab key={yubiKey} onApply={startApply} />
          </View>
        ) : null}
        {tab === 'knight' ? (
        // Instant offers: the matched offers list / empty state, scrolling
        // inside the stable frame.
        <ScrollView
          ref={listRef}
          onScroll={e => { listOffset.current = e.nativeEvent.contentOffset.y; }}
          onTouchStart={pauseDemo}
          scrollEventThrottle={32}
          style={styles.tabBody}
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 120 }}
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <View style={{ paddingTop: 60, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : !hasOffers && state.revasureSearching ? (
            <View style={{ marginTop: 12 }}><RevasureSearchCard info={searchInfo} /></View>
          ) : hasOffers ? (
            <>
              {state.revasureSearching ? <RevasureSearchCard info={searchInfo} /> : null}
              {offers.length >= 2 ? (
                <Pressable
                  onPress={() => go('compare')}
                  accessibilityRole="button"
                  accessibilityLabel={t.compareAllOffersTemplate.replace('{n}', String(offers.length))}
                  style={({ pressed }) => [styles.compareBtn, pressed && { opacity: 0.75 }]}
                >
                  <View style={styles.compareIcon}>
                    <Icon name="balance" size={20} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[font(700), styles.compareLabel]}>{t.compareAllOffersTemplate.replace('{n}', String(offers.length))}</Text>
                    <Text style={[font(500), styles.compareSub]}>{t.compareOffersSub}</Text>
                  </View>
                  <Icon name="chevron_right" size={22} color={colors.primary} />
                </Pressable>
              ) : null}
              <View style={{ gap: 14 }}>
                {offers.map(o => (
                  <MyOfferCard key={o.id} offer={o} onSelect={select} />
                ))}
              </View>
              {/* More lender options live in the "Explore lenders" tab above. */}
              <Pressable onPress={openYubi} style={styles.moreRow} accessibilityRole="button">
                <Icon name="storefront" size={15} color={colors.primary} />
                <Text style={[font(600), { fontSize: 12.5, color: colors.primary }]}>{t.offersSeeYubi}</Text>
              </Pressable>
            </>
          ) : (
            <EmptyOffers
              onApply={startApply}
              onRetry={retryEligibility}
              offersError={state.offersError}
              onSeeYubi={openYubi}
              applied={pastApplied}
              onViewLoans={() => go('loans')}
            />
          )}
        </ScrollView>
        ) : null}
      </View>
    </Screen>
  );
}

/** My Offers card — the eligible/partner-lender offer tile (per design). */
function MyOfferCard({ offer, onSelect }: { offer: Offer; onSelect: (offer: Offer) => void }) {
  const t = useT();
  const name = displayLenderName(offer.lenderName || offer.partner?.name);
  const logoUri = offer.lenderLogoUrl || offer.partner?.logoUrl;
  const highMatch = !!offer.offerLikelihood && offer.offerLikelihood !== '0';
  const disbursal = offer.partner?.disbursalTimeHrs ? `${offer.partner.disbursalTimeHrs} ${t.hrSuffix}` : t.instantWord;
  const applied = offer.applied;
  // Lets the agent scroll this card into view and ring it while it talks about
  // the offer (driven by the `highlight` tool via the screen's focus handler).
  const fx = useAgentFx(`offer ${name}`);

  // Same reasoning as offers.tsx's OfferCard (see its own comment): a bare
  // lender name auto-discovered from the card never matches a generic "apply"
  // query, only a query that happens to name the lender exactly — and this
  // card had NO voice registration at all before, generic or otherwise
  // (confirmed live: select_option on a lender name here returned not_found
  // even though the card was on screen), so "Apply to <lender>" is a genuinely
  // new fix here, not just a label rename.
  useVoiceTarget(
    `Apply to ${name}`,
    { kind: 'button', onTap: () => onSelect(offer) },
    [offer],
  );

  return (
    <View ref={fx.ref} style={styles.card}>
      {/* Partner-lender pill floats over the divider on the right. */}
      <View style={[styles.partnerPill, applied && { backgroundColor: colors.greenDeep }]}>
        <Text style={[font(700), { fontSize: 11.5, color: '#fff' }]}>{applied ? t.lenderStatusApplied : t.partnerLenderLabel}</Text>
      </View>

      {/* Header (inside the box): logo · name / high-match */}
      <View style={styles.headRow}>
        <View style={[styles.logoBox, logoUri ? styles.logoBoxImg : null]}>
          {logoUri ? (
            <Image source={{ uri: logoUri }} style={{ width: 42, height: 42 }} resizeMode="contain" />
          ) : (
            <Icon name={offer.partner?.icon || 'account_balance'} size={26} color={colors.primary} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[font(800), styles.lender]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72}>{name}</Text>
          {highMatch ? (
            <View style={styles.matchChip}>
              <Icon name="bolt" size={12} color={colors.greenDeep} />
              <Text style={[font(700), { fontSize: 11, color: colors.greenDeep }]}>{t.highMatchLabel}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.divider} />

      {/* amount + interest rate on one row · disbursal chip · receipt · apply */}
      <View>
        <View style={styles.amountRow}>
          <View style={{ flex: 1 }}>
            <Text style={[font(500), { fontSize: 12.5, color: colors.textSoft }]}>{t.eligibleAmount}</Text>
            <Text style={[font(800), styles.amount]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{rupee(offer.amount)}</Text>
          </View>
          <View style={styles.rateCol}>
            <View style={styles.rateIcon}><Icon name="percent" size={13} color={colors.primary} /></View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[font(500), { fontSize: 11, color: colors.textSoft }]}>{t.fareRateLabel}</Text>
              <Text style={[font(800), { fontSize: 15, color: colors.text, marginTop: 1 }]}>{offer.apr}% p.a.</Text>
            </View>
          </View>
        </View>

        <View style={styles.disbursalChip}>
          <Icon name="schedule" size={13} color={colors.greenDeep} />
          <Text style={[font(700), { fontSize: 11.5, color: colors.greenDeep }]}>{disbursal} {t.disbursalSuffix}</Text>
        </View>

        <View style={styles.receipt}>
          <View style={{ flex: 1 }}>
            <Text style={[font(500), { fontSize: 11.5, color: colors.muted }]}>{t.processingFeeLabel}</Text>
            <Text style={[font(700), { fontSize: 12.5, color: colors.text, marginTop: 1 }]} numberOfLines={1}>
              {rupee(offer.processingFeeAmount)} <Text style={{ color: colors.textSoft, fontSize: 11 }}>+ {rupee(offer.gstOnProcessingFee)} GST</Text>
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[font(500), { fontSize: 11.5, color: colors.muted }]}>{t.youReceiveLabel}</Text>
            <Text style={[font(800), { fontSize: 14, color: colors.greenDeep, marginTop: 1 }]}>{rupee(offer.netDisbursalAmount)}</Text>
          </View>
        </View>

        <Pressable onPress={() => onSelect(offer)} style={styles.applyBtn} accessibilityLabel={`Apply to ${name}`}>
          <Text style={[font(700), { fontSize: 15, color: '#fff' }]}>{applied ? t.applyAgainLabel : (offer.redirectionUrl ? t.applyLoan : t.selectOffer)}</Text>
          <Icon name="arrow_forward" size={18} color="#fff" />
        </Pressable>
      </View>
      <AgentRing fx={fx} radius={18} inset={-4} />
    </View>
  );
}

/**
 * No-offers state. Plain "never applied yet" is an engaging apply prompt.
 * A failed/empty attempt (offersError set, e.g. returning from the loader)
 * shows what went wrong instead, with a lighter Retry alongside the option
 * to go change details — this used to be a separate "Offers" screen, but
 * My Offers is the one place results (good or bad) are shown.
 */
function EmptyOffers({
  onApply,
  onRetry,
  offersError,
  onSeeYubi,
  applied,
  onViewLoans,
}: {
  onApply: () => void;
  onRetry: () => void;
  offersError: string;
  onSeeYubi: () => void;
  /** Nothing left to pick here because they already applied: point to My Loans. */
  applied: boolean;
  onViewLoans: () => void;
}) {
  const t = useT();
  const { state } = useStore();
  const failed = !!offersError;
  // A failure the screen is holding right now outranks "you already applied".
  const showApplied = applied && !failed;
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={failed ? 'error' : showApplied ? 'task_alt' : 'local_offer'} size={40} color={colors.primary} />
      </View>
      <Text style={[font(800), { fontSize: 20, color: colors.text, marginTop: 18, textAlign: 'center' }]}>
        {failed ? t.couldntFetchOffers : showApplied ? t.appliedAllTitle : t.noOffersYet}
      </Text>
      <Text style={[font(400), { fontSize: 14, color: colors.textSoft, marginTop: 8, textAlign: 'center', lineHeight: 20 }]}>
        {offersErrorText(offersError, t) || (showApplied ? t.appliedAllMsg : t.fareEmptyMsgGeneric)}
      </Text>

      {showApplied ? (
        <View style={{ width: '100%', marginTop: 22, gap: 10 }}>
          <PrimaryButton label={t.viewMyLoans} icon="arrow_forward" onPress={onViewLoans} />
          <Pressable style={styles.updateBtn} onPress={onApply}>
            <Icon name="add" size={18} color={colors.text} />
            <Text style={[font(600), { color: colors.text, fontSize: 14 }]}>{t.applyNewLoan}</Text>
          </Pressable>
        </View>
      ) : failed ? (
        <View style={{ width: '100%', marginTop: 22, gap: 10 }}>
          <PrimaryButton label={t.retryLabel} icon="refresh" onPress={onRetry} />
          <Pressable style={styles.updateBtn} onPress={onApply}>
            <Icon name="tune" size={18} color={colors.text} />
            <Text style={[font(600), { color: colors.text, fontSize: 14 }]}>{t.updateDetailsRetry}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.benefits}>
            <Benefit icon="bolt" text={t.benefitFast} />
            <Benefit icon="shield" text={t.benefitSoftCheck} />
            <Benefit icon="storefront" text={t.benefitCompare} />
          </View>

          <View style={{ width: '100%', marginTop: 22 }}>
            <PrimaryButton label={t.applyForLoan} icon="arrow_forward" onPress={onApply} />
          </View>
        </>
      )}

      {/* Alternative offers live in the "Yubi" tab — point there once an
          eligibility run exists to refer (applicationId set, e.g. after a failed
          Aurix attempt). */}
      {state.altOffersEnabled && state.applicationId ? (
        <Pressable onPress={onSeeYubi} style={styles.seeYubiBtn} accessibilityRole="button">
          <Icon name="storefront" size={18} color={colors.primary} />
          <Text style={[font(700), { color: colors.primary, fontSize: 14 }]}>{t.offersSeeYubi}</Text>
          <Icon name="chevron_right" size={18} color={colors.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function Benefit({ icon, text }: { icon: string; text: string }) {
  return (
    <View style={styles.benefitRow}>
      <View style={styles.benefitIcon}><Icon name={icon} size={16} color={colors.primary} /></View>
      <Text style={[font(500), { flex: 1, fontSize: 13, color: colors.textMid }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8, marginBottom: 18 },
  title: { fontSize: 26, letterSpacing: -0.5, color: colors.text },
  // Fixed 2-line height so the tab bar below never shifts when the subtitle
  // text differs per tab (1 line on Instant offers, 2 on Explore lenders).
  sub: { fontSize: 13.5, lineHeight: 18, color: colors.textSoft, marginTop: 4, minHeight: 36 },
  refreshBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.chip, borderRadius: 20, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: 12, height: 38, marginTop: 2, minWidth: 104, justifyContent: 'center',
  },
  refreshLabel: { fontSize: 13, color: colors.primary },
  compareBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderWidth: 1, borderColor: '#BFE3E3', borderRadius: 18, paddingVertical: 12, paddingLeft: 12, paddingRight: 10, marginBottom: 16,
    backgroundColor: '#F2FAFA',
  },
  compareIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#DDF1F1', alignItems: 'center', justifyContent: 'center' },
  compareLabel: { fontSize: 15, color: colors.text },
  compareSub: { fontSize: 12, color: colors.textSoft, marginTop: 1 },
  updateBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 54, borderRadius: 16, borderWidth: 1.5, borderColor: colors.line },

  // ── Offer card ─────────────────────────────────────────────────────────
  card: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 22, padding: 16,
    shadowColor: '#0A3F41', shadowOpacity: 0.05, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 2,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoBox: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  logoBoxImg: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  lender: { fontSize: 16, color: colors.text, letterSpacing: -0.2 },
  divider: { height: 1, backgroundColor: colors.line, marginTop: 12, marginBottom: 14 },
  matchChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 5,
    backgroundColor: colors.chip, borderRadius: 9999, paddingVertical: 3, paddingHorizontal: 8,
  },
  partnerPill: {
    // Floats over the divider between the header and the amount, on the right.
    position: 'absolute', top: 56, right: 16, zIndex: 2,
    backgroundColor: colors.primary, borderRadius: 9999, paddingVertical: 6, paddingHorizontal: 12,
    shadowColor: '#0A3F41', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  amount: { fontSize: 24, color: colors.primary, letterSpacing: -0.6, marginTop: 2 },
  amountRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  rateCol: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rateIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' },
  disbursalChip: {
    flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 5, marginTop: 12,
    backgroundColor: colors.chip, borderRadius: 9999, paddingVertical: 4, paddingHorizontal: 10,
  },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  applyBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.primary, borderRadius: 14, height: 48, marginTop: 14 },
  moreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 18, paddingHorizontal: 20 },
  // Two-source tab bar (Knight Fintech | Yubi)
  tabsRow: { flexDirection: 'row', marginTop: 4, marginBottom: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  // Both tab bodies fill the body area exactly (same geometry, so switching never
  // resizes the WebView). The inactive Explore-lenders body is layered behind and
  // made invisible — NOT display:none — so its WebView stays attached and keeps its
  // page (see the body comment in the render).
  tabBody: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  tabBodyHidden: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0, zIndex: -1 },
  tabBtn: { flex: 1, alignItems: 'center', paddingBottom: 0 },
  tabLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  tabTxt: { fontSize: 14.5, color: colors.textSoft, paddingVertical: 10 },
  tabTxtOn: { color: colors.primary },
  tabUnderline: { height: 2.5, alignSelf: 'stretch', backgroundColor: 'transparent', borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  tabUnderlineOn: { backgroundColor: colors.primary },
  seeYubiBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1.5, borderColor: '#BFE3E3', backgroundColor: '#F2FAFA', width: '100%' },

  empty: { alignItems: 'center', paddingTop: 36, paddingHorizontal: 6 },
  emptyIcon: { width: 92, height: 92, borderRadius: 46, backgroundColor: '#E1F3F3', alignItems: 'center', justifyContent: 'center' },
  benefits: { width: '100%', marginTop: 24, gap: 12 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  benefitIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: '#E1F3F3', alignItems: 'center', justifyContent: 'center' },
});
