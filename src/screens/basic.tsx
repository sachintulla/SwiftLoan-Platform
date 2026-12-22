import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, TextInput } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { Screen } from '../components/Frame';
import Icon from '../components/Icon';
import { Field, Chips, Slider, HeaderCta, StepBadge, Select } from '../components/Controls';
import { INDIAN_STATES, INDIAN_CITIES } from '../utils/indiaLocations';
import { Calendar, formatDob, useDobVoiceTarget, isAtLeastAge } from '../components/Calendar';
import { StepDots } from '../components/StepDots';
import { colors, font, inr } from '../theme/tokens';
import { useStore, useT, type AppState as AppStateT } from '../state/store';
import { api, isAuthed, trackEvent } from '../api/client';
import { serverErrorText } from '../utils/serverErrors';
import { isMaskedPan } from '../utils/resume';
import { setScreenHint, requestContextRefresh } from '../voice/actionRegistry';
import { missingBasicRequired, companyNeeded } from '../utils/basicRequired';
import { revealTarget, emitFx } from '../feedback/agentFx';
import { useAgentFx, AgentRing } from '../feedback/useAgentFx';
import {
  NAME_MAX, MID_MAX, ADDR_MAX, EMAIL_MAX, MONEY_DIGITS, MONTHLY_INCOME_MIN,
  PINCODE_RE, sanitizeNameInput, cleanName, LOAN_AMOUNT_MIN, LOAN_AMOUNT_MAX, clampLoanAmount,
  LOAN_AMOUNT_STEP, LOAN_AMOUNT_QUICK_PICKS, parseAmountInput, sliderAmountChoice, type LoanAmountSource,
} from '../utils/inputLimits';
import { isAgentActive } from '../feedback/sounds';

const RES_TYPES = ['Own', 'Rented', 'Family', 'Company'];
const RES_TYPE_SLUG: Record<string, string> = { Own: 'own', Rented: 'rented', Family: 'family', Company: 'company' };

const EMPS = ['Salaried', 'Self-employed', 'Business owner', 'Gig worker', 'Student', 'Retired', 'Other'];
const EMP_SLUG: Record<string, string> = {
  Salaried: 'salaried',
  'Self-employed': 'self_employed',
  'Business owner': 'business_owner',
  'Gig worker': 'gig_worker',
  Student: 'student',
  Retired: 'retired',
  Other: 'other',
};

