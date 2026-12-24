// RN replacement for @ello/agent-sdk's security/sensitive.ts. The web version
// sniffs DOM attributes (type=password, autocomplete, name/id/aria-label); RN
// has no DOM, but Field already forwards real TextInput signals
// (secureTextEntry/textContentType/autoComplete), which are more reliable than
// the web version's string-sniffing ever was.
// pin(?!\s*code)\b: a postal PIN code ("Pin code", "Pincode") isn't a secret —
// only bare "PIN" (an ATM/card/UPI PIN) should refuse.
//
// OTP is deliberately NOT in this list — per product decision, the agent may
// enter the OTP itself when the user speaks it. OTP delivery is real (Vox),
// so this is a genuine trade-off (the code briefly enters the conversation
// transcript/voice pipeline) accepted for convenience — revisit if that
// changes. Everything else that IS a real credential (password, card PIN,
// CVV, PAN, Aadhaar, card number, bank account number) still refuses.
const SENSITIVE_LABEL_RE = /pin(?!\s*code)\b|cvv|cvc|password|passcode|pan\b|aadhaar|card.?number|account.?number/i;

/**
 * Labels that merely *mention* a sensitive document while asking for something
 * harmless. "Full name (as per PAN)" is a name field, not a PAN number — but a
 * bare /pan\b/ match flagged it, so the agent refused to type the user's own name.
 */
// नाम (Hindi) and పేరు (Telugu) are "name" too — \b is ASCII-only in JS, so they are matched
// without it. Without these, the app-language Hindi/Telugu "Full name (as per PAN)" label
// was flagged as a PAN field and the agent refused to type the user's name.
const NOT_ACTUALLY_SECRET_RE = /\b(name|holder|as per)\b|नाम|పేరు/i;

export interface SensitiveFieldProps {
  secureTextEntry?: boolean;
  textContentType?: string;
  autoComplete?: string;
}

export function isSensitiveField(label: string, props: SensitiveFieldProps): boolean {
  // Explicit platform signals are authoritative and always win.
  if (props.secureTextEntry) return true;
  // oneTimeCode/sms-otp deliberately excluded — see SENSITIVE_LABEL_RE's
  // comment: the agent is allowed to enter the OTP itself in this app.
  if (props.textContentType && /password/i.test(props.textContentType)) return true;
  if (props.autoComplete && /password/i.test(props.autoComplete)) return true;
  // A field asking for a NAME is never the secret itself.
  if (NOT_ACTUALLY_SECRET_RE.test(label)) return false;
  return SENSITIVE_LABEL_RE.test(label);
}

// Same refusal-result shape as the web SDK's FillResult, for parity.
export interface FillResult {
  ok: boolean;
  refused?: true;
  reason?: 'sensitive_field' | 'not_found' | 'not_fillable';
}
