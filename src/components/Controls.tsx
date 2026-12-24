import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  View,
  Text,
  Pressable,
  TextInput,
  StyleSheet,
  PanResponder,
  LayoutChangeEvent,
  ViewStyle,
  StyleProp,
  TextStyle,
  Modal,
  ScrollView,
  Keyboard,
  Platform,
  useWindowDimensions,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from './Icon';
import { colors, font, navGradient } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { registerTarget, requestContextRefresh } from '../voice/actionRegistry';
import { VoiceReachable } from '../voice/renderedTargets';
import { useVoiceTarget } from '../voice/useVoiceTarget';
import { isSensitiveField } from '../voice/sensitive';
import { AgentRing, useAgentFx } from '../feedback/useAgentFx';
import { subscribeFx, fxKey } from '../feedback/agentFx';
import { isAgentActive, playManualSound, playManualTypingTick } from '../feedback/sounds';

/* Card — white rounded surface with soft border + shadow. */
export function Card({
  style,
  children,
  onPress,
}: {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  onPress?: () => void;
}) {
  const body = <View style={[styles.card, style]}>{children}</View>;
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.92 }}>
        {body}
      </Pressable>
    );
  }
  return body;
}

/* Primary CTA — filled teal→mint gradient pill with optional trailing icon.
 * voiceId (or the label, if omitted) registers this button as a voice-agent
 * tappable target on the current screen — see src/voice/actionRegistry.ts. */
export function PrimaryButton({
  label,
  onPress,
  icon = 'arrow_forward',
  disabled = false,
  style,
  solid = false,
  voiceId,
}: {
  label: string;
  onPress?: () => void;
  icon?: string | null;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  solid?: boolean;
  voiceId?: string;
}) {
  const { state } = useStore();
  const fx = useAgentFx(label);
  useEffect(() => {
    // Registered even when disabled, so the agent can see the control exists and
    // be told it isn't pressable yet rather than getting a bare "not_found".
    return registerTarget(state.screen, voiceId || label, {
      kind: 'button',
      label,
      disabled,
      onTap: onPress,
      primary: true,
    });
  }, [state.screen, voiceId, label, onPress, disabled]);

  const content = (
    <View style={styles.btnInner}>
      <Text style={[font(700), styles.btnLabel]}>{label}</Text>
      {icon ? <Icon name={icon} size={20} color="#fff" /> : null}
    </View>
  );
  return (
    <Pressable
      ref={fx.ref}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [{ opacity: disabled ? 0.45 : pressed ? 0.9 : 1 }, style]}
    >
      <Animated.View style={fx.pressStyle}>
        {solid ? (
          <View style={[styles.btn, { backgroundColor: colors.primary }]}>{content}</View>
        ) : (
          <LinearGradient
            colors={navGradient as unknown as string[]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.btn}
          >
            {content}
          </LinearGradient>
        )}
      </Animated.View>
      <AgentRing fx={fx} radius={16} />
    </Pressable>
  );
}

/* Secondary / ghost button. */
export function GhostButton({
  label,
  onPress,
  icon,
  style,
  voiceId,
}: {
  label: string;
  onPress?: () => void;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  voiceId?: string;
}) {
  const { state } = useStore();
  const fx = useAgentFx(label);
  useEffect(() => {
    return registerTarget(state.screen, voiceId || label, { kind: 'button', label, onTap: onPress });
  }, [state.screen, voiceId, label, onPress]);

  return (
    <Pressable
      ref={fx.ref}
      onPress={onPress}
      style={({ pressed }) => [styles.ghost, pressed && { opacity: 0.6 }, style]}
    >
      <Animated.View style={[styles.ghostInner, fx.pressStyle]}>
        {icon ? <Icon name={icon} size={18} color={colors.text} /> : null}
        <Text style={[font(600), { color: colors.text, fontSize: 15 }]}>{label}</Text>
      </Animated.View>
      <AgentRing fx={fx} radius={14} />
    </Pressable>
  );
}

/**
 * Compact header CTA — a small teal pill for the top-right action slot of a
 * screen header (e.g. "Continue" / "Upload PAN & Verify" on the funnel steps).
 * Registered as a voice target like the other buttons.
 */
