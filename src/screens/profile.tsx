import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Alert, Image, ActivityIndicator, Linking } from 'react-native';
import { launchCamera, launchImageLibrary, Asset } from 'react-native-image-picker';
import { ensureCameraPermission } from '../utils/cameraPermission';
import { Screen } from '../components/Frame';
import Icon from '../components/Icon';
import { Field, Toggle } from '../components/Controls';
import { Calendar, formatDob as formatDobParts, useDobVoiceTarget } from '../components/Calendar';
import { Loading } from '../components/common/Loading';
import { ErrorState } from '../components/common/ErrorState';
import { colors, font } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { api, ApiError, isAuthed, uploadAvatar } from '../api/client';
import { serverErrorText, serverErrorReason } from '../utils/serverErrors';
import { NAME_MAX, EMAIL_MAX, sanitizeNameInput, cleanName } from '../utils/inputLimits';
import { isEmailCode, isVerifiedEmail, looksLikeEmail } from '../utils/emailVerify';
import { EmailVerifyModal } from '../components/EmailVerifyModal';
import { requestConfirmation } from '../voice/ui/confirmationBridge';
import { useVoiceTarget } from '../voice/useVoiceTarget';
import { VoiceHidden } from '../voice/screenGraph';

const AVATAR_MIME: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function initials(name: string) {
  return (name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('') || 'U').toUpperCase();
}

