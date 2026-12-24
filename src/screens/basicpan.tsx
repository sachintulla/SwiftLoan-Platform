import React from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, Animated, ActivityIndicator, Alert, Modal, Linking } from 'react-native';
import { Screen, AppHeader } from '../components/Frame';
import Icon from '../components/Icon';
import { ConsentRow, HeaderCta, StepBadge } from '../components/Controls';
import { StepDots } from '../components/StepDots';
import { colors, font } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { useVoiceTarget } from '../voice/useVoiceTarget';
import { api, ApiError, isAuthed } from '../api/client';
import { PanVerifyingLoader } from '../components/PanVerifyingLoader';
import { PanReplaceModal } from '../components/PanReplaceModal';
import { scanPanFromCamera, scanPanFromLibrary, panOcrAvailable, type PanScanResult } from '../utils/panOcr';
import { isMaskedPan } from '../utils/resume';

// Real PAN structure, not just "5 letters + 4 digits + 1 letter" — that bare
// shape alone lets through obvious placeholders like "AAAAA0000A". The 4th
// character is a real holder-type code (P=Individual, C=Company, H=HUF,
// A=AOP, B=BOI, G=Government, J=Artificial Judicial Person, L=Local
// Authority, F=Firm, T=Trust) — every genuine PAN has one of these there.
const PAN_HOLDER_CODES = 'ABCFGHJLPT';
function isValidPan(v: string): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v) && PAN_HOLDER_CODES.includes(v[3]);
}

type PanAlert = { tone: 'error' | 'warning'; message: string };