export function HeaderCta({
  label,
  onPress,
  disabled = false,
  icon,
  voiceId,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  icon?: string;
  voiceId?: string;
}) {
  const { state } = useStore();
  const fx = useAgentFx(label);
  useEffect(() => {
    // `disabled` and `primary` must be reported: without them a greyed-out Continue
    // looked enabled to the agent, a tap bypassed the real `disabled` (the target's
    // onTap is called directly), and continue_next could not find this screen's
    // forward button by role on Hindi/Telugu (it only knew English label words).
    return registerTarget(state.screen, voiceId || label, {
      kind: 'button',
      label,
      disabled,
      primary: true,
      onTap: disabled ? undefined : onPress,
    });
  }, [state.screen, voiceId, label, onPress, disabled]);

  return (
    <Pressable
      ref={fx.ref}
      accessibilityRole="button"
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.headerCta, disabled && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}
    >
      <Animated.View style={[styles.ghostInner, { gap: 6 }, fx.pressStyle]}>
        <Text style={[font(700), { color: '#fff', fontSize: 13.5 }]} numberOfLines={1}>{label}</Text>
        {icon ? <Icon name={icon} size={16} color="#fff" /> : null}
      </Animated.View>
      <AgentRing fx={fx} radius={20} />
    </Pressable>
  );
}

/* Toggle switch — track on #2FB183 / off #D3DDDD, 46×27, knob 21.
 * Toggle has no visible text of its own (the label lives in the parent
 * screen's own <Text>), so it needs an explicit voiceId or label prop to be
 * voice-addressable — the one Controls primitive that isn't covered for free. */
export function Toggle({
  value,
  onChange,
  label,
  voiceId,
}: {
  value: boolean;
  onChange?: (v: boolean) => void;
  label?: string;
  voiceId?: string;
}) {
  const { state } = useStore();
  const fx = useAgentFx(voiceId || label);
  useEffect(() => {
    const id = voiceId || label;
    if (!id) return undefined;
    return registerTarget(state.screen, id, {
      kind: 'toggle',
      label: id,
      getValue: () => value,
      setValue: v => onChange?.(!!v),
    });
  }, [state.screen, voiceId, label, value, onChange]);

  return (
    <Pressable
      ref={fx.ref}
      onPress={() => {
        playManualSound(value ? 'toggleOff' : 'toggleOn');
        onChange?.(!value);
      }}
      hitSlop={8}
    >
      <View style={[styles.track, { backgroundColor: value ? colors.mint : colors.trackOff }]}>
        <View style={[styles.knob, { transform: [{ translateX: value ? 19 : 0 }] }]} />
      </View>
      <AgentRing fx={fx} radius={14} inset={-2} />
    </Pressable>
  );
}

/* Segmented chips (single-select), e.g. Male / Female / Other. Each option
 * registers as its own voice-tappable target under its own visible label. */
export function Chips({
  options,
  value,
  onChange,
  style,
  group,
}: {
  options: { label: string; value: string }[];
  value: string | null;
  onChange?: (v: string) => void;
  style?: StyleProp<ViewStyle>;
  /** Name of the field these options belong to ("Gender", "Employment"…). Labels such as
   *  "Other" repeat across groups on one screen, so the agent needs it to pick the right one. */
  group?: string;
}) {
  const { state } = useStore();
  useEffect(() => {
    const unregisters = options.map(o =>
      registerTarget(state.screen, `chip:${group ?? ''}:${o.label}`, {
        kind: 'chips',
        label: o.label,
        group,
        // Whether this option is the selected one — without it the agent could never
        // tell (prefilled from the server / PAN, or tapped by hand) and re-asked.
        getValue: () => value === o.value,
        onTap: () => onChange?.(o.value),
      }),
    );
    return () => unregisters.forEach(u => u());
  }, [state.screen, options, onChange, group, value]);

  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>
      {options.map(o => (
        <ChipOption key={o.value} label={o.label} group={group} on={value === o.value} onPress={() => onChange?.(o.value)} />
      ))}
    </View>
  );
}

/** One option of <Chips> — its own component so each can take part in the agent's choreography. */
function ChipOption({ label, group, on, onPress }: { label: string; group?: string; on: boolean; onPress: () => void }) {
  const fx = useAgentFx(label, group);
  return (
    <Pressable
      ref={fx.ref}
      onPress={() => {
        playManualSound('select');
        onPress();
      }}
      style={[styles.chip, on ? styles.chipOn : styles.chipOff]}
    >
      <Animated.View style={fx.pressStyle}>
        <Text style={[font(on ? 700 : 600), { color: on ? colors.greenDeep : colors.textSoft, fontSize: 13 }]}>
          {label}
        </Text>
      </Animated.View>
      <AgentRing fx={fx} radius={12} />
    </Pressable>
  );
}

