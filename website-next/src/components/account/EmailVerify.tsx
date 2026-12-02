'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { TextInput } from '@/components/apply/primitives';
import { confirmEmailVerification, requestEmailVerification } from '@/lib/applyApi';
import { cleanCodeInput, isEmailCode, isVerifiedEmail, looksLikeEmail, resendSecondsLeft } from '@/lib/emailVerify';
import { useCopy } from '@/lib/i18n';
import { accountCopy } from '@/i18n/account';

/**
 * Optional "verify my email" step, shown under the profile's email.
 * `email` is what is on screen right now (the field while editing, the saved address otherwise):
 * a verified badge only when it IS the account's verified address, a Verify link for anything else.
 * Never blocks saving or anything else on the page.
 */
export function EmailVerify({
  email,
  savedEmail,
  savedVerified,
  onSent,
  onVerified,
}: {
  email: string;
  savedEmail: unknown;
  savedVerified: unknown;
  /** The server saved this address on the account (unverified) and sent the code to it. */
  onSent?: (email: string) => void;
  onVerified: (email: string) => void;
}) {
  const t = useCopy(accountCopy);
  const typed = email.trim();
  // The address the open panel is for; null = panel closed.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Verified a moment ago, before the refreshed account has arrived.
  const [justVerified, setJustVerified] = useState<string | null>(null);

  const verified =
    isVerifiedEmail(typed, savedEmail, savedVerified) || (!!justVerified && justVerified.toLowerCase() === typed.toLowerCase());
  const wait = resendSecondsLeft(sentAt, now);

  // Tick once a second only while the "send a new code" wait is running.
  useEffect(() => {
    if (sentAt == null || resendSecondsLeft(sentAt, Date.now()) === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sentAt, wait]);

  // The field was changed to another address: the code on its way belongs to the old one.
  useEffect(() => {
    if (sentTo && sentTo.toLowerCase() !== typed.toLowerCase()) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  function close() {
    setSentTo(null);
    setSentAt(null);
    setCode('');
    setError(null);
  }

  const message = (e: unknown) =>
    e instanceof Error && typeof (e as { status?: number }).status === 'number' && e.message && e.message !== 'Request failed'
      ? e.message // the server's own sentence, as received
      : t.emailVerifyFailed;

  const send = async () => {
    if (sending || !looksLikeEmail(typed)) return;
    setSending(true);
    setError(null);
    try {
      const res = await requestEmailVerification(typed);
      const to = (res?.email || typed).trim();
      if (res?.alreadyVerified) {
        close();
        setJustVerified(to);
        onVerified(to);
        return;
      }
      setSentTo(to);
      setSentAt(Date.now());
      setNow(Date.now());
      setCode('');
      onSent?.(to);
    } catch (e) {
      setError(message(e));
    } finally {
      setSending(false);
    }
  };

  const confirm = async () => {
    if (confirming) return;
    if (!isEmailCode(code)) {
      setError(t.emailCodeBad);
      return;
    }
    setConfirming(true);
    setError(null);
    try {
      const res = await confirmEmailVerification(code);
      const to = (res?.email || sentTo || typed).trim();
      close();
      setJustVerified(to);
      toast.success(t.emailVerifiedToast);
      onVerified(to);
    } catch (e) {
      setError(message(e));
    } finally {
      setConfirming(false);
    }
  };

  if (verified) {
    return (
      <div className="flex justify-end">
        <span className="bg-success-soft text-success rounded-full px-2.5 py-0.5 text-xs font-bold">✓ {t.emailVerified}</span>
      </div>
    );
  }
  if (!looksLikeEmail(typed)) return null;

  return (
    <div className="flex flex-col gap-2">
      {!sentTo && (
        <div className="flex items-start justify-between gap-3">
          <p className="text-muted-foreground text-xs">{t.emailVerifyHint}</p>
          <button type="button" onClick={send} disabled={sending} aria-busy={sending} className="text-primary shrink-0 text-xs font-bold">
            {sending ? t.emailVerifySending : t.emailVerify}
          </button>
        </div>
      )}
      {sentTo && (
        <div className="border-border flex flex-col gap-2.5 rounded-xl border p-3">
          <p className="text-sm">{t.emailCodeSent(sentTo)}</p>
          {/* Not the sign-in OTP: no one-time-code autocomplete and no data-voice-otp, so the voice
              assistant's sign-in code tool never picks this box up. */}
          <TextInput
            value={code}
            onChange={(e) => {
              setCode(cleanCodeInput(e.target.value));
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirm();
            }}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            autoComplete="off"
            name="email-code"
            aria-label={t.emailCodeLabel}
            placeholder={t.emailCodeLabel}
            autoFocus
          />
          {error && (
            <p className="text-danger text-xs font-semibold" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              type="button"
              onClick={confirm}
              disabled={confirming}
              aria-busy={confirming}
              className="bg-brand-gradient text-primary-foreground rounded-full px-5 py-2 text-sm font-bold"
            >
              {confirming ? t.emailCodeConfirming : t.emailCodeConfirm}
            </button>
            <button
              type="button"
              onClick={send}
              disabled={wait > 0 || sending}
              className={`text-xs font-bold ${wait > 0 || sending ? 'text-muted-foreground' : 'text-primary'}`}
            >
              {sending ? t.emailVerifySending : wait > 0 ? t.emailCodeResendIn(wait) : t.emailCodeResend}
            </button>
            <button type="button" onClick={close} className="text-muted-foreground ml-auto text-xs font-bold">
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      {!sentTo && error && (
        <p className="text-danger text-xs font-semibold" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
