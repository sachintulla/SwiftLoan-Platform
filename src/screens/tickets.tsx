import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Screen, AppHeader } from '../components/Frame';
import Icon from '../components/Icon';
import { Chips, Field, PrimaryButton } from '../components/Controls';
import { Loading } from '../components/common/Loading';
import { ErrorState } from '../components/common/ErrorState';
import { Empty } from '../components/common/Empty';
import { colors, font } from '../theme/tokens';
import { useStore, useT } from '../state/store';
import { api, ApiError, isAuthed, SupportTicket, TicketCategory, TICKET_CATEGORIES } from '../api/client';
import { serverErrorText } from '../utils/serverErrors';
import { looksLikeEmail } from '../utils/emailVerify';
import { requestContextRefresh, setScreenHint } from '../voice/actionRegistry';

/**
 * Support tickets: raise a ticket, see your own tickets with their status, read our team's replies and
 * answer them. Opened from Profile → Help & Support (and Help → Past tickets). Uses the same server
 * endpoints as the website's /account/support, so a ticket shows in Admin → Support and is answered there.
 */

const SUBJECT_MIN = 3;
const SUBJECT_MAX = 200;
const BODY_MIN = 10; // same as the website
const BODY_MAX = 5000;
const MESSAGE_MAX = 2000; // server MESSAGE_MAX