function formatDob(dob: string, notSetLabel: string): string {
  if (!dob) return notSetLabel;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return notSetLabel;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

const LINKS = [
  { icon: 'help', key: 'linkFaqs', help: true },
  { icon: 'shield_person', key: 'linkPrivacy' },
  { icon: 'description', key: 'linkTerms' },
  { icon: 'account_balance', key: 'linkLending' },
  { icon: 'gavel', key: 'linkGrievance' },
  { icon: 'delete', key: 'linkDelete' },
];

export default function Profile() {
  const t = useT();
  const { state, set, go, showToast, reset, mergeApiContext, markUrgentContext } = useStore();
  const [loading, setLoading] = useState(isAuthed());
  const [err, setErr] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  // Local {y,m,d} mirror of state.pdDob (a plain ISO string) — the shared
  // Calendar picker + its voice target both work in this shape (see
  // aboutyou.tsx, which wires DOB the same way). Synced from pdDob whenever
  // edit mode opens, written back into pdDob on save.
  const [dob, setDob] = useState<{ y: number; m: number; d: number } | null>(null);
  useDobVoiceTarget(dob, setDob);
  // Seed the voice-visible `dob` from the persisted pdDob as soon as it loads,
  // not just when edit mode opens — otherwise the voice agent's "Date" target
  // reads empty even though a DOB is already on file and shown read-only above.
  useEffect(() => {
    if (dob || !state.pdDob) return;
    const d = new Date(state.pdDob);
    if (!Number.isNaN(d.getTime())) setDob({ y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() });
  }, [state.pdDob, dob]);

  // Hidden gesture: tapping the "Personal details" header 5× in a row (each tap
  // within 1.5s of the last) reveals the voice assistant FAB. See App.tsx.
  const tapCount = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSecretTap = useCallback(() => {
    if (state.voiceFabUnlocked) return;
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapCount.current += 1;
    if (tapCount.current >= 5) {
      tapCount.current = 0;
      set({ voiceFabUnlocked: true });
      showToast(t.voiceUnlocked, { kind: 'success' });
      return;
    }
    tapTimer.current = setTimeout(() => { tapCount.current = 0; }, 1500);
  }, [state.voiceFabUnlocked, set, showToast, t.voiceUnlocked]);

  // Load the profile from the backend (when signed in) and hydrate the store.
  const load = useCallback(async () => {
    if (!isAuthed()) { setLoading(false); return; }
    setErr(null); setLoading(true);
    try {
      const { user }: any = await api.me();
      set({
        authUser: user,
        pdName: user.fullName || user.firstName || state.pdName,
        pdEmail: user.email || state.pdEmail,
        pdPhone: user.phone ? `+91 ${user.phone}` : state.pdPhone,
        pdDob: user.dob ? new Date(user.dob).toISOString().slice(0, 10) : state.pdDob,
        // Keep the locally chosen language; don't let a stale backend `lang`
        // overwrite a fresh selection when Profile loads (bug: Telugu reverted
        // to English after visiting Profile).
        lang: state.lang || user.lang,
        notif: { loan: user.notifyLoanUpdates, security: user.notifySecurityAlerts, promo: user.notifyPromoOffers },
      });
    } catch (e: any) {
      // An expired/invalid session (401) must not strand the user on an error
      // screen — the logout button lives in the profile body, which never
      // renders while `err` is set, so a stale token made "log out" unreachable.
      // Treat it as a logout: clear the dead session and return to the start.
      if (e instanceof ApiError && e.status === 401) {
        await api.logout().catch(() => {});
        reset();
        return;
      }
      setErr(e?.message || t.couldNotLoadProfile);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveProfile = async () => {
    if (!isAuthed()) { set({ pdEdit: false }); return; }
    try {
      // Keep firstName/lastName in step with the edited full name. The backend
      // only updates the fields we send, and the dashboard + voice agent read
      // authUser.firstName FIRST — so sending fullName alone left a stale
      // firstName and the new name never showed up anywhere but this screen.
      const full = cleanName(state.pdName);
      const nameParts = full.split(/\s+/).filter(Boolean);
      const { user }: any = await api.updateProfile({
        fullName: full,
        firstName: nameParts[0] || full,
        ...(nameParts.length > 1 ? { lastName: nameParts.slice(1).join(' ') } : {}),
        email: state.pdEmail,
        ...(dob ? { dob: new Date(Date.UTC(dob.y, dob.m, dob.d)).toISOString() } : {}),
      });
      set({
        pdEdit: false,
        pdDob: user.dob ? new Date(user.dob).toISOString().slice(0, 10) : state.pdDob,
        // Merge the just-saved name over the backend echo so the dashboard, voice
        // agent and every other authUser reader update immediately, regardless of
        // which name fields the server returns.
        authUser: { ...user, fullName: full, firstName: nameParts[0] || full },
      });
      showToast(t.tSaved, { kind: 'success' });
      // Tapping "Save Changes" (voice or touch) only confirms the tap itself —
      // the actual outcome is this async call, which the voice agent has no
      // other way to see (a toast is UI-only). Surfaced via apiContext, same
      // as offerApplyResult/prequalifyResult elsewhere, so the agent can speak
      // it — confirm success, or explain a real error, instead of silently
      // not knowing whether the save the user asked for actually went through.
      // Marked urgent for the same reason as those: Ruby may still be
      // mid-sentence when this lands, and a real save result (success or
      // failure) needs to reach her the instant it's known, not queue behind
      // whatever she's already saying.
      mergeApiContext({ profileSaveResult: { ok: true } });
      markUrgentContext();
    } catch (e) {
      // The toast is for the user (app language); the agent gets the server's real reason.
      const message = serverErrorReason(e, t.couldNotSaveRetry);
      showToast(serverErrorText(e, t.couldNotSaveRetry, t, state.lang ?? 'en'), { kind: 'error' });
      mergeApiContext({ profileSaveResult: { ok: false, error: message } });
      markUrgentContext();
    }
  };
  // ── Optional "verify my email" ── never blocks saving or anything else on this screen.
  const [ev, setEv] = useState<{ open: boolean; email: string; code: string; sentAt: number | null; busy: boolean; error: string | null }>(
    { open: false, email: '', code: '', sentAt: null, busy: false, error: null },
  );
  const emailShown = (state.pdEmail || '').trim();
  const emailVerified = isVerifiedEmail(emailShown, state.authUser?.email, state.authUser?.emailVerified);
  const canVerifyEmail = isAuthed() && !emailVerified && looksLikeEmail(emailShown);
  // The app language for a refusal we recognise; the server's own sentence in English.
  const emailErrText = (e: unknown, codeStep: boolean) =>
    codeStep && (state.lang ?? 'en') !== 'en' && e instanceof ApiError && e.status === 400
      ? t.emailCodeWrong
      : serverErrorText(e, t.emailVerifyFailed, t, state.lang ?? 'en');
  const markEmailVerified = (email: string) => {
    set({ authUser: { ...(state.authUser || {}), email, emailVerified: true }, pdEmail: email });
    setEv(s => ({ ...s, open: false, code: '', busy: false, error: null }));
    showToast(t.emailVerifiedToast, { kind: 'success' });
  };
  // Sends the code to the address on screen (the server saves it on the account first, unverified).
  const sendEmailCode = async () => {
    if (ev.busy || !looksLikeEmail(emailShown)) return;
    setEv(s => ({ ...s, busy: true, error: null }));
    try {
      const res = await api.requestEmailVerification(emailShown);
      const email = (res?.email || emailShown).trim();
      if (res?.alreadyVerified) { markEmailVerified(email); return; }
      set({ authUser: { ...(state.authUser || {}), email, emailVerified: false } });
      setEv({ open: true, email, code: '', sentAt: Date.now(), busy: false, error: null });
    } catch (e) {
      const msg = emailErrText(e, false);
      // A toast is hidden behind the open pop-up, so there the error goes inside it.
      if (ev.open) setEv(s => ({ ...s, busy: false, error: msg }));
      else { setEv(s => ({ ...s, busy: false })); showToast(msg, { kind: 'error' }); }
    }
  };
  const confirmEmailCode = async () => {
    if (ev.busy) return;
    if (!isEmailCode(ev.code)) { setEv(s => ({ ...s, error: t.emailCodeBad })); return; }
    setEv(s => ({ ...s, busy: true, error: null }));
    try {
      const res = await api.confirmEmailVerification(ev.code);
      markEmailVerified((res?.email || ev.email).trim());
    } catch (e) {
      setEv(s => ({ ...s, busy: false, error: emailErrText(e, true) }));
    }
  };
  const emailMark = emailVerified ? (
    <View style={styles.emailMark} accessibilityLabel={`${t.email}: ${t.emailVerified}`}>
      <Icon name="verified" size={14} color={colors.mint} />
      <Text style={[font(600), { fontSize: 12, color: colors.greenDeep }]}>{t.emailVerified}</Text>
    </View>
  ) : canVerifyEmail ? (
    <Pressable onPress={sendEmailCode} disabled={ev.busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.emailVerifyTitle}>
      <Text style={[font(700), { fontSize: 12.5, color: colors.primary, opacity: ev.busy ? 0.5 : 1 }]}>{t.emailVerify}</Text>
    </Pressable>
  ) : null;

  // Enter edit mode, seeding the local DOB picker from whatever's already on
  // file (pdDob is a plain ISO string; the picker/voice-target need {y,m,d}).
  const startEditingProfile = () => {
    if (state.pdDob) {
      const d = new Date(state.pdDob);
      if (!Number.isNaN(d.getTime())) setDob({ y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() });
    }
    set({ pdEdit: true });
  };

  // The Save/Edit toggle is passed to SectionHead via its `right` prop, not as
  // a direct child — screenGraph.ts's auto-discovery only walks `children`, so
  // this button was entirely invisible to the voice agent. Confirmed live on
  // device: "Save changes" never once appeared in the agent's available
  // actions, in or out of edit mode, so it told the user their edits
  // auto-save (they don't) rather than admit it couldn't find a save control.
  // Explicit registration closes the gap, the same way useDobVoiceTarget does
  // for the date picker below. Deps mirror exactly what saveProfile reads, so
  // a voice "save" always commits what was just typed, not a stale snapshot
  // from whenever edit mode started.
  useVoiceTarget(
    state.pdEdit ? t.saveChanges : t.edit,
    { kind: 'button', onTap: () => { if (state.pdEdit) saveProfile(); else startEditingProfile(); } },
    [state.pdEdit, state.pdName, state.pdEmail, dob],
  );

  const changeLang = async (code: string) => {
    const prevLang = state.lang;
    set({ lang: code });
    if (!isAuthed()) return;
    try {
      await api.setLanguage(code);
    } catch {
      set({ lang: prevLang });
      showToast(t.couldNotSaveLanguage, { kind: 'error' });
    }
  };
  const changeNotif = async (patch: Partial<{ loan: boolean; security: boolean; promo: boolean }>, on: boolean) => {
    const prevNotif = state.notif;
    set({ notif: { ...state.notif, ...patch } });
    // Name the setting that changed, not a generic "Notifications on/off".
    const msg = 'loan' in patch ? (on ? t.tLoanOn : t.tLoanOff)
      : 'security' in patch ? (on ? t.tSecurityOn : t.tSecurityOff)
      : 'promo' in patch ? (on ? t.tPromoOn : t.tPromoOff)
      : (on ? t.tOn : t.tOff);
    if (!isAuthed()) { showToast(msg, { kind: 'success' }); return; }
    const map: any = {};
    if ('loan' in patch) map.loanUpdates = patch.loan;
    if ('security' in patch) map.securityAlerts = patch.security;
    if ('promo' in patch) map.promoOffers = patch.promo;
    try {
      await api.setNotifications(map);
      showToast(msg, { kind: 'success' });
    } catch {
      set({ notif: prevNotif });
      showToast('Could not save. Please try again.', { kind: 'error' });
    }
  };
  // Manual tap must ask before acting — the voice agent's `logout` tool
  // already gates on the same on-screen confirmation (see the prompt's
  // "sensitive actions" rule); the manual buttons here had no equivalent, so
  // a stray tap signed people out immediately with no way to back out. Uses
  // our own branded ConfirmationSheet (via requestConfirmation), not the
  // native OS Alert, so this reads identically whether the agent or the
  // user's own tap triggered it.
  const logout = async () => {
    const allowed = await requestConfirmation(
      t.logoutConfirmMsg,
      { confirmLabel: t.logout, cancelLabel: t.cancel, art: 'logout' },
    );
    if (!allowed) return;
    await api.logout().catch(() => {});
    reset();
  };

  const deleteAccount = async () => {
    if (!isAuthed()) { showToast(t.pleaseVerifyMobile, { kind: 'warning' }); return; }
    const allowed = await requestConfirmation(
      t.deleteConfirmMsg,
      { confirmLabel: t.deleteLabel, cancelLabel: t.cancel, art: 'delete' },
    );
    if (!allowed) return;
    try {
      await api.deleteAccount();
      reset();
    } catch (e) {
      showToast(serverErrorText(e, t.couldNotDeleteAccount, t, state.lang ?? 'en'), { kind: 'error' });
    }
  };

  const uploadPickedAsset = async (asset: Asset) => {
    if (!asset.uri) return;
    const ext = (asset.fileName?.split('.').pop() || asset.type?.split('/').pop() || 'jpg').toLowerCase();
    const mime = AVATAR_MIME[ext] || 'image/jpeg';
    setAvatarBusy(true);
    try {
      const user = await uploadAvatar(asset.uri, mime);
      set({ authUser: user });
    } catch (e) {
      showToast(serverErrorText(e, t.couldNotUploadPhoto, t, state.lang ?? 'en'), { kind: 'error' });
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    try {
      const { user }: any = await api.deleteAvatar();
      set({ authUser: user });
      showToast(t.photoRemoved, { kind: 'success' });
    } catch (e) {
      showToast(serverErrorText(e, t.couldNotRemovePhoto, t, state.lang ?? 'en'), { kind: 'error' });
    } finally {
      setAvatarBusy(false);
    }
  };

  const pickAvatar = () => {
    if (!isAuthed()) { showToast(t.pleaseVerifyMobile, { kind: 'warning' }); return; }
    const hasPhoto = !!state.authUser?.avatarUrl;
    Alert.alert(t.profilePhotoTitle, undefined, [
      {
        text: hasPhoto ? t.takeNewPhoto : t.takePhoto,
        // Ask for the camera first: on Android the picker opens nothing without the runtime permission.
        onPress: async () => {
          const perm = await ensureCameraPermission();
          if (perm === 'blocked') {
            Alert.alert(t.cameraPermTitle, t.cameraPermBlocked, [
              { text: t.panCancel, style: 'cancel' },
              { text: t.cameraPermOpenSettings, onPress: () => { Linking.openSettings().catch(() => {}); } },
            ]);
            return;
          }
          if (perm !== 'granted') { showToast(t.cameraPermNeeded, { kind: 'warning' }); return; }
          launchCamera({ mediaType: 'photo', quality: 0.8 }, res => {
            if (res.errorCode === 'camera_unavailable') { showToast(t.cameraUnavailable, { kind: 'error' }); return; }
            if (res.assets?.[0]) uploadPickedAsset(res.assets[0]);
          });
        },
      },
      {
        text: t.chooseFromLibrary,
        onPress: () => launchImageLibrary({ mediaType: 'photo', quality: 0.8 }, res => {
          if (res.assets?.[0]) uploadPickedAsset(res.assets[0]);
        }),
      },
      // Delete option — only when a photo is actually set.
      ...(hasPhoto ? [{ text: t.removePhoto, style: 'destructive' as const, onPress: removeAvatar }] : []),
      { text: t.cancel, style: 'cancel' as const },
    ]);
  };

  if (loading) {
    return (
      <Screen scroll={false} bottomNav padded>
        <Loading label={t.loadingAccount} />
      </Screen>
    );
  }
  if (err) {
    return (
      <Screen scroll={false} bottomNav padded>
        <ErrorState message={err} onRetry={load} />
      </Screen>
    );
  }

  return (
    <Screen scroll bottomNav padded>
      <View style={{ marginTop: 8 }}>
        <Text style={[font(800), { fontSize: 25, letterSpacing: -0.5, color: colors.text }]}>{t.pageTitle}</Text>
        <Text style={[font(400), { fontSize: 13.5, lineHeight: 20, color: colors.textSoft, marginTop: 4 }]}>{t.pageSub}</Text>
      </View>

      {/* Member card */}
      <View style={styles.card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Pressable style={styles.avatar} onPress={pickAvatar} accessibilityLabel="Change profile photo">
            {avatarBusy ? (
              <ActivityIndicator color="#fff" />
            ) : state.authUser?.avatarUrl ? (
              <Image source={{ uri: state.authUser.avatarUrl }} style={styles.avatarImg} />
            ) : (
              <Text style={[font(700), { color: '#fff', fontSize: 18 }]}>{initials(state.pdName)}</Text>
            )}
            <View style={styles.avatarBadge}><Icon name="photo_camera" size={11} color="#fff" /></View>
          </Pressable>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[font(800), { fontSize: 17, color: colors.text }]}>{state.pdName}</Text>
              <Icon name="verified" size={16} color={colors.mint} />
            </View>
            <Text style={[font(500), { fontSize: 12, color: colors.textSoft }]}>{t.memberBadge}</Text>
          </View>
          {/* Same action as the Personal Details "Edit"/"Save Changes" toggle
              below — this is just a second, header-level entry point into the
              same edit mode. Its label used to be "Edit profile", one word
              away from that toggle's "Edit" and confusingly close to the
              *different* "Edit profile" wording a person might use to mean
              "let me change my details" in general — the voice agent picked
              this button as the target for filling in an email address (it's
              a button, not a field) and failed. A distinct label removes the
              ambiguity without changing what either button does. */}
          <Pressable onPress={startEditingProfile} style={styles.editIcon} accessibilityLabel="Edit personal details"><Icon name="edit" size={18} color={colors.textSoft} /></Pressable>
        </View>
        <View style={styles.statsRow}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="event_available" size={18} color={colors.mint} />
            <Text style={[font(600), { fontSize: 12, color: colors.textMid }]}>
              {state.authUser?.createdAt ? t.memberSinceTemplate.replace('{n}', String(new Date(state.authUser.createdAt).getFullYear())) : ''}
            </Text>
          </View>
        </View>
      </View>

      {/* Personal details */}
      <SectionCard>
        <SectionHead icon="person" title={t.personalDetails} onTitlePress={onSecretTap}
          right={
            <Pressable onPress={() => { if (state.pdEdit) saveProfile(); else startEditingProfile(); }} style={styles.editBtn}>
              <Icon name={state.pdEdit ? 'check' : 'edit'} size={15} color={colors.primary} />
              <Text style={[font(600), { fontSize: 12.5, color: colors.primary }]}>{state.pdEdit ? t.saveChanges : t.edit}</Text>
            </Pressable>
          }
        />
        {!state.pdEdit ? (
          <View style={{ marginTop: 12 }}>
            <DetailRow label={t.fullName} value={state.pdName} accessibilityLabel={`${t.fullName}: ${state.pdName}`} />
            <DetailRow label={t.email} value={state.pdEmail} accessibilityLabel={`${t.email}: ${state.pdEmail}`} extra={emailMark} />
            <DetailRow label={t.phone} value={state.pdPhone} accessibilityLabel={`${t.phone}: ${state.pdPhone}`} />
            <DetailRow label={t.dob} value={formatDob(state.pdDob, t.notSet)} accessibilityLabel={`${t.dob}: ${formatDob(state.pdDob, t.notSet)}`} last />
          </View>
        ) : (
          <View style={{ gap: 14, marginTop: 12 }}>
            <Field label={t.fullName} maxLength={NAME_MAX * 2} value={state.pdName} onChangeText={v => set({ pdName: sanitizeNameInput(v) })} onBlur={() => set({ pdName: cleanName(state.pdName) })} />
            <Field label={t.email} maxLength={EMAIL_MAX} value={state.pdEmail} onChangeText={v => set({ pdEmail: v })} autoCapitalize="none" />
            {emailMark ? (
              <View style={styles.emailVerifyRow}>
                {emailVerified ? <View /> : <Text style={[font(400), { flex: 1, fontSize: 11.5, color: colors.textSoft }]}>{t.emailVerifyHint}</Text>}
                {emailMark}
              </View>
            ) : null}
            {/* Phone is the account's login identity (OTP sign-in) — shown but not
                editable here; changing it belongs in a dedicated, OTP-verified flow. */}
            <Field label={t.phone} value={state.pdPhone} editable={false} hint={t.phoneLockedHint} />
            <View style={{ gap: 6 }}>
              <Text style={[font(600), { color: colors.textMid, fontSize: 13 }]}>{t.dobLabel}</Text>
              <Pressable style={styles.dobBtn} onPress={() => set({ dobOpen: !state.dobOpen })}>
                <Text style={[font(500), { fontSize: 15, color: dob ? colors.text : colors.muted }]}>
                  {dob ? formatDobParts(dob.y, dob.m, dob.d) : t.selectDate}
                </Text>
                <Icon name="calendar_month" size={20} color={colors.textSoft} />
              </Pressable>
              {state.dobOpen ? (
                <Calendar
                  year={dob?.y ?? state.calY}
                  month={dob?.m ?? state.calM}
                  selectedDay={dob?.d}
                  onSelect={(y, m, d) => {
                    setDob({ y, m, d });
                    set({ dobOpen: false });
                  }}
                />
              ) : null}
            </View>
          </View>
        )}
      </SectionCard>

      {/* Display language */}
      <SectionCard>
        <SectionHead icon="language" title={t.displayLanguage} />
        <View style={{ marginTop: 10, gap: 8 }}>
          {[{ label: 'English', code: 'en' }, { label: 'हिन्दी (Hindi)', code: 'hi' }, { label: 'తెలుగు (Telugu)', code: 'te' }].map(l => {
            const on = (state.lang ?? 'en') === l.code;
            return (
              <Pressable key={l.code} onPress={() => changeLang(l.code)} style={[styles.langRow, on && { borderColor: colors.primary, backgroundColor: 'rgba(7,159,160,0.07)' }]}>
                <Text style={[font(600), { fontSize: 14.5, color: colors.text }]}>{l.label}</Text>
                {on ? <Icon name="check_circle" size={20} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
      </SectionCard>

      {/* Notifications */}
      <SectionCard>
        <SectionHead icon="notifications_active" title={t.notifications} />
        <View style={{ marginTop: 8 }}>
          <ToggleRow title={t.loanUpdates} sub={t.loanUpdatesSub} value={state.notif.loan} onChange={v => changeNotif({ loan: v }, v)} />
          <ToggleRow title={t.securityAlerts} sub={t.securityAlertsSub} value={state.notif.security} onChange={v => changeNotif({ security: v }, v)} />
          <ToggleRow title={t.promoOffers} sub={t.promoOffersSub} value={state.notif.promo} onChange={v => changeNotif({ promo: v }, v)} last />
        </View>
      </SectionCard>

      {/* Help & Support: raise a ticket to our team and follow the replies (the 'tickets' screen).
          Replaced the Consent & Privacy card (owner, 2026-12-22); privacy questions are a ticket topic now,
          and the Privacy Policy is still in the links below. */}
      <SectionCard>
        <SectionHead icon="support_agent" title={t.supportTitle} />
        <VoiceHidden>
          <Text style={[font(400), { fontSize: 12.5, lineHeight: 18, color: colors.textSoft, marginTop: 10 }]}>{t.supportCardBody}</Text>
        </VoiceHidden>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
          <Pressable style={[styles.partnerBtn, styles.supportPrimary]} onPress={() => { set({ ticketsStart: 'new' }); go('tickets'); }}>
            <Icon name="add" size={18} color="#fff" />
            <Text style={[font(700), { fontSize: 12.5, color: '#fff' }]}>{t.raiseTicket}</Text>
          </Pressable>
          <Pressable style={styles.partnerBtn} onPress={() => { set({ ticketsStart: 'list' }); go('tickets'); }}>
            <Text style={[font(600), { fontSize: 12.5, color: colors.text }]}>{t.myTickets}</Text>
          </Pressable>
        </View>
      </SectionCard>

      {/* Partner credit card offer and card referrals: shown only while the server's switches are on.
          With referrals switched off, a person who already has friends or rewards can still open them. */}
      {state.cardFlags.cardOffer ? (
        <View style={[styles.card, { padding: 6, marginTop: 16 }]}>
          {([
            { key: 'card', icon: 'credit_card', title: t.cdProfileRow, sub: t.cdProfileRowSub, to: 'cardoffer' as const },
            state.cardFlags.cardReferral
              ? { key: 'refer', icon: 'group_add', title: t.rfTitle, sub: t.rfProfileRowSub, to: 'refer' as const }
              : { key: 'rewards', icon: 'redeem', title: t.rfRewardsTitle, sub: t.rfProfileRewardsSub, to: 'rewards' as const },
          ]).map((row, i) => (
            <Pressable
              key={row.key}
              onPress={() => go(row.to)}
              accessibilityRole="button"
              accessibilityLabel={row.title}
              style={[styles.cardRow, i > 0 && { borderTopWidth: 1, borderTopColor: colors.lineSoft }]}
            >
              <View style={styles.cardRowIcon}><Icon name={row.icon} size={20} color={colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[font(700), { fontSize: 14, color: colors.text }]}>{row.title}</Text>
                <Text style={[font(400), { fontSize: 12, lineHeight: 17, color: colors.textSoft, marginTop: 1 }]}>{row.sub}</Text>
              </View>
              <Icon name="chevron_right" size={20} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Links */}
      <View style={[styles.card, { padding: 6, marginTop: 16 }]}>
        {LINKS.map((l, i) => (
          <Pressable
            key={l.key}
            onPress={() => {
              if (l.help) return go('help');
              if (l.key === 'linkDelete') return deleteAccount();
              const doc =
                l.key === 'linkPrivacy' ? 'privacy'
                : l.key === 'linkTerms' ? 'terms'
                : l.key === 'linkLending' ? 'lending'
                : l.key === 'linkGrievance' ? 'grievance'
                : null;
              if (doc) { set({ legalDoc: doc }); return go('legal'); }
              return showToast(t.tSoon);
            }}
            style={[styles.linkRow, i < LINKS.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.lineSoft }]}
          >
            <Icon name={l.icon} size={20} color={colors.textMid} />
            <Text style={[font(600), { flex: 1, fontSize: 14, color: colors.text }]}>{(t as any)[l.key]}</Text>
            <Icon name="chevron_right" size={18} color={colors.muted} />
          </Pressable>
        ))}
      </View>

      {/* About */}
      <VoiceHidden>
        <View style={{ marginTop: 20 }}>
          <Text style={[font(700), { fontSize: 13, color: colors.textMid }]}>{t.aboutTitle}</Text>
          <Text style={[font(400), { fontSize: 12, lineHeight: 18, color: colors.textSoft, marginTop: 4 }]}>{t.aboutBody}</Text>
          <Text style={[font(400), { fontSize: 11.5, lineHeight: 16, color: colors.muted, marginTop: 8 }]}>{t.aboutGrievance}</Text>
        </View>
      </VoiceHidden>

      <Pressable style={styles.logoutBtn} onPress={logout}>
        <Text style={[font(700), { fontSize: 15, color: colors.redDeep }]}>{t.logout}</Text>
      </Pressable>
      <Pressable style={{ paddingVertical: 12, alignItems: 'center' }} onPress={logout}>
        <Text style={[font(500), { fontSize: 13, color: colors.muted }]}>{t.startFresh}</Text>
      </Pressable>
      <VoiceHidden>
        <Text style={[font(400), { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 4 }]}>v0.1.0</Text>
      </VoiceHidden>
      <EmailVerifyModal
        visible={ev.open}
        email={ev.email}
        code={ev.code}
        onChangeCode={code => setEv(x => ({ ...x, code, error: null }))}
        sentAt={ev.sentAt}
        busy={ev.busy}
        error={ev.error}
        t={t}
        onConfirm={confirmEmailCode}
        onResend={sendEmailCode}
        onCancel={() => setEv(x => ({ ...x, open: false, code: '', error: null }))}
      />
    </Screen>
  );
}

function SectionCard({ children }: { children: React.ReactNode }) {
  return <View style={[styles.card, { marginTop: 16 }]}>{children}</View>;
}
function SectionHead({ icon, title, right, onTitlePress }: { icon: string; title: string; right?: React.ReactNode; onTitlePress?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Pressable onPress={onTitlePress} disabled={!onTitlePress} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={icon} size={20} color={colors.primary} />
        <Text style={[font(800), { fontSize: 15.5, color: colors.text }]}>{title}</Text>
      </Pressable>
      {right}
    </View>
  );
}
// `accessibilityLabel` is declared here (unused internally — the View below
// already computes its own from `label`/`value`) purely so callers can pass
// one on the `<DetailRow .../>` element itself. The voice screen-scraper
// (src/voice/screenGraph.ts:collectText) walks the *unrendered* element tree
// via props.children — it never actually executes DetailRow, so it can only
// see props declared at the call site, not anything this component renders
// internally. Without a prop set there, DetailRow's content (name/email/DOB
// on the profile screen) was invisible to screen_overview.
// `extra` sits under the value on the right (the email's "Verified" mark / "Verify" button).
function DetailRow({ label, value, last, extra }: { label: string; value: string; last?: boolean; accessibilityLabel?: string; extra?: React.ReactNode }) {
  return (
    <View
      accessibilityLabel={extra ? undefined : `${label}: ${value}`}
      style={[styles.detailRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.lineSoft }]}
    >
      <Text style={[font(500), { fontSize: 12.5, color: colors.textSoft }]}>{label}</Text>
      {extra ? (
        <View style={{ flexShrink: 1, alignItems: 'flex-end', gap: 4 }}>
          <Text style={[font(600), { fontSize: 13.5, color: colors.text }]}>{value}</Text>
          {extra}
        </View>
      ) : (
        <Text style={[font(600), { fontSize: 13.5, color: colors.text }]}>{value}</Text>
      )}
    </View>
  );
}
function ToggleRow({ title, sub, value, onChange, last }: { title: string; sub: string; value: boolean; onChange: (v: boolean) => void; last?: boolean }) {
  return (
    <View style={[styles.toggleRow, !last && { borderBottomWidth: 1, borderBottomColor: colors.lineSoft }]}>
      <View style={{ flex: 1 }}>
        <Text style={[font(600), { fontSize: 14, color: colors.text }]}>{title}</Text>
        <Text style={[font(400), { fontSize: 11.5, color: colors.textSoft }]}>{sub}</Text>
      </View>
      <Toggle value={value} onChange={onChange} label={title} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: 'rgba(255,255,255,0.7)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)', borderRadius: 20, padding: 16, marginTop: 20 },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: 54, height: 54, borderRadius: 27 },
  avatarBadge: {
    position: 'absolute', right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10,
    backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff',
  },
  editIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surfaceSoft, alignItems: 'center', justifyContent: 'center' },
  statsRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.lineSoft },
  statDiv: { width: 1, height: 32, backgroundColor: colors.lineSoft, marginHorizontal: 12 },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(7,159,160,0.1)', borderRadius: 9999, paddingHorizontal: 12, paddingVertical: 6 },
  dobBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1.5, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  emailMark: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  emailVerifyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: -6 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 },
  langRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1.5, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13, backgroundColor: '#fff' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: 10 },
  cardRowIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' },
  partnerBtn: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  supportPrimary: { flexDirection: 'row', gap: 6, backgroundColor: colors.primary, borderColor: colors.primary },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12, paddingVertical: 15 },
  logoutBtn: { height: 52, borderRadius: 14, borderWidth: 1.5, borderColor: 'rgba(214,76,63,0.3)', alignItems: 'center', justifyContent: 'center', marginTop: 24, backgroundColor: 'rgba(239,106,94,0.06)' },
});