export default function BasicPan() {
  const { state, set, mergeApiContext, go, showToast } = useStore();
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  // Set once the API has verified the PAN: the loader finishes its ticks,
  // then hands off to the details step.
  const [verified, setVerified] = React.useState(false);
  // Popup content comes straight from the API response — only the icon tone
  // is chosen here: red when the PAN itself failed, amber when the service
  // couldn't be reached / retry is the answer.
  const [alert, setAlert] = React.useState<PanAlert | null>(null);
  // Masked PAN already on file, shown in the "replace PAN?" confirm when the entered
  // PAN is a different one. null = confirm hidden.
  const [replaceMasked, setReplaceMasked] = React.useState<string | null>(null);
  const [scanning, setScanning] = React.useState(false);
  // Field highlight that pulses while the scanned PAN types itself in.
  const glow = React.useRef(new Animated.Value(0)).current;
  const typeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => () => { if (typeTimer.current) clearTimeout(typeTimer.current); }, []);

  // The PAN field always starts empty: SwiftLoan does not keep the PAN (the server holds it only encrypted, for the
  // lender check), so there is nothing to pre-fill.

  // Details fetched from the mobile number at login (server/src/lib/mobilePrefill.ts): when the server has them,
  // this step is skipped — the user lands on the details step with a masked PAN and the fields filled in.
  //  - Back from the details step after such a skip (the PAN in state is the MASKED one): show this step with an
  //    empty field, so a different PAN can be entered. It then goes through the normal PAN check.
  //  - A PAN already typed in this session is never replaced.
  //  - Nothing fetched / switched off / offline: this step, exactly as before.
  const panRef = React.useRef(state.panNumber);
  panRef.current = state.panNumber;
  React.useEffect(() => {
    if (isMaskedPan(state.panNumber)) {
      set({ panNumber: '', panPrefill: null });
      return;
    }
    if (state.panNumber || !isAuthed()) return;
    let alive = true;
    // Only a slow answer (the lookup started at login is still running) shows the loader; a quick "nothing" never
    // flashes it. `shown` = this effect put the loader up, so it only ever takes down its own loader, never the
    // one of a PAN check the user started meanwhile.
    let shown = false;
    const slow = setTimeout(() => { if (alive && !panRef.current) { shown = true; setBusy(true); } }, 350);
    const stop = () => { clearTimeout(slow); if (alive && shown) setBusy(false); };
    api.startWithPrefill()
      .then(r => {
        // A PAN typed (or scanned) while we were asking wins: leave the user on this step.
        if (!alive || !r.found || !r.maskedPan || panRef.current) { stop(); return; }
        clearTimeout(slow);
        set({
          panNumber: r.maskedPan,
          panPrefill: { pan: r.maskedPan, prefill: r.prefill ?? {}, aadhaarLinked: null },
          clearedForNewPan: false,
        });
        mergeApiContext({ panStepSkipped: { reason: 'details_on_file' } });
        setBusy(true);
        setVerified(true); // loader completes → go('basic')
      })
      .catch(stop);
    return () => { alive = false; clearTimeout(slow); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Type the recognized PAN in character-by-character, then pulse the field so
  // the auto-fill is visible and feels deliberate.
  const animatePanFill = (pan: string) => {
    if (typeTimer.current) clearTimeout(typeTimer.current);
    set({ panNumber: '' });
    glow.setValue(0);
    Animated.timing(glow, { toValue: 1, duration: 220, useNativeDriver: false }).start();
    let i = 0;
    const step = () => {
      i += 1;
      set({ panNumber: pan.slice(0, i) });
      if (i < pan.length) {
        typeTimer.current = setTimeout(step, 70);
      } else {
        Animated.sequence([
          Animated.timing(glow, { toValue: 1, duration: 120, useNativeDriver: false }),
          Animated.timing(glow, { toValue: 0, duration: 900, useNativeDriver: false }),
        ]).start();
      }
    };
    typeTimer.current = setTimeout(step, 120);
  };

  const handleResult = (res: PanScanResult) => {
    if (res.pan !== null) {
      animatePanFill(res.pan);
      set({ panConsent: true });
      showToast(t.panReadOk, { kind: 'success' });
    } else if (res.reason === 'cancelled' || res.reason === 'no_image') {
      // user backed out — stay silent
    } else if (res.reason === 'unavailable') {
      showToast(t.panOcrUnavailable, { kind: 'warning' });
    } else if (res.reason === 'camera_permission') {
      // Refused for good ("Don't ask again"): only the phone's Settings can turn the camera on.
      if (res.blocked) {
        Alert.alert(t.cameraPermTitle, t.cameraPermBlocked, [
          { text: t.panCancel, style: 'cancel' },
          { text: t.cameraPermOpenSettings, onPress: () => { Linking.openSettings().catch(() => {}); } },
        ]);
      } else {
        showToast(t.cameraPermNeeded, { kind: 'warning' });
      }
    } else if (res.reason === 'camera_unavailable') {
      showToast(t.cameraUnavailable, { kind: 'error' });
    } else {
      showToast(t.panReadFail, { kind: 'error' });
    }
  };

  const runScan = async (from: 'camera' | 'library') => {
    setScanning(true);
    try {
      const res = await (from === 'camera' ? scanPanFromCamera() : scanPanFromLibrary());
      handleResult(res);
    } finally {
      setScanning(false);
    }
  };

  const onUpload = () => {
    if (scanning) return;
    if (!panOcrAvailable()) {
      showToast(t.panOcrUnavailable, { kind: 'warning' });
      return;
    }
    Alert.alert(t.panPickSource, t.panPickSourceHint, [
      { text: t.panFromCamera, onPress: () => runScan('camera') },
      { text: t.panFromLibrary, onPress: () => runScan('library') },
      { text: t.panCancel, style: 'cancel' },
    ]);
  };

  const onContinue = async () => {
    const pan = state.panNumber.trim().toUpperCase();
    if (!isValidPan(pan)) {
      showToast(t.panValidate, { kind: 'warning' });
      // A toast is UI-only — same reasoning as profile.tsx's
      // profileSaveResult. Without this, a voice-driven continue just does
      // nothing with no way for the agent to know why, and it either
      // repeats the same failing tap or tells the user it worked.
      mergeApiContext({ panValidationResult: { ok: false, error: t.panValidate } });
      return;
    }
    if (!state.panConsent) {
      showToast(t.panConsentValidate, { kind: 'warning' });
      mergeApiContext({ panValidationResult: { ok: false, error: t.panConsentValidate } });
      return;
    }
    if (!isAuthed()) {
      showToast(t.basicValMobile, { kind: 'warning' });
      go('mobile');
      return;
    }
    // Pass-through for cases where PAN auto-verification can't help but must NOT
    // block the funnel (and the business): carry the entered PAN forward and send
    // the user to the details step for manual entry. We deliberately do NOT set
    // panPrefill, so that step shows the user's existing entries (from About You)
    // or empty fields, and never a false "PAN verified" card. No further Aurix
    // lookups are triggered by continuing.
    const continueManually = () => {
      set({ panNumber: pan });
      if (state.applicationId) {
        api.updateApplication(state.applicationId, { panNumber: pan }).catch(() => {});
      }
      showToast(t.panManualEntry, { kind: 'warning' });
      // Without this the agent only knows the check failed, and asked the user to retype the PAN after the app had moved on.
      mergeApiContext({ panValidationResult: { ok: false, continuing_without_it: true, note: 'The details could not be filled in automatically. The app has moved on to the details form: do not ask for the PAN again, ask the user to fill in their details.' } });
      go('basic');
    };

    // Each attempt starts clean: only a confirmed PAN replace (below) suppresses
    // the details step's identity pre-fill.
    set({ clearedForNewPan: false });
    setBusy(true);
    setVerified(false);
    let succeeded = false;
    try {
      // PAN Comprehensive (server-cached) → pre-fill for the details step.
      // The loader runs for exactly as long as this takes, then finishes its ticks.
      const result = await api.verifyPan(pan);
      mergeApiContext({ panValidationResult: { ok: result.verified, ...(result.verified ? {} : { error: result.message }) } });
      if (!result.verified) {
        // A DIFFERENT PAN is already linked to this number. Carrying the entered
        // (unverified) PAN straight through would land the user on the details
        // step pre-filled with the account's EXISTING identity — i.e. the old
        // PAN's holder. Ask whether to replace; only then clear that identity and
        // continue. If it's the same PAN on file (a flaky re-check), or no PAN is
        // on file, fall through to manual entry as before.
        if (result.panOnFile && result.samePanOnFile === false) {
          // A DIFFERENT PAN is already on file — show the animated "replace PAN?"
          // confirm (PanReplaceModal). finally{} drops the loader so the form + modal show.
          setReplaceMasked(result.maskedPanOnFile ?? '');
          return;
        }
        // The bureau returned no usable record for this PAN (e.g. "No record
        // found for the given input"). Continue to manual entry rather than block.
        continueManually();
        return;
      }
      set({ panNumber: pan, panPrefill: { pan, prefill: result.prefill ?? {}, aadhaarLinked: result.aadhaarLinked ?? null } });
      // An application already in progress (back from a later step): keep its PAN in sync.
      if (state.applicationId) {
        api.updateApplication(state.applicationId, { panNumber: pan }).catch(() => {});
      }
      succeeded = true;
      setVerified(true); // loader completes → go('basic')
    } catch (e) {
      // PAN auto-fill is a best-effort BACKGROUND lookup — the user must never see
      // an error or a blocking alert for it. Whatever went wrong (daily cap / 429,
      // a bureau or service error / 502, a bad-request / 409, a network drop or
      // timeout), silently carry the entered PAN forward and continue to manual
      // entry. The failure still reaches api_context for the voice agent, but
      // nothing is shown to the applicant.
      const message = e instanceof ApiError && e.message ? e.message : t.panVerifyFail;
      mergeApiContext({ panValidationResult: { ok: false, error: message } });
      continueManually();
      return;
    } finally {
      // On success the loader stays up until it hands off to the details step.
      if (!succeeded) setBusy(false);
    }
  };

  // Confirmed replacing the different PAN on file: clear the old PAN-derived identity
  // (the flag keeps basic.tsx from re-filling it), carry the new PAN forward, continue.
  const onReplaceConfirmed = () => {
    const pan = state.panNumber.trim().toUpperCase();
    setReplaceMasked(null);
    set({
      clearedForNewPan: true,
      basicFirst: '', basicLast: '', aboutGender: '', basicPin: '',
      optAddr1: '', optAddr2: '', optCity: '', optState: '',
      panNumber: pan,
    });
    if (state.applicationId) api.updateApplication(state.applicationId, { panNumber: pan }).catch(() => {});
    showToast(t.panManualEntry, { kind: 'warning' });
    go('basic');
  };

  // Only gates the button once a full, confidently-wrong PAN is typed — matches
  // this screen's existing convention of otherwise leaving Continue tappable
  // (empty PAN, missing consent) and explaining what's missing via toast.
  const panTyped = state.panNumber.trim().toUpperCase();
  const panInvalid = panTyped.length === 10 && !isValidPan(panTyped);

  const borderColor = glow.interpolate({ inputRange: [0, 1], outputRange: [colors.line, colors.primary] });
  const bg = glow.interpolate({ inputRange: [0, 1], outputRange: ['rgba(255,255,255,0.7)', 'rgba(7,159,160,0.10)'] });

  // While verifying, the loader replaces the form on the same screen.
  if (busy) {
    return (
      <Screen scroll padded={false}>
        <View style={{ paddingHorizontal: 20 }}>
          <AppHeader title={<View />} />
          <StepBadge step={1} of={3} label="PAN" />
          <StepDots total={3} active={1} />
          <PanVerifyingLoader done={verified} onFinished={() => { setBusy(false); setVerified(false); go('basic'); }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll padded={false}>
      <View style={{ paddingHorizontal: 20 }}>
        <AppHeader
          title={<View />}
          right={<HeaderCta label={t.panVerifyBtn} disabled={busy || panInvalid} onPress={onContinue} />}
        />
      </View>
      <View style={{ paddingHorizontal: 20 }}>
        <StepBadge step={1} of={3} label="PAN" />
        <StepDots total={3} active={1} />
        <Text style={[font(800), { fontSize: 24, letterSpacing: -0.5, color: colors.text, marginTop: 14 }]}>{t.panTitle}</Text>
        <Text style={[font(400), { fontSize: 13.5, color: colors.textSoft, marginTop: 4 }]}>
          {t.panSub}
        </Text>

        <Text style={[font(600), { color: colors.textMid, fontSize: 13, marginTop: 22, marginBottom: 8 }]}>
          {t.panCardLabel} <Text style={{ color: colors.red }}>*</Text>
        </Text>
        <Pressable style={[styles.upload, scanning && { opacity: 0.85 }]} onPress={onUpload} disabled={scanning}>
          <View style={styles.badgeIcon}>
            {scanning ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <Icon name="badge" size={22} color={colors.primary} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[font(700), { fontSize: 14.5, color: colors.text }]}>
              {scanning ? t.panScanning : t.panUploadTitle}
            </Text>
            <Text style={[font(400), { fontSize: 12, color: colors.textSoft }]}>{t.panUploadHint}</Text>
          </View>
          {!scanning && <Icon name="photo_camera" size={22} color={colors.textSoft} />}
        </Pressable>

        <View style={styles.orRow}>
          <View style={styles.orLine} />
          <Text style={[font(600), { fontSize: 10.5, letterSpacing: 0.5, color: colors.muted }]}>{t.panOrManual}</Text>
          <View style={styles.orLine} />
        </View>

        <Text style={[font(600), { color: colors.textMid, fontSize: 13, marginBottom: 8 }]}>
          {t.panNumberLabel} <Text style={{ color: colors.red }}>*</Text>
        </Text>
        <Animated.View style={[styles.panRow, { borderColor, backgroundColor: bg }]}>
          <TextInput
            style={[styles.panInput, font(700)]}
            placeholder="AAAPL1234C"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            maxLength={10}
            value={state.panNumber}
            onChangeText={v => set({ panNumber: v.toUpperCase().slice(0, 10) })}
          />
          <Icon name="edit" size={18} color={colors.muted} />
        </Animated.View>
        <Text style={[font(400), { fontSize: 11.5, color: colors.muted, marginTop: 6 }]}>{t.panHint}</Text>
        {panInvalid ? (
          <Text style={[font(500), { fontSize: 12, color: colors.red, marginTop: 4 }]}>{t.panValidate}</Text>
        ) : null}

        <View style={styles.consentBox}>
          <ConsentRow voiceId="Accept terms and consent" checked={state.panConsent} onChange={v => set({ panConsent: v })}>
            <Text style={[font(700), { color: colors.text }]}>🔒 {t.panConsentTitle}{'\n'}</Text>
            {t.panConsentBody}
          </ConsentRow>
        </View>

        <View style={{ height: 12 }} />
      </View>
      <PanAlertModal alert={alert} okLabel={t.panErrOk} onClose={() => setAlert(null)} />
      <PanReplaceModal
        visible={!!replaceMasked}
        masked={replaceMasked ?? ''}
        title={t.panReplaceTitle}
        body={t.panReplaceBody.replace('{pan}', replaceMasked ?? '')}
        replaceLabel={t.panReplaceConfirm}
        cancelLabel={t.panReplaceCancel}
        onReplace={onReplaceConfirmed}
        onCancel={() => setReplaceMasked(null)}
      />
    </Screen>
  );
}

/** The PAN error popup — the API's own message, red (PAN failed) or amber (retry). */
function PanAlertModal({ alert, okLabel, onClose }: { alert: PanAlert | null; okLabel: string; onClose: () => void }) {
  const red = alert?.tone === 'error';
  // Content inside a <Modal> is invisible to the screen walker; while the popup is up,
  // expose its OK button so the agent can see it is open and dismiss it.
  useVoiceTarget(alert ? okLabel : undefined, { kind: 'button', onTap: onClose }, [alert, onClose]);
  return (
    <Modal visible={!!alert} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <View style={styles.alertCard} accessibilityRole="alert">
          <View style={[styles.alertIc, { backgroundColor: red ? '#FDE8E8' : '#FCEFD9' }]}>
            <Icon name={red ? 'error' : 'warning'} size={28} color={red ? colors.red : '#B4740A'} />
          </View>
          <Text style={[font(600), styles.alertMsg]}>{alert?.message}</Text>
          <Pressable onPress={onClose} style={({ pressed }) => [styles.alertBtn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <Text style={[font(800), { color: '#fff', fontSize: 15 }]}>{okLabel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  upload: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1.5,
    borderColor: colors.line,
    borderStyle: 'dashed',
    borderRadius: 14,
    padding: 14,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  badgeIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#E1F3F3', alignItems: 'center', justifyContent: 'center' },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 18 },
  orLine: { flex: 1, height: 1, backgroundColor: colors.line },
  panRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  panInput: { flex: 1, fontSize: 16, letterSpacing: 2, color: colors.text, paddingVertical: 13 },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  alertCard: { width: '100%', maxWidth: 340, backgroundColor: colors.surface, borderRadius: 22, padding: 22, alignItems: 'center' },
  alertIc: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  alertMsg: { fontSize: 15, color: colors.text, textAlign: 'center', marginTop: 14, lineHeight: 21 },
  alertBtn: { marginTop: 20, alignSelf: 'stretch', height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  consentBox: {
    marginTop: 18,
    backgroundColor: 'rgba(47,177,131,0.07)',
    borderRadius: 14,
    padding: 14,
  },
});