const CATEGORY_KEY: Record<TicketCategory, string> = {
  application: 'tkCatApplication', repayments: 'tkCatRepayments', documents: 'tkCatDocuments',
  disbursement: 'tkCatDisbursement', fees: 'tkCatFees', privacy: 'tkCatPrivacy', other: 'tkCatOther',
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDateTime = (iso: string) =>
  `${fmtDate(iso)}, ${new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;

/** Tells the voice agent what this screen shows: the views are child components, whose text it cannot read by itself. */
function useAgentTickets(facts: Record<string, unknown> | null) {
  const key = JSON.stringify(facts);
  useEffect(() => {
    setScreenHint('tickets', JSON.parse(key));
    requestContextRefresh();
    return () => setScreenHint('tickets', null);
  }, [key]);
}
const REPLY_MAX = 400;
const agentTicket = (tk: SupportTicket) => ({
  ref: tk.ref, subject: tk.subject, status: tk.status.replace('_', ' '), raised_on: fmtDate(tk.createdAt),
  latest_reply_from_support: lastTeamReply(tk).slice(0, REPLY_MAX) || null,
});

type View_ =
  | { kind: 'list'; linkNotFound?: boolean }
  | { kind: 'new' }
  | { kind: 'detail'; id: string; justRaised?: boolean; fromLink?: boolean };

export default function Tickets() {
  const t = useT();
  const { state, set, back } = useStore();
  const [view, setView] = useState<View_>(
    state.ticketsOpenId
      ? { kind: 'detail', id: state.ticketsOpenId, fromLink: true }
      : { kind: state.ticketsStart === 'new' ? 'new' : 'list' },
  );
  // The start view is a one-time instruction from the button that opened this screen.
  useEffect(() => { if (state.ticketsStart !== 'list') set({ ticketsStart: 'list' }); }, [state.ticketsStart, set]);
  // So is the ticket to open: the link in one of our emails names it. It can also arrive while this screen is
  // already showing (the customer taps the email link with the app open on their tickets).
  useEffect(() => {
    if (!state.ticketsOpenId) return;
    setView({ kind: 'detail', id: state.ticketsOpenId, fromLink: true });
    set({ ticketsOpenId: null });
  }, [state.ticketsOpenId, set]);

  const title = view.kind === 'new' ? t.newTicketTitle : t.ticketsTitle;
  const onBack = view.kind === 'list' ? back : () => setView({ kind: 'list' });

  if (!isAuthed()) {
    return (
      <Screen scroll padded>
        <AppHeader title={title} onBack={back} />
        <Empty icon="support_agent" title={t.ticketsTitle} message={t.tkLogin} />
      </Screen>
    );
  }

  return (
    <Screen scroll padded>
      <AppHeader title={title} onBack={onBack} />
      {view.kind === 'list' && (
        <TicketList linkNotFound={!!view.linkNotFound} onNew={() => setView({ kind: 'new' })} onOpen={id => setView({ kind: 'detail', id })} />
      )}
      {view.kind === 'new' && <NewTicket onRaised={id => setView({ kind: 'detail', id, justRaised: true })} />}
      {view.kind === 'detail' && (
        // A linked ticket that is not on this account (the email went to someone signed in as another number):
        // show their own tickets with a note, not an error with nothing to do.
        <TicketDetail id={view.id} justRaised={!!view.justRaised}
          onMissing={view.fromLink ? () => setView({ kind: 'list', linkNotFound: true }) : undefined} />
      )}
    </Screen>
  );
}

function TicketList({ onNew, onOpen, linkNotFound }: { onNew: () => void; onOpen: (id: string) => void; linkNotFound?: boolean }) {
  const t = useT();
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    setTickets(null);
    api.listTickets().then(r => setTickets(r.tickets ?? [])).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  useAgentTickets(tickets ? { ticket_view: 'list', ticket_count: tickets.length, tickets: tickets.slice(0, 5).map(agentTicket) } : null);

  return (
    <View>
      {linkNotFound ? (
        <View style={styles.notice}>
          <Icon name="info" size={18} color={colors.textMid} />
          <Text style={[font(500), styles.noticeText]}>{t.tkLinkNotFound}</Text>
        </View>
      ) : null}
      <PrimaryButton label={t.raiseTicket} icon="add" onPress={onNew} style={{ marginTop: 4 }} />
      <Text style={[font(800), styles.sectionTitle]}>{t.tkYourTickets}</Text>
      {failed ? (
        <ErrorState message={t.tkLoadError} onRetry={load} />
      ) : tickets === null ? (
        <Loading label={t.tkLoading} />
      ) : tickets.length === 0 ? (
        <Empty icon="confirmation_number" title={t.tkNoTickets} message={t.tkNoTicketsSub} />
      ) : (
        tickets.map(tk => (
          <Pressable key={tk.id} style={styles.card} onPress={() => onOpen(tk.id)} accessibilityLabel={tk.subject}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={[font(700), { fontSize: 14.5, color: colors.text }]} numberOfLines={2}>{tk.subject}</Text>
                <Text style={[font(500), styles.meta]}>{tk.ref} · {t.tkRaised.replace('{d}', fmtDate(tk.createdAt))}</Text>
              </View>
              <StatusPill status={tk.status} />
            </View>
            {lastTeamReply(tk) ? (
              <Text style={[font(400), styles.preview]} numberOfLines={2}>
                <Text style={font(700)}>{t.tkTeam}: </Text>{lastTeamReply(tk)}
              </Text>
            ) : null}
          </Pressable>
        ))
      )}
    </View>
  );
}

const lastTeamReply = (tk: SupportTicket) => [...(tk.messages ?? [])].reverse().find(m => m.author === 'team')?.body ?? '';

function NewTicket({ onRaised }: { onRaised: (id: string) => void }) {
  const t = useT();
  const { state } = useStore();
  const [category, setCategory] = useState<TicketCategory | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [email, setEmail] = useState((state.pdEmail || '').trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailOk = !email.trim() || looksLikeEmail(email.trim());
  const ready = !!category && subject.trim().length >= SUBJECT_MIN && body.trim().length >= BODY_MIN && emailOk && !busy;

  const submit = async () => {
    if (!ready || !category) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.raiseTicket({ category, subject: subject.trim(), body: body.trim(), email: email.trim() || undefined });
      onRaised(r.ticket.id);
    } catch (e) {
      setError(serverErrorText(e, t.tkErrSubmit, t, state.lang ?? 'en'));
      setBusy(false);
    }
  };

  useAgentTickets({
    ticket_view: 'new ticket form',
    missing_required_fields: [
      ...(category ? [] : [t.tkTopic]),
      ...(subject.trim().length >= SUBJECT_MIN ? [] : [t.tkSubject]),
      ...(body.trim().length >= BODY_MIN ? [] : [t.tkBody]),
    ],
    ...(error ? { form_error: error } : {}),
  });

  const bodyLen = body.trim().length;
  return (
    <View>
      <Text style={[font(700), styles.label]}>{t.tkTopic}</Text>
      <Chips
        group="Topic"
        options={TICKET_CATEGORIES.map(c => ({ value: c, label: t[CATEGORY_KEY[c]] }))}
        value={category}
        onChange={v => setCategory(v as TicketCategory)}
        style={{ marginTop: 8 }}
      />
      {/* Field's own `style` goes to its text box, so the spacing sits on a wrapper (label included). */}
      <View style={styles.fieldGapFirst}>
        <Field label={t.tkSubject} required value={subject} onChangeText={setSubject} placeholder={t.tkSubjectPh}
          maxLength={SUBJECT_MAX} />
      </View>
      <View style={styles.fieldGap}>
        <Field label={t.tkBody} required value={body} onChangeText={setBody} placeholder={t.tkBodyPh}
          multiline maxLength={BODY_MAX} textAlignVertical="top" style={styles.multiline}
          hint={bodyLen > 0 && bodyLen < BODY_MIN ? t.tkBodyMin.replace('{n}', String(BODY_MIN)) : undefined} />
      </View>
      <View style={styles.fieldGap}>
        <Field label={t.tkEmail} value={email} onChangeText={setEmail} placeholder={t.tkEmailPh}
          keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254}
          hint={emailOk ? t.tkEmailHint : t.tkErrEmail} />
      </View>
      {error ? <Text style={[font(600), styles.error]}>{error}</Text> : null}
      <PrimaryButton label={busy ? t.tkSubmitting : t.tkSubmit} icon="send" onPress={submit} disabled={!ready} style={{ marginTop: 18 }} />
    </View>
  );
}

function TicketDetail({ id, justRaised, onMissing }: { id: string; justRaised: boolean; onMissing?: () => void }) {
  const t = useT();
  const { state } = useStore();
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [failed, setFailed] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    api.getTicket(id).then(r => setTicket(r.ticket)).catch((e) => {
      if (onMissing && e instanceof ApiError && e.status === 404) onMissing();
      else setFailed(true);
    });
    // onMissing is a fresh closure each render; the ticket id is what decides a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(load, [load]);

  const send = async () => {
    const text = reply.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await api.addTicketMessage(id, text);
      setTicket(r.ticket);
      setReply('');
    } catch (e) {
      setError(serverErrorText(e, t.tkErrSend, t, state.lang ?? 'en'));
    } finally {
      setSending(false);
    }
  };

  useAgentTickets(ticket ? { ticket_view: 'one ticket', ...(justRaised ? { just_raised: true } : {}), ticket: agentTicket(ticket) } : null);

  if (failed) return <ErrorState message={t.tkLoadOneError} onRetry={load} />;
  if (!ticket) return <Loading label={t.tkLoading} />;

  const category = (TICKET_CATEGORIES as readonly string[]).includes(ticket.category)
    ? t[CATEGORY_KEY[ticket.category as TicketCategory]] : '';
  return (
    <View>
      {justRaised ? (
        <View style={styles.success}>
          <Icon name="check_circle" size={22} color={colors.greenDeep} />
          <View style={{ flex: 1 }}>
            <Text style={[font(700), { fontSize: 14, color: colors.greenDeep }]}>{t.tkCreatedTitle}</Text>
            <Text style={[font(400), { fontSize: 12.5, lineHeight: 18, color: colors.textMid, marginTop: 2 }]}>
              {t.tkCreatedBody.replace('{ref}', ticket.ref)}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <Text style={[font(800), { flex: 1, fontSize: 16, color: colors.text }]}>{ticket.subject}</Text>
          <StatusPill status={ticket.status} />
        </View>
        <Text style={[font(500), styles.meta]}>
          {ticket.ref}{category ? ` · ${category}` : ''} · {t.tkRaised.replace('{d}', fmtDate(ticket.createdAt))}
        </Text>
        {ticket.contactEmail ? (
          <Text style={[font(400), styles.meta]}>{t.tkEmailedTo.replace('{email}', ticket.contactEmail)}</Text>
        ) : null}
      </View>

      {ticket.body ? <Bubble mine author={t.tkYou} body={ticket.body} at={ticket.createdAt} /> : null}
      {ticket.messages.map(m => (
        <Bubble key={m.id} mine={m.author === 'customer'} author={m.author === 'customer' ? t.tkYou : t.tkTeam} body={m.body} at={m.createdAt} />
      ))}

      <View style={styles.replyGap}>
        <Field label={t.tkReplyLabel} value={reply} onChangeText={setReply} placeholder={t.tkReplyPh}
          multiline maxLength={MESSAGE_MAX} textAlignVertical="top" style={styles.multilineSmall}
          hint={ticket.status === 'resolved' ? t.tkReopenNote : undefined} />
      </View>
      {error ? <Text style={[font(600), styles.error]}>{error}</Text> : null}
      <PrimaryButton label={sending ? t.tkSending : t.tkSend} icon="send" onPress={send} disabled={!reply.trim() || sending} style={{ marginTop: 12 }} />
    </View>
  );
}

function Bubble({ mine, author, body, at }: { mine: boolean; author: string; body: string; at: string }) {
  return (
    <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTeam]}>
      <Text style={[font(700), { fontSize: 12, color: mine ? colors.primary : colors.blue }]}>{author}</Text>
      <Text style={[font(400), { fontSize: 13.5, lineHeight: 20, color: colors.text, marginTop: 4 }]}>{body}</Text>
      <Text style={[font(500), { fontSize: 11, color: colors.muted, marginTop: 6 }]}>{fmtDateTime(at)}</Text>
    </View>
  );
}

// Waiting for us = amber, being worked on = blue, done = green (the admin's status colours).
const STATUS_STYLE: Record<SupportTicket['status'], { bg: string; fg: string; key: string }> = {
  open: { bg: 'rgba(245,166,36,0.14)', fg: colors.amberDeep, key: 'tkStatusOpen' },
  in_progress: { bg: 'rgba(44,110,143,0.12)', fg: colors.blue, key: 'tkStatusInProgress' },
  resolved: { bg: 'rgba(47,177,131,0.14)', fg: colors.greenDeep, key: 'tkStatusResolved' },
};

function StatusPill({ status }: { status: SupportTicket['status'] }) {
  const t = useT();
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.open;
  return (
    <View style={[styles.pill, { backgroundColor: s.bg }]}>
      <Text style={[font(700), { fontSize: 11, color: s.fg }]}>{t[s.key]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 15.5, color: colors.text, marginTop: 24, marginBottom: 4 },
  notice: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: 'rgba(10,63,65,0.06)',
    borderRadius: 12, padding: 12, marginTop: 4, marginBottom: 10,
  },
  noticeText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMid },
  label: { fontSize: 13, color: colors.text },
  fieldGapFirst: { marginTop: 18 },
  fieldGap: { marginTop: 14 },
  replyGap: { marginTop: 20 },
  multiline: { minHeight: 110, paddingTop: 12 },
  multilineSmall: { minHeight: 80, paddingTop: 12 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: colors.lineSoft, padding: 14, marginTop: 12 },
  meta: { fontSize: 12, color: colors.textSoft, marginTop: 4 },
  preview: { fontSize: 12.5, lineHeight: 18, color: colors.textMid, marginTop: 10 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  error: { fontSize: 12.5, color: colors.redDeep, marginTop: 12 },
  success: {
    flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: 'rgba(47,177,131,0.10)',
    borderRadius: 14, padding: 14, marginTop: 4,
  },
  bubble: { borderRadius: 14, padding: 12, marginTop: 10, maxWidth: '92%' },
  bubbleMine: { alignSelf: 'flex-end', backgroundColor: 'rgba(7,159,160,0.08)' },
  bubbleTeam: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: colors.lineSoft },
});