/* Consent checkbox row. Registers under voiceId, or its children text when
 * that's a plain string — otherwise it's skipped (same rationale as Toggle). */
export function ConsentRow({
  checked,
  onChange,
  children,
  voiceId,
}: {
  checked: boolean;
  onChange?: (v: boolean) => void;
  children: React.ReactNode;
  voiceId?: string;
}) {
  const { state } = useStore();
  const fx = useAgentFx(voiceId || (typeof children === 'string' ? children : undefined));
  useEffect(() => {
    const id = voiceId || (typeof children === 'string' ? children : undefined);
    if (!id) return undefined;
    return registerTarget(state.screen, id, {
      kind: 'consent',
      label: id,
      getValue: () => checked,
      setValue: v => onChange?.(!!v),
    });
  }, [state.screen, voiceId, children, checked, onChange]);

  return (
    <Pressable
      ref={fx.ref}
      onPress={() => {
        playManualSound(checked ? 'toggleOff' : 'toggleOn');
        onChange?.(!checked);
      }}
      style={styles.consent}
    >
      <Animated.View style={[styles.box, checked && { backgroundColor: colors.primary, borderColor: colors.primary }, fx.pressStyle]}>
        {checked ? <Icon name="check" size={15} color="#fff" /> : null}
      </Animated.View>
      <Text style={[font(500), { flex: 1, color: colors.textSoft, fontSize: 12.5, lineHeight: 18 }]}>{children}</Text>
      <AgentRing fx={fx} radius={8} inset={-4} />
    </Pressable>
  );
}

/* Labeled text field. Forwards secureTextEntry/textContentType/autoComplete so
 * the voice agent can detect + refuse to fill sensitive fields (OTP/PIN/etc.)
 * the same way the web SDK's isSensitiveInput did, just via real RN props
 * instead of DOM attribute sniffing. */
export function Field({
  label,
  hint,
  required,
  style,
  voiceId,
  value,
  onChangeText,
  ...props
}: {
  label?: string;
  hint?: string;
  /** Renders a red asterisk after the label — visual only, doesn't gate anything itself. */
  required?: boolean;
  voiceId?: string;
} & React.ComponentProps<typeof TextInput>) {
  const id = voiceId || label || hint;
  const fx = useAgentFx(id);
  // A 'cursor' fx event (e.g. Continue flagging this as a missing required field)
  // focuses the input so the caret + keyboard land right on it.
  const inputRef = useRef<TextInput>(null);
  useEffect(() => {
    if (!id) return undefined;
    const key = fxKey(id);
    return subscribeFx(e => { if (e.key === key && e.kind === 'cursor') inputRef.current?.focus(); });
  }, [id]);
  // Registered via useVoiceTarget (like Slider below), NOT a hand-rolled
  // registerTarget call — Field is the one Controls.tsx primitive whose own
  // call site passes onChangeText directly (`<Field ... onChangeText={...}/>`
  // in every screen that uses it), which is exactly the prop name
  // screenGraph.ts's auto-discovery walk checks for, so every Field is ALSO
  // auto-discovered independently. A hand-rolled registerTarget(state.screen,
  // id, ...) used to register under the bare id ("First name (as per PAN)")
  // while the auto-discovered copy registers under "field:First name (as per
  // PAN)" — different keys, so mergedTargets() never deduped them, and every
  // text field on a screen was listed twice in available_actions. Confirmed
  // live: a bloated, duplicated available_actions payload landing after a
  // tool call is a plausible contributor to the agent repeating itself.
  // useVoiceTarget already produces the matching `field:${id}` key.
  const sensitive = isSensitiveField(id || '', {
    secureTextEntry: props.secureTextEntry,
    textContentType: props.textContentType as string | undefined,
    autoComplete: props.autoComplete as string | undefined,
  });
  useVoiceTarget(
    id,
    {
      kind: 'field',
      sensitive,
      getValue: () => value as string,
      setValue: v => onChangeText?.(String(v)),
    },
    [value, onChangeText, props.secureTextEntry, props.textContentType, props.autoComplete],
  );

  // A key tick per character the USER types (test mode). While the agent is typing it plays its own,
  // so this stays quiet then — otherwise every character would sound twice.
  const handleChangeText = (t: string) => {
    if (!isAgentActive()) playManualTypingTick(t.length < String(value ?? '').length);
    onChangeText?.(t);
  };

  return (
    <View ref={fx.ref} collapsable={false} style={{ gap: 6 }}>
      {label ? (
        <Text style={[font(600), styles.fieldLabel]}>
          {label}
          {required ? <Text style={{ color: colors.red }}> *</Text> : null}
        </Text>
      ) : null}
      <View>
        <TextInput
          ref={inputRef}
          placeholderTextColor={colors.muted}
          style={[styles.input, font(500), style as StyleProp<TextStyle>]}
          {...props}
          value={value}
          onChangeText={handleChangeText}
          onBlur={e => {
            props.onBlur?.(e);
            // The typed text is deliberately not part of the change signature (a send
            // per keystroke); tell the agent once, when the user leaves the field.
            requestContextRefresh();
          }}
        />
        <AgentRing fx={fx} radius={12} />
      </View>
      {hint ? <Text style={[font(400), { color: colors.muted, fontSize: 11.5 }]}>{hint}</Text> : null}
    </View>
  );
}