export default function Basic() {
  const { state, set, mergeApiContext, go, showToast } = useStore();
  const t = useT();
  const [dob, setDob] = useState<{ y: number; m: number; d: number } | null>(null);
  useDobVoiceTarget(dob, setDob);
  const [busy, setBusy] = useState(false);
  // Avoids re-querying the same pincode on every re-render/keystroke elsewhere
  // on the screen, and avoids racing an in-flight lookup with a newer one if
  // the user keeps editing.
  const lastLookedUpPinRef = useRef<string | null>(null);
  // Set once a lookup actually finds the pincode, so onContinue can cross-check
  // whatever the user typed/edited into city/state against real postal data —
  // never set on a network failure, so a flaky connection can't block Continue.
  const pinLookupRef = useRef<{ city: string; state: string } | null>(null);
  // Shown under the pincode field: a same-digit/leading-zero format problem
  // (checked locally, no network) or "not found" (a real lookup that came
  // back with no match) — a network hiccup shows nothing, same as before.
  const [pinError, setPinError] = useState<string | null>(null);

  // Validate + auto-fill city/state from the pincode once it's a complete
  // 6-digit code, via India Post's public Pincode API (free, no key). A
  // network hiccup must never block typing; an actually-invalid code does.
  useEffect(() => {
    const pin = state.basicPin;
    if (pin.length !== 6 || pin === lastLookedUpPinRef.current) return;
    lastLookedUpPinRef.current = pin;
    pinLookupRef.current = null;
    if (!PINCODE_RE.test(pin)) { setPinError(t.basicValPin); return; }
    setPinError(null);
    let cancelled = false;
    (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: controller.signal });
        clearTimeout(timer);
        const json = await res.json();
        const po = json?.[0]?.PostOffice?.[0];
        if (cancelled) return;
        if (!po) { setPinError(t.pinNotFound); return; }
        if (po.District) set({ optCity: po.District });
        if (po.State) set({ optState: po.State });
        pinLookupRef.current = { city: po.District ?? '', state: po.State ?? '' };
      } catch {
        // Silently ignore — city/state stay editable by hand, and onContinue
        // has nothing to cross-check against since pinLookupRef stays null.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.basicPin]);
  // Snapshot of what the server already held when this screen loaded (from
  // save_applicant_context during the warm-up conversation, or an earlier
  // profile edit) — onContinue diffs against this so it only PATCHes fields
  // that actually changed on screen, instead of re-sending everything every
  // time, which was a pure duplicate write of data already saved seconds
  // earlier by the voice agent.
  const initialUserRef = useRef<any>(null);

  // Auto-fill from whatever's already saved server-side.
  useEffect(() => {
    if (!isAuthed()) { applyPan(); return; }
    api.me().then((r: any) => {
      const user = r.user;
      if (!user) return;
      initialUserRef.current = user;
      // When the user has just chosen to replace the PAN on file with a different
      // one, do NOT pre-fill PAN-derived identity (name/DOB/gender/address) from the
      // old account — the new PAN belongs to someone else, so showing their data
      // would be wrong. Non-identity fields (email, income, employment, etc.) still
      // pre-fill as usual.
      const allowIdentityPrefill = !state.clearedForNewPan;
      // Name: prefer explicit first/last, but fall back to splitting the fullName
      // saved by the "Tell us about yourself" screen, so the user never re-types it.
      const nameParts = (user.fullName || '').trim().split(/\s+/).filter(Boolean);
      if (allowIdentityPrefill && !state.basicFirst) {
        if (user.firstName) set({ basicFirst: user.firstName });
        else if (nameParts.length) set({ basicFirst: nameParts[0] });
      }
      if (allowIdentityPrefill && !state.basicLast) {
        if (user.lastName) set({ basicLast: user.lastName });
        else if (nameParts.length > 1) set({ basicLast: nameParts.slice(1).join(' ') });
      }
      if (!state.basicEmail && user.email) set({ basicEmail: user.email });
      if (allowIdentityPrefill && !state.basicPin && user.pincode) set({ basicPin: user.pincode });
      if (allowIdentityPrefill && !state.aboutGender && user.gender) set({ aboutGender: user.gender });
      if (!state.basicIncome && user.monthlyIncome) set({ basicIncome: String(user.monthlyIncome) });
      if (!state.basicCompany && user.company) set({ basicCompany: user.company });
      // The amount starts at 0 (not chosen). A returning applicant's own saved
      // choice (draftLoanAmount) fills it back in; otherwise they must pick one.
      if (!state.appAmount && user.draftLoanAmount) set({ appAmount: clampLoanAmount(user.draftLoanAmount) });
      // Returning-user prefill for the Aurix-required fields so they don't
      // re-enter what they already gave us last time.
      if (!state.basicQualification && user.qualification) set({ basicQualification: user.qualification });
      if (!state.basicLoanPurpose && user.loanPurpose) set({ basicLoanPurpose: user.loanPurpose });
      if (!state.optSalaryMode && user.salaryMode) set({ optSalaryMode: user.salaryMode });
      if (allowIdentityPrefill && !state.optAddr1 && user.addressLine1) set({ optAddr1: user.addressLine1 });
      if (allowIdentityPrefill && !state.optCity && user.city) set({ optCity: user.city });
      if (allowIdentityPrefill && !state.optState && user.state) set({ optState: user.state });
      if (!state.basicRes && user.residenceType) {
        const label = RES_TYPES.find(r => RES_TYPE_SLUG[r] === user.residenceType);
        if (label) set({ basicRes: label });
      }
      if (!state.basicEmp && user.employment) {
        const label = EMPS.find(e => EMP_SLUG[e] === user.employment);
        if (label) set({ basicEmp: label });
      }
      if (allowIdentityPrefill && !state.optAddr2 && user.addressLine2) set({ optAddr2: user.addressLine2 });
      if (allowIdentityPrefill && !dob && user.dob) {
        const d = new Date(user.dob);
        setDob({ y: d.getFullYear(), m: d.getMonth(), d: d.getDate() });
      }
    }).catch(() => {}).finally(applyPan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Then the PAN Comprehensive details from Step 1 go on top: they're the
  // verified identity, so name/DOB/gender/address from the PAN win over older
  // profile values. Only fields the PAN actually returned are touched, and
  // only once per verification — coming back to this step keeps any edits.
  const [fromPan, setFromPan] = useState(!!state.panPrefill?.applied);
  // How the amount was chosen, reported once the application is saved (typed / quick pick / slider / agent / prefilled).
  const amountSource = useRef<LoanAmountSource>('prefilled');
  const chooseAmount = (amount: number, source: LoanAmountSource) => {
    amountSource.current = source;
    set({ appAmount: amount });
  };
  const [amountFocused, setAmountFocused] = useState(false);
  const amountOutOfRange = state.appAmount > 0 && (state.appAmount < LOAN_AMOUNT_MIN || state.appAmount > LOAN_AMOUNT_MAX);

  function applyPan() {
    const hand = state.panPrefill;
    if (!hand || hand.applied) return;
    const p = hand.prefill;
    const patch: Record<string, unknown> = {};
    if (p.firstName) patch.basicFirst = p.firstName;
    if (p.lastName) patch.basicLast = p.lastName;
    if (p.gender) patch.aboutGender = p.gender;
    if (p.email) patch.basicEmail = p.email;
    if (p.pincode) patch.basicPin = p.pincode;
    if (p.addressLine1) patch.optAddr1 = p.addressLine1;
    if (p.addressLine2) patch.optAddr2 = p.addressLine2;
    if (p.city) patch.optCity = p.city;
    if (p.state) patch.optState = p.state;
    if (p.district) patch.optDistrict = p.district;
    const m = p.dob ? /^(\d{4})-(\d{2})-(\d{2})/.exec(p.dob) : null;
    if (m) setDob({ y: +m[1], m: +m[2] - 1, d: +m[3] });
    if (Object.keys(patch).length || m) setFromPan(true);
    set({ ...patch, panPrefill: { ...hand, applied: true } });
  }

  // Tell the voice agent EVERY mandatory field still empty, up front. Without this it only learned
  // about them one at a time, from Continue's error toast — asked, pressed Continue, hit the next
  // error, asked again. An empty list means Continue will go through.
  const missingRequired = missingBasicRequired(
    {
      amount: state.appAmount, first: state.basicFirst, last: state.basicLast, dobSet: !!dob, gender: state.aboutGender,
      email: state.basicEmail, loanPurpose: state.basicLoanPurpose, qualification: state.basicQualification,
      residence: state.basicRes, employment: state.basicEmp, salaryMode: state.optSalaryMode, company: state.basicCompany,
      addr1: state.optAddr1, city: state.optCity, state: state.optState, pin: state.basicPin, income: state.basicIncome,
    },
    { pincodeRe: PINCODE_RE, incomeMin: MONTHLY_INCOME_MIN },
  );
  const missingKey = missingRequired.join('|');
  useEffect(() => {
    setScreenHint('basic', { missing_required_fields: missingRequired });
    requestContextRefresh();
    return () => setScreenHint('basic', null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey]);

  // Display label for each required-field key (for the toast + nudge text).
  const FIELD_LABEL: Record<string, string> = {
    'loan amount': t.basicAmountLabel, 'first name': t.basicFirstLabel, 'last name': t.basicLastLabel, 'date of birth': t.dobLabel,
    gender: t.genderLabel, email: t.basicEmailLabel, 'loan purpose': t.basicPurposeLabel,
    qualification: t.basicQualLabel, 'residence type': t.basicResLabel, 'employment type': t.basicEmpLabel,
    'salary mode': t.basicSalaryModeLabel, 'address line 1': t.basicAddr1Label, city: t.basicCity,
    state: t.basicState, pincode: t.basicPinLabel, 'monthly income': t.basicIncomeLabel, 'company name': t.basicCompanyLabel,
  };
  // Text-input fields jump the caret (keyboard cursor) onto the field itself.
  const TEXT_FIELD: Record<string, string> = {
    'first name': t.basicFirstLabel, 'last name': t.basicLastLabel, email: t.basicEmailLabel,
    'address line 1': t.basicAddr1Label, pincode: t.basicPinLabel, 'monthly income': t.basicIncomeLabel, 'company name': t.basicCompanyLabel,
  };
  // Dropdowns (City, State) register under their label like a Field but have no
  // caret — scroll to them and ring the control, no cursor.
  const SELECT_FIELD: Record<string, string> = { city: t.basicCity, state: t.basicState };

  // Continue with empty required fields → jump to the first one (caret for a text
  // field, a short ring for a chip/date control) and name what's left in a short
  // Ruby nudge (+ a toast).
  const flagMissing = () => {
    if (!missingRequired.length) return;
    const first = missingRequired[0];
    // Short bubble text: first field + "+N" so it fits the small nudge design.
    const firstName = FIELD_LABEL[first] ?? first;
    const extra = missingRequired.length - 1;
    const shown = extra > 0 ? `${firstName} +${extra}` : firstName;
    showToast(t.basicMissingToast.replace('{field}', firstName), { kind: 'warning' });
    set({ voiceFabUnlocked: true, voiceNudge: { id: Date.now(), labels: [t.basicMissingNudge.replace('{fields}', shown)], reason: 'missing_fields' } });

    const textLabel = TEXT_FIELD[first];
    const selectLabel = SELECT_FIELD[first];
    if (textLabel) {
      // Scroll it in, drop the caret on it (native focus border + keyboard), and
      // give its own tight ring a brief pulse — no whole-section highlight.
      revealTarget('basic', textLabel).then(() => {
        emitFx('focus', textLabel);
        emitFx('cursor', textLabel);
        setTimeout(() => emitFx('done', textLabel), 1600);
      }).catch(() => {});
    } else if (selectLabel) {
      // Dropdown: scroll in + a short ring around the selector (no caret).
      revealTarget('basic', selectLabel).then(() => {
        emitFx('focus', selectLabel);
        setTimeout(() => emitFx('done', selectLabel), 1600);
      }).catch(() => {});
    } else {
      // Chip group / date picker: scroll in + a short ring around just the control.
      revealTarget('basic', `req:${first}`).then(() => {
        emitFx('focus', `req:${first}`);
        setTimeout(() => emitFx('done', `req:${first}`), 1600);
      }).catch(() => {});
    }
  };

  const onContinue = async () => {
    // Already saving: a second tap (or a voice retry) must not create a second application.
    if (busy) return;
    // PAN comes first now — without a verified one, start from Step 1.
    if (!state.panNumber) { showToast(t.panValidate, { kind: 'warning' }); go('basicpan'); return; }
    // Every required-empty / malformed field in one place: scroll to the first
    // one, pulse a ring around it, and name what's left in a Ruby nudge — instead
    // of a one-at-a-time toast. (missingRequired already drives the voice hint.)
    if (missingRequired.length) { flagMissing(); return; }
    // dob is guaranteed set here (it's in missingRequired when empty); still
    // reject an under-18 date that slipped past the calendar/voice guards.
    if (dob && !isAtLeastAge(dob)) { showToast(t.basicValAge, { kind: 'warning' }); return; }
    const incomeCheck = parseInt(state.basicIncome, 10);
    // The last successful pincode lookup is the one source of truth for what
    // city/state that pincode actually belongs to — if the user has since
    // hand-edited either away from it, stop rather than save a mismatched
    // address. Skipped entirely when the lookup never resolved (network down
    // / not yet run) so this never blocks on something outside our control.
    if (pinLookupRef.current?.state && cleanName(state.optState).toLowerCase() !== pinLookupRef.current.state.toLowerCase()) {
      showToast(t.pinStateMismatch, { kind: 'warning' });
      return;
    }
    if (pinLookupRef.current?.city && cleanName(state.optCity).toLowerCase() !== pinLookupRef.current.city.toLowerCase()) {
      showToast(t.pinCityMismatch, { kind: 'warning' });
      return;
    }
    if (!isAuthed()) {
      showToast(t.basicValMobile, { kind: 'warning' });
      go('mobile');
      return;
    }
    setBusy(true);
    try {
      // Cleaned once here (trim + collapse internal whitespace) — the
      // onChangeText filter already keeps out anything but letters/space/
      // '.-, so this only ever touches leading/trailing/doubled spaces.
      const first = cleanName(state.basicFirst);
      const last = cleanName(state.basicLast);
      const fullName = [first, last].filter(Boolean).join(' ');
      const dobIso = dob ? new Date(Date.UTC(dob.y, dob.m, dob.d)).toISOString() : null;
      const resSlug = state.basicRes ? RES_TYPE_SLUG[state.basicRes] : null;
      const empSlug = state.basicEmp ? EMP_SLUG[state.basicEmp] : null;
      const incomeNum = Number.isFinite(incomeCheck) ? incomeCheck : null;
      const addr1 = state.optAddr1.trim();
      const addr2 = state.optAddr2.trim();
      const city = state.optCity.trim();
      const st = state.optState.trim();

      // Diff against what was already on the server when this screen loaded
      // (typically written moments earlier by save_applicant_context during
      // the warm-up conversation) — only PATCH what actually changed here,
      // instead of re-sending every field every time regardless of whether
      // the voice agent already saved it.
      const initial = initialUserRef.current || {};
      const patch: Record<string, unknown> = {};
      if (first && first !== initial.firstName) patch.firstName = first;
      if (last && last !== initial.lastName) patch.lastName = last;
      if (fullName && fullName !== initial.fullName) patch.fullName = fullName;
      if (state.basicEmail && state.basicEmail !== initial.email) patch.email = state.basicEmail;
      if (dobIso && dobIso !== (initial.dob ? new Date(initial.dob).toISOString() : null)) patch.dob = dobIso;
      if (state.aboutGender && state.aboutGender !== initial.gender) patch.gender = state.aboutGender;
      if (state.basicPin && state.basicPin !== initial.pincode) patch.pincode = state.basicPin;
      if (resSlug && resSlug !== initial.residenceType) patch.residenceType = resSlug;
      if (empSlug && empSlug !== initial.employment) patch.employment = empSlug;
      if (incomeNum != null && incomeNum !== initial.monthlyIncome) patch.monthlyIncome = incomeNum;
      if (state.basicCompany && state.basicCompany !== initial.company) patch.company = state.basicCompany;
      // Aurix-required: qualification + loan purpose.
      if (state.basicQualification && state.basicQualification !== initial.qualification) patch.qualification = state.basicQualification;
      if (state.basicLoanPurpose && state.basicLoanPurpose !== initial.loanPurpose) patch.loanPurpose = state.basicLoanPurpose;
      // Lender-required income mode + current address.
      if (state.optSalaryMode && state.optSalaryMode !== initial.salaryMode) patch.salaryMode = state.optSalaryMode;
      if (addr1 && addr1 !== initial.addressLine1) patch.addressLine1 = addr1;
      if (addr2 && addr2 !== initial.addressLine2) patch.addressLine2 = addr2;
      if (city && city !== initial.city) patch.city = city;
      if (st && st !== initial.state) patch.state = st;

      let user = state.authUser ?? initial;
      if (Object.keys(patch).length > 0) {
        const res: any = await api.updateProfile(patch);
        user = res.user;
      }
      set({
        authUser: user,
        pdName: user.fullName || state.pdName,
        pdEmail: user.email || state.pdEmail,
        pdDob: user.dob ? new Date(user.dob).toISOString().slice(0, 10) : state.pdDob,
      });

      // Reuse the in-progress application already held in state (e.g. the user
      // went back and is re-submitting this screen) instead of inserting
      // another row. The Step 1 PAN is attached to it here (status pan_pending).
      // A visitor who verified their PAN on the website arrives with only a MASKED PAN: the server attaches
      // the real (encrypted) one it already holds instead of us sending it.
      const panPatch = isMaskedPan(state.panNumber) ? { usePanOnFile: true } : { panNumber: state.panNumber };
      let application: any;
      if (state.applicationId) {
        const { application: updated }: any = await api.updateApplication(state.applicationId, {
          amount: state.appAmount,
          tenureMonths: state.appTenure || 12,
          ...panPatch,
        });
        application = updated;
        mergeApiContext({ applicationUpdated: application });
      } else {
        const { application: created }: any = await api.createApplication({
          amount: state.appAmount,
          tenureMonths: state.appTenure || 12,
          loanType: 'personal',
        });
        application = created;
        mergeApiContext({ applicationCreated: application });
        // Fire-and-forget: lets us see whether applicants now give a real amount instead of the 25,000 minimum.
        trackEvent('action', 'loan_amount_chosen', 'basic', { source: amountSource.current, amount: state.appAmount });
        const { application: withPan }: any = await api.updateApplication(created.id, panPatch);
        application = withPan ?? created;
      }
      set({ applicationId: application.id });
      go('moredetails');
    } catch (e) {
      showToast(serverErrorText(e, t.basicErrStart, t, state.lang ?? 'en'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // Chip display labels are localized while the stored value stays English
  // (values map to server slugs / are sent to the lender unchanged).
  const RES_LABELS: Record<string, string> = { Own: t.resOwn, Rented: t.resRented, Family: t.resFamily, Company: t.resCompany };
  const EMP_LABELS: Record<string, string> = {
    Salaried: t.empSalaried, 'Self-employed': t.empSelfEmployed, 'Business owner': t.empBusinessOwner,
    'Gig worker': t.empGigWorker, Student: t.empStudent, Retired: t.empRetired, Other: t.commonOther,
  };
  const PURPOSE_OPTS = [
    { label: t.lpPersonalUse, value: 'Personal use' }, { label: t.lpWorkingCapital, value: 'Working Capital' },
    { label: t.lpMedical, value: 'Medical' }, { label: t.lpEducation, value: 'Education' },
    { label: t.lpHomeRenovation, value: 'Home renovation' }, { label: t.lpTravel, value: 'Travel' },
    { label: t.commonOther, value: 'Other' },
  ];
  const QUAL_OPTS = [
    { label: t.qualGraduate, value: 'Graduate' }, { label: t.qualPostGraduate, value: 'Post-Graduate' },
    { label: t.qualDiploma, value: 'Diploma' }, { label: t.qual12th, value: '12th Pass' }, { label: t.commonOther, value: 'Other' },
  ];
  const SALARY_OPTS = [
    { label: t.smBankTransfer, value: 'Bank Transfer' }, { label: t.smCheque, value: 'Cheque' }, { label: t.smCash, value: 'Cash' },
  ];
  const GENDER_OPTS = [{ label: t.genderMale, value: 'male' }, { label: t.genderFemale, value: 'female' }, { label: t.commonOther, value: 'other' }];

  return (
    <Screen
      scroll
      padded={false}
      contentStyle={{ paddingBottom: 24 }}
      collapsingTitle={t.basicTitle}
      headerRight={<HeaderCta label={busy ? t.basicStarting : t.continueBtn} disabled={busy} onPress={onContinue} />}
    >
      <View style={{ paddingHorizontal: 20 }}>
        <StepBadge step={2} of={3} label={t.basicStepLabel} />
        <StepDots total={3} active={2} />
        <Text style={[font(800), { fontSize: 24, letterSpacing: -0.5, color: colors.text, marginTop: 14 }]}>{t.basicTitle}</Text>
        <Text style={[font(400), { fontSize: 13.5, color: colors.textSoft, marginTop: 4 }]}>
          {t.basicSub}
        </Text>

        {state.panPrefill ? <PanConfirmation info={state.panPrefill} prefilled={fromPan} /> : null}

        {/* Amount */}
        <RequiredBlock fkey="loan amount" style={{ marginTop: 22 }}>
          <FieldLabel text={t.basicAmountLabel} required />
          {/* The amount is TYPED (or picked below); the slider is a second way to set it. It used to be the slider
              alone, and its smallest touch chose the 25,000 minimum: 46% of applications (prod, Nov 2026). */}
          {/* Same look as the website's step 2: a white bordered box on a tinted panel, and the border turns solid
              while typing. It used to be bare text on the page, which read as a label, not a place to type. */}
          <View style={styles.amountPanel}>
          <View style={[styles.amountRow, amountFocused && styles.amountRowFocused, amountOutOfRange && styles.amountRowError]}>
            <Text style={[font(800), { fontSize: 24, color: colors.primary }]}>₹</Text>
            <TextInput
              value={state.appAmount ? inr(state.appAmount) : ''}
              onChangeText={txt => chooseAmount(parseAmountInput(txt), isAgentActive() ? 'agent' : 'typed')}
              onFocus={() => setAmountFocused(true)}
              onBlur={() => setAmountFocused(false)}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={9}
              placeholder={t.basicAmountPlaceholder}
              placeholderTextColor={colors.muted}
              // Not the slider's label: the voice agent finds "loan amount" by label and must keep landing on the
              // slider target (set_loan_amount); this box is the same amount, typed.
              accessibilityLabel={t.basicAmountPlaceholder}
              testID="loan-amount-input"
              style={[font(800), styles.amountInput, !state.appAmount && styles.amountInputEmpty]}
            />
          </View>
          {/* Always shown, like the website; red when the typed amount is outside the range. */}
          <Text testID="loan-amount-range" style={[font(amountOutOfRange ? 600 : 400), styles.amountRange, amountOutOfRange && styles.amountRangeError]}>{t.basicAmountRange}</Text>
          <View style={styles.quickRow}>
            {LOAN_AMOUNT_QUICK_PICKS.map(v => {
              const on = state.appAmount === v;
              return (
                <Pressable
                  key={v}
                  onPress={() => chooseAmount(v, 'quick_pick')}
                  accessibilityRole="button"
                  accessibilityLabel={`₹ ${inr(v)}`}
                  style={[styles.quickChip, on && styles.quickChipOn]}
                >
                  <Text style={[font(600), { fontSize: 12.5, color: on ? colors.surface : colors.primary }]}>₹ {inr(v)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Slider
            label="Desired loan amount"
            role="amount"
            value={state.appAmount}
            min={LOAN_AMOUNT_MIN}
            max={LOAN_AMOUNT_MAX}
            step={LOAN_AMOUNT_STEP}
            // Nothing chosen yet: a touch alone must not choose an amount for them (the agent sets it directly).
            ignoreTap={!state.appAmount}
            onChange={v => {
              if (isAgentActive()) return chooseAmount(v, 'agent');
              const picked = sliderAmountChoice(state.appAmount, v);
              if (picked != null) chooseAmount(picked, 'slider');
            }}
          />
          <RangeLabels min="₹25,000" max="₹15,00,000" />
          </View>
        </RequiredBlock>

        {/* Loan purpose (required by lender) */}
        <View style={{ gap: 8, marginTop: 18 }}>
          <FieldLabel text={t.basicPurposeLabel} required />
          <RequiredBlock fkey="loan purpose">
            <Chips
              group={t.basicPurposeLabel}
              value={state.basicLoanPurpose}
              onChange={v => set({ basicLoanPurpose: v })}
              options={PURPOSE_OPTS}
            />
          </RequiredBlock>
        </View>

        {/* Personal details */}
        <SectionLabel text={t.basicPersonalSection} />
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Field required maxLength={NAME_MAX} label={t.basicFirstLabel} placeholder={t.basicFirstPlaceholder} value={state.basicFirst} onChangeText={v => set({ basicFirst: sanitizeNameInput(v) })} onBlur={() => set({ basicFirst: cleanName(state.basicFirst) })} />
          </View>
          <View style={{ flex: 1 }}>
            <Field required maxLength={NAME_MAX} label={t.basicLastLabel} placeholder={t.basicLastPlaceholder} value={state.basicLast} onChangeText={v => set({ basicLast: sanitizeNameInput(v) })} onBlur={() => set({ basicLast: cleanName(state.basicLast) })} />
          </View>
        </View>

        <View style={{ gap: 6, marginTop: 16 }}>
          <FieldLabel text={t.dobLabel} required />
          <RequiredBlock fkey="date of birth" style={{ gap: 6 }}>
            <Pressable style={styles.dobBtn} onPress={() => set({ dobOpen: !state.dobOpen })}>
              <Text style={[font(500), { fontSize: 15, color: dob ? colors.text : colors.muted }]}>{dob ? formatDob(dob.y, dob.m, dob.d) : t.selectDate}</Text>
              <Icon name="calendar_month" size={20} color={colors.textSoft} />
            </Pressable>
            {state.dobOpen ? (
              <Calendar year={dob?.y ?? state.calY} month={dob?.m ?? state.calM} selectedDay={dob?.d} onSelect={(y, m, d) => { setDob({ y, m, d }); set({ dobOpen: false }); }} />
            ) : null}
          </RequiredBlock>
        </View>

        <View style={{ gap: 8, marginTop: 16 }}>
          <FieldLabel text={t.genderLabel} required />
          <RequiredBlock fkey="gender">
            <Chips group={t.genderLabel} value={state.aboutGender} onChange={v => set({ aboutGender: v })} options={GENDER_OPTS} />
          </RequiredBlock>
        </View>

        <View style={{ gap: 8, marginTop: 16 }}>
          <FieldLabel text={t.basicQualLabel} required />
          <RequiredBlock fkey="qualification">
            <Chips
              group={t.basicQualLabel}
              value={state.basicQualification}
              onChange={v => set({ basicQualification: v })}
              options={QUAL_OPTS}
            />
          </RequiredBlock>
        </View>

        {/* Contact & address */}
        <SectionLabel text={t.basicContactSection} />
        <View style={{ gap: 16 }}>
          <Field required label={t.basicEmailLabel} placeholder={t.emailPlaceholder} hint={t.basicEmailHint} autoCapitalize="none" keyboardType="email-address" maxLength={EMAIL_MAX} value={state.basicEmail} onChangeText={v => set({ basicEmail: v })} />
          <View>
            <Field required label={t.basicPinLabel} placeholder={t.pincodePlaceholder} keyboardType="number-pad" maxLength={6} value={state.basicPin} onChangeText={v => set({ basicPin: v.replace(/\D/g, '').slice(0, 6) })} />
            {pinError ? <Text style={[font(500), { fontSize: 12, color: colors.red, marginTop: 6 }]}>{pinError}</Text> : null}
          </View>
          <Field required label={t.basicAddr1Label} placeholder={t.basicAddr1Placeholder} maxLength={ADDR_MAX} value={state.optAddr1} onChangeText={v => set({ optAddr1: v })} />
          <Field label={t.basicAddr2Label} placeholder={t.basicAddr2Placeholder} maxLength={ADDR_MAX} value={state.optAddr2} onChangeText={v => set({ optAddr2: v })} />
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Select required label={t.basicCity} placeholder={t.basicCity} value={state.optCity} onChange={v => set({ optCity: v })} options={INDIAN_CITIES} allowCustom />
            </View>
            <View style={{ flex: 1 }}>
              <Select required label={t.basicState} placeholder={t.basicState} value={state.optState} onChange={v => set({ optState: v })} options={INDIAN_STATES} />
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <FieldLabel text={t.basicResLabel} required />
            <RequiredBlock fkey="residence type">
              <Chips group={t.basicResLabel} value={state.basicRes} onChange={v => set({ basicRes: v })} options={RES_TYPES.map(r => ({ label: RES_LABELS[r], value: r }))} />
            </RequiredBlock>
          </View>
        </View>

        {/* Work & income */}
        <SectionLabel text={t.basicWorkSection} />
        <View style={{ gap: 12 }}>
          <View style={{ gap: 12 }}>
            <FieldLabel text={t.basicEmpLabel} required />
            <RequiredBlock fkey="employment type">
              <Chips group={t.basicEmpLabel} value={state.basicEmp} onChange={v => set({ basicEmp: v })} options={EMPS.map(e => ({ label: EMP_LABELS[e], value: e }))} />
            </RequiredBlock>
          </View>
          <Field required label={t.basicIncomeLabel} placeholder="45,000" hint={t.basicIncomeHint} keyboardType="number-pad" maxLength={MONEY_DIGITS} value={state.basicIncome} onChangeText={v => set({ basicIncome: v.replace(/\D/g, '').slice(0, MONEY_DIGITS) })} />
          <View style={{ gap: 8 }}>
            <FieldLabel text={t.basicSalaryModeLabel} required />
            <RequiredBlock fkey="salary mode">
              <Chips group={t.basicSalaryModeLabel} value={state.optSalaryMode} onChange={v => set({ optSalaryMode: v })} options={SALARY_OPTS} />
            </RequiredBlock>
          </View>
          {/* Mandatory (the lender needs an employer name) except for a student / retired person, who get the optional wording. */}
          <Field required={companyNeeded(state.basicEmp)} label={companyNeeded(state.basicEmp) ? t.basicCompanyLabel : t.basicCompanyLabelOptional} placeholder={t.basicCompanyPlaceholder} maxLength={MID_MAX} value={state.basicCompany} onChangeText={v => set({ basicCompany: v })} />
        </View>

        <View style={{ height: 8 }} />
      </View>
    </Screen>
  );
}

/** Wraps a required field so Continue can scroll to it and pulse a ring around
 *  the whole block when it's still empty. Registered under `req:<key>` (distinct
 *  from the inner control's own voice label) so revealTarget / emitFx target the
 *  block, uniformly for text fields, chip groups and the date picker alike. */
function RequiredBlock({
  fkey,
  children,
  style,
}: {
  fkey: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  // Scroll anchor + a tight highlight ring over the control. box-none keeps the
  // wrapper from ever swallowing a tap, and the ring sits in its own
  // pointer-transparent overlay, so neither can intercept taps meant for the
  // chips / date picker underneath.
  const fx = useAgentFx(`req:${fkey}`);
  return (
    <View ref={fx.ref} collapsable={false} style={style} pointerEvents="box-none">
      {children}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <AgentRing fx={fx} radius={12} inset={-4} />
      </View>
    </View>
  );
}

/** "30XXXXXXXX00" → "30XX XXXX XX00" (display only — it arrives already masked). */
function formatMaskedAadhaar(m: string) {
  return m.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/** Confirmation of what the PAN lookup returned, shown at the top of this step. */
function PanConfirmation({ info, prefilled }: { info: NonNullable<AppStateT['panPrefill']>; prefilled: boolean }) {
  const t = useT();
  const name = info.prefill.fullName;
  const masked = info.prefill.maskedAadhaar;
  const panMasked = `${info.pan.slice(0, 2)}XXXX${info.pan.slice(-4)}`;
  return (
    <View style={styles.panCard}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={styles.panTick}><Icon name="verified" size={22} color="#fff" /></View>
        <View style={{ flex: 1 }}>
          <Text style={[font(800), { fontSize: 14, color: colors.text }]}>{t.panVerifiedCard}</Text>
          {name ? <Text style={[font(600), { fontSize: 14, color: colors.text, marginTop: 1 }]} numberOfLines={1}>{name}</Text> : null}
          <Text style={[font(500), { fontSize: 12, color: colors.textSoft, marginTop: 2, letterSpacing: 1.5 }]}>{panMasked}</Text>
        </View>
      </View>
      {info.aadhaarLinked != null || masked ? (
        <View style={styles.panChips}>
          {info.aadhaarLinked != null ? (
            <View style={[styles.panChip, info.aadhaarLinked ? { backgroundColor: 'rgba(47,177,131,0.15)' } : { backgroundColor: '#FCEFD9' }]}>
              <Icon name="verified_user" size={14} color={info.aadhaarLinked ? colors.primary : '#B4740A'} />
              <Text style={[font(700), { fontSize: 12, color: info.aadhaarLinked ? colors.primary : '#B4740A' }]}>
                {info.aadhaarLinked ? t.aadhaarLinked : t.aadhaarNotLinked}
              </Text>
            </View>
          ) : null}
          {masked ? (
            <View style={[styles.panChip, { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }]}>
              <Text style={[font(600), { fontSize: 12, color: colors.text, letterSpacing: 1 }]}>{t.aadhaarLabel} {formatMaskedAadhaar(masked)}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {prefilled ? <Text style={[font(400), { fontSize: 12, color: colors.textSoft, marginTop: 10, lineHeight: 17 }]}>{t.panPrefilledNote}</Text> : null}
    </View>
  );
}

function FieldLabel({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={[font(600), { color: colors.textMid, fontSize: 13 }]}>
      {text}
      {required ? <Text style={{ color: colors.red }}> *</Text> : null}
    </Text>
  );
}
function SectionLabel({ text }: { text: string }) {
  return <Text style={[font(700), { fontSize: 12, letterSpacing: 0.4, textTransform: 'uppercase', color: colors.muted, marginTop: 26, marginBottom: 12 }]}>{text}</Text>;
}
function RangeLabels({ min, max }: { min: string; max: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
      <Text style={[font(400), { fontSize: 10.5, color: colors.muted }]}>{min}</Text>
      <Text style={[font(400), { fontSize: 10.5, color: colors.muted }]}>{max}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  amountPanel: { backgroundColor: 'rgba(7,159,160,0.07)', borderRadius: 16, padding: 14, marginTop: 8 },
  amountRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderRadius: 12,
    borderWidth: 1.5, borderColor: 'rgba(7,159,160,0.3)', paddingHorizontal: 14, paddingVertical: 6,
  },
  amountRowFocused: { borderColor: colors.primary },
  amountRowError: { borderColor: colors.redDeep },
  // Fixed height: the placeholder is smaller than the typed amount, and the box must not change size between them.
  amountInput: { flex: 1, height: 46, fontSize: 24, color: colors.primary, paddingVertical: 0, paddingHorizontal: 0, textAlignVertical: 'center' },
  amountInputEmpty: { fontSize: 16 },
  amountRange: { fontSize: 11.5, color: colors.textSoft, marginTop: 8, marginBottom: 10 },
  amountRangeError: { color: colors.redDeep },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2, marginBottom: 10 },
  quickChip: { borderWidth: 1, borderColor: colors.primary, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 6 },
  quickChipOn: { backgroundColor: colors.primary },
  panCard: { marginTop: 18, borderWidth: 1, borderColor: 'rgba(47,177,131,0.4)', backgroundColor: 'rgba(225,243,243,0.6)', borderRadius: 16, padding: 14 },
  panTick: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' },
  panChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line },
  panChip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  dobBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
});