/**
 * Searchable dropdown — a Field-shaped closed selector that opens a bottom-sheet
 * list (pre-loaded options). `searchable` adds a filter box; `allowCustom` lets
 * the user commit a typed value that isn't in the list (used for City, where the
 * bundled list can't cover every town and the pincode auto-fill may land on one
 * that isn't listed). Registered like a Field (voice target + reveal + ring) so
 * the agent and the missing-field prompt can target it.
 */
export function Select({
  label,
  required,
  value,
  placeholder,
  options,
  onChange,
  searchable = true,
  allowCustom = false,
  voiceId,
}: {
  label?: string;
  required?: boolean;
  value: string;
  placeholder?: string;
  options: string[];
  onChange: (v: string) => void;
  searchable?: boolean;
  allowCustom?: boolean;
  voiceId?: string;
}) {
  const t = useT();
  const id = voiceId || label;
  const fx = useAgentFx(id);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // The search box opens the keyboard, which used to cover the list (the sheet is
  // pinned to the bottom of a Modal, which neither platform resizes for it). Lift
  // the sheet above the keyboard and shrink the list to the space that is left.
  const [kb, setKb] = useState(0);
  const { height: winH } = useWindowDimensions();
  useEffect(() => {
    if (!open) { setKb(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(showEvt, e => setKb(e.endCoordinates?.height ?? 0));
    const b = Keyboard.addListener(hideEvt, () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, [open]);
  // Room for the list: screen minus keyboard, minus the sheet's handle/title/search
  // (~150) and a gap at the top so the sheet never reaches the status bar (~90).
  const listMax = Math.max(120, Math.min(340, winH - kb - 240));

  useVoiceTarget(
    id,
    { kind: 'field', getValue: () => value, setValue: v => onChange(String(v)) },
    [value, onChange],
  );

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    const base = n ? options.filter(o => o.toLowerCase().includes(n)) : options;
    // Keep the current value pinned to the top even if it isn't in the (filtered) list.
    const withCurrent = value && !base.some(o => o.toLowerCase() === value.toLowerCase()) && (!n || value.toLowerCase().includes(n))
      ? [value, ...base]
      : base;
    return withCurrent.slice(0, 120);
  }, [q, options, value]);

  const showCustom =
    allowCustom && !!q.trim() && !options.some(o => o.toLowerCase() === q.trim().toLowerCase());

  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };

  return (
    // The agent fills this as a field (above); the row and its up-to-120 options would only be noise to it.
    <VoiceReachable.Provider value={false}>
    <View ref={fx.ref} collapsable={false} style={{ gap: 6 }}>
      {label ? (
        <Text style={[font(600), styles.fieldLabel]}>
          {label}
          {required ? <Text style={{ color: colors.red }}> *</Text> : null}
        </Text>
      ) : null}
      <View>
        <Pressable style={[styles.input, styles.selectRow]} onPress={() => { playManualSound('select'); setOpen(true); }}>
          <Text style={[font(500), { fontSize: 15, color: value ? colors.text : colors.muted, flex: 1 }]} numberOfLines={1}>
            {value || placeholder || t.selectPlaceholder}
          </Text>
          <Icon name="expand_more" size={20} color={colors.textSoft} />
        </Pressable>
        <AgentRing fx={fx} radius={12} />
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.selectBackdrop} onPress={() => setOpen(false)} />
        <View style={[styles.selectSheet, kb ? { bottom: kb, paddingBottom: 12 } : null]}>
          <View style={styles.selectHandle} />
          {label ? <Text style={[font(800), { fontSize: 16, color: colors.text, marginBottom: 10 }]}>{label}</Text> : null}
          {searchable ? (
            <TextInput
              autoFocus
              value={q}
              onChangeText={setQ}
              placeholder={t.selectSearchPlaceholder}
              placeholderTextColor={colors.muted}
              style={[styles.input, font(500)]}
            />
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: listMax, marginTop: 10 }}>
            {filtered.map(o => (
              <Pressable key={o} onPress={() => pick(o)} style={styles.selectOption}>
                <Text style={[font(value === o ? 700 : 500), { fontSize: 15, color: value === o ? colors.primary : colors.text, flex: 1 }]}>{o}</Text>
                {value === o ? <Icon name="check" size={18} color={colors.primary} /> : null}
              </Pressable>
            ))}
            {showCustom ? (
              <Pressable onPress={() => pick(q.trim())} style={styles.selectOption}>
                <Text style={[font(600), { fontSize: 15, color: colors.primary }]}>{t.selectUseCustom.replace('{q}', q.trim())}</Text>
              </Pressable>
            ) : null}
            {filtered.length === 0 && !showCustom ? (
              <Text style={[font(500), { color: colors.muted, padding: 14, fontSize: 14 }]}>{t.selectNoMatches}</Text>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </View>
    </VoiceReachable.Provider>
  );
}

/* Custom slider (PanResponder) — track + teal fill + thumb. Matches the design's
 * bespoke range inputs (amount / tenure / rate).
 *
 * `label` makes the slider voice-addressable. It is registered via a hook rather
 * than left to the element-tree walk because sliders live inside EmiCalculator,
 * and that walk cannot see inside child components. Values are clamped to
 * min/max/step so a spoken "set tenure to 500" can't push state out of range. */
/** How far (px) a finger must travel sideways before a drag-only slider sets its first value. */
const DRAG_START_PX = 12;

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  role,
  ignoreTap = false,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange?: (v: number) => void;
  label?: string;
  /**
   * When true a plain touch does not set a value: only a real sideways drag does. Used by the loan amount while
   * nothing is chosen yet, so brushing the slider cannot pick an amount for the applicant.
   */
  ignoreTap?: boolean;
  /** What this slider controls, so set_loan_amount / set_tenure / set_interest_rate find it in any language. */
  role?: 'amount' | 'tenure' | 'rate';
}) {
  // A Slider is driven by PanResponder, so it exposes no onPress/onChangeText for
  // the element-tree walk to detect — without `label` it is completely invisible to
  // voice, silently. Warn in dev so a new slider can't ship unreachable.
  if (__DEV__ && !label) {
    console.warn(
      '[voice] <Slider> is missing a `label` prop, so it cannot be controlled by voice. ' +
        'Pass the visible label, e.g. label="Desired loan amount".',
    );
  }

  useVoiceTarget(
    label,
    {
      kind: 'slider',
      role,
      min,
      max,
      step,
      getValue: () => value,
      setValue: v => {
        const n = Number(v);
        if (!Number.isFinite(n)) return;
        const snapped = Math.round(n / step) * step;
        onChange?.(Math.max(min, Math.min(max, snapped)));
      },
    },
    [value, min, max, step, onChange],
  );

  const fx = useAgentFx(label);
  const [w, setW] = useState(0);
  const wRef = useRef(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const width = e.nativeEvent.layout.width;
    setW(width);
    wRef.current = width;
  };
  // Clamped: a value below `min` (e.g. the loan amount's 0 = "not chosen yet") sits at the start.
  const pct = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;

  // Latest props for the (created-once) PanResponder — otherwise it keeps the
  // first render's value/onChange forever.
  const live = useRef({ min, max, step, onChange, value, ignoreTap });
  live.current = { min, max, step, onChange, value, ignoreTap };
  const lastSent = useRef<number | null>(null);

  const commit = (x: number) => {
    const width = wRef.current;
    const { min: lo, max: hi, step: st, onChange: cb } = live.current;
    if (width <= 0) return;
    const r = Math.max(0, Math.min(1, x / width));
    let v = lo + r * (hi - lo);
    v = Math.round(v / st) * st;
    v = Math.max(lo, Math.min(hi, v));
    // Only report real changes — every onChange re-renders the whole screen.
    if (v === lastSent.current) return;
    lastSent.current = v;
    if (!isAgentActive()) playManualSound('slide');
    cb?.(v);
  };

  // x of the touch along the track, fixed at the grant. `locationX` is
  // relative to whichever view is under the finger (the thumb, mid-drag), so
  // it's only read once, on the track itself (children are pointerEvents
  // none); the drag then follows gesture dx, which is stable.
  const startX = useRef(0);
  const dragOnly = useRef(false);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Horizontal drags only — a vertical swipe starting here still scrolls the page.
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > Math.abs(g.dy),
      // Once dragging, the page's ScrollView must not take the gesture over.
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: e => {
        startX.current = e.nativeEvent.locationX;
        lastSent.current = live.current.value;
        dragOnly.current = live.current.ignoreTap;
        if (!dragOnly.current) commit(startX.current);
      },
      onPanResponderMove: (_e, g) => {
        // Drag-only mode: wait for a deliberate sideways move before the first value is set.
        if (dragOnly.current && Math.abs(g.dx) < DRAG_START_PX) return;
        dragOnly.current = false;
        commit(startX.current + g.dx);
      },
    }),
  ).current;

  return (
    <View ref={fx.ref} style={styles.sliderHit} onLayout={onLayout} {...pan.panHandlers}>
      <View style={styles.sliderTrack} pointerEvents="none">
        <View style={[styles.sliderFill, { width: `${pct * 100}%` }]} />
      </View>
      <View pointerEvents="none" style={[styles.sliderThumb, { left: Math.max(0, Math.min(w - 22, pct * w - 11)) }]} />
      <AgentRing fx={fx} radius={10} inset={-2} />
    </View>
  );
}

/* Small step / eyebrow pill (e.g. "Step 1 of 4"). */
export function StepBadge({ step, of, label }: { step: number; of: number; label?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={styles.stepPill}>
        <Text style={[font(700), { color: colors.primary, fontSize: 11, letterSpacing: 0.3 }]}>
          Step {step} of {of}
        </Text>
      </View>
      {label ? <Text style={[font(600), { color: colors.textSoft, fontSize: 12 }]}>{label}</Text> : null}
    </View>
  );
}

/* Section heading + optional subtitle. */
export function SectionTitle({ title, sub, style }: { title: string; sub?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ gap: 4 }, style]}>
      <Text style={[font(800), { fontSize: 22, color: colors.text, letterSpacing: -0.4 }]}>{title}</Text>
      {sub ? <Text style={[font(400), { fontSize: 14, color: colors.textSoft, lineHeight: 20 }]}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    shadowColor: '#143C3A',
    shadowOpacity: 0.06,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 2,
  },
  // No horizontal padding on the button itself: the native gradient draws INSIDE its
  // own padding, which made every gradient button ~20pt narrower on each side than its
  // neighbours (e.g. "Continue" vs "Skip for now"). The padding lives on btnInner instead.
  btn: {
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnInner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 },
  btnLabel: { color: '#fff', fontSize: 16 },
  ghost: {
    height: 50,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  ghostInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  headerCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: colors.primary,
  },
  track: { width: 46, height: 27, borderRadius: 9999, padding: 3, justifyContent: 'center' },
  knob: {
    width: 21,
    height: 21,
    borderRadius: 11,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  chip: {
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  chipOn: { borderColor: colors.mint, backgroundColor: 'rgba(47,177,131,0.14)' },
  chipOff: { borderColor: 'rgba(120,150,148,0.28)', backgroundColor: 'rgba(255,255,255,0.5)' },
  consent: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  fieldLabel: { color: colors.textMid, fontSize: 13 },
  input: {
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    color: colors.text,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  selectRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(10,63,65,0.35)' },
  selectSheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22,
    paddingHorizontal: 18, paddingTop: 10, paddingBottom: 28,
    shadowColor: '#0A3F41', shadowOpacity: 0.18, shadowRadius: 20, shadowOffset: { width: 0, height: -6 }, elevation: 12,
  },
  selectHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 12 },
  selectOption: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 13, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.lineSoft,
  },
  sliderHit: { height: 34, justifyContent: 'center' },
  sliderTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(120,150,148,0.22)', overflow: 'hidden' },
  sliderFill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  sliderThumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#fff',
    borderWidth: 3,
    borderColor: colors.primary,
    top: 6,
    shadowColor: '#079FA0',
    shadowOpacity: 0.4,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  stepPill: {
    backgroundColor: colors.chip,
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 9999,
  },
});
