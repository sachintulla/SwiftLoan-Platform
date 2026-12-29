'use client';
// The four switches and the four rules. They are ordinary Timings settings: saved with PUT /api/admin/timings
// { changes: { key: value } } (the same request the Timings page sends), then the summary is read again.
// Only a super admin can change them; everyone else sees them read-only.
import React, { useState } from 'react';
import { apiFetch, ApiError } from '@/lib/api';
import { Callout, ConfirmDialog } from '@/components/ui';
import { inr, num } from '@/lib/format';
import {
  RULES, SWITCHES, isSuperAdmin, liveLines, ruleErrorsFromServer, rulesSave, switchConfirm, switchNotices, switchSaveBody,
  type RuleField, type Summary, type SwitchDef,
} from '@/lib/cardReferrals';
import { NoticeLine, type Notice } from './parts';

const draftOf = (s: Summary): Record<RuleField, string> => ({
  rewardPerFriend: String(s.rules.rewardPerFriend), friendsPerPayout: String(s.rules.friendsPerPayout),
  friendDays: String(s.rules.friendDays), codeEntryDays: String(s.rules.codeEntryDays),
});

export default function SwitchesPanel({ summary, role, reload }: { summary: Summary; role: string | null | undefined; reload: () => Promise<unknown> }) {
  const canEdit = isSuperAdmin(role);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [asking, setAsking] = useState<{ def: SwitchDef; to: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<RuleField, string>>(() => draftOf(summary));
  const [ruleErrors, setRuleErrors] = useState<Partial<Record<RuleField, string>>>({});
  const s = summary.switches;

  async function save(changes: Record<string, unknown>, okText: string): Promise<Record<string, string> | 'ok' | 'failed'> {
    setBusy(true); setNotice(null);
    try {
      await apiFetch('/api/admin/timings', { method: 'PUT', body: JSON.stringify({ changes }) });
      await reload();
      setNotice({ ok: true, text: okText });
      return 'ok';
    } catch (e) {
      const errs = e instanceof ApiError ? (e.body as { errors?: Record<string, string> } | undefined)?.errors : undefined;
      if (errs && Object.keys(errs).length) { setNotice({ ok: false, text: 'Some values are not allowed. They are marked in red.' }); return errs; }
      setNotice({ ok: false, text: e instanceof Error && e.message ? e.message : 'Could not save. Try again.' });
      return 'failed';
    } finally { setBusy(false); }
  }

  async function confirmSwitch() {
    if (!asking) return;
    const { def, to } = asking;
    const out = await save(switchSaveBody(def.key, to).changes, `“${def.title}” is now ${to ? 'on' : 'off'}. The app and website pick it up within about a minute.`);
    // A switch has no per-field place to show an error: say the server's sentence.
    if (typeof out === 'object') setNotice({ ok: false, text: Object.values(out)[0] });
    setAsking(null);
  }

  async function saveRules() {
    const { changes, errors } = rulesSave(summary.rules, draft);
    setRuleErrors(errors);
    if (Object.keys(errors).length) return;
    const n = Object.keys(changes).length;
    if (!n) { setEditing(false); return; }
    const out = await save(changes, `Saved ${n} rule${n === 1 ? '' : 's'}. A new reward amount applies to friends approved from now on.`);
    if (out === 'ok') setEditing(false);
    else if (typeof out === 'object') setRuleErrors(ruleErrorsFromServer(out));
  }

  return (
    <div className="cr-top">
      <section className="card card-pad cr-switches">
        <div className="row between" style={{ alignItems: 'baseline' }}>
          <h3 className="card-title">Switches</h3>
          {role !== undefined && !canEdit ? <span className="cr-readonly">Read-only</span> : null}
        </div>
        {switchNotices(s).map((n) => <Callout key={n.text} tone={n.tone}>{n.text}</Callout>)}
        {role !== undefined && !canEdit ? <p className="cr-note">Only a super admin can change these switches and rules.</p> : null}

        <div className="cr-switch-list">
          {SWITCHES.map((def) => {
            const on = s[def.field];
            return (
              <div key={def.key} className="cr-switch-row">
                <div style={{ minWidth: 0 }}>
                  <div className="cr-switch-title">{def.title}</div>
                  <div className="cr-switch-about">{def.about}</div>
                </div>
                <button
                  type="button" role="switch" aria-checked={on} aria-label={def.title} className={`cr-switch${on ? ' on' : ''}`}
                  disabled={!canEdit || busy} title={canEdit ? (on ? 'Click to switch off' : 'Click to switch on') : 'Only a super admin can change this'}
                  onClick={() => setAsking({ def, to: !on })}
                >
                  <span className="cr-switch-knob" /><span className="cr-switch-word">{on ? 'On' : 'Off'}</span>
                </button>
              </div>
            );
          })}
        </div>

        <div className="cr-live">
          <div className="cr-live-head">What customers get right now</div>
          <div className="cr-live-grid">
            {liveLines(s).map((l) => (
              <div key={l.label} className="cr-live-item">
                <span className={`cr-dot ${l.on ? 'on' : 'off'}`} aria-hidden />
                <span><b>{l.label}:</b> {l.text}</span>
              </div>
            ))}
          </div>
        </div>
        <NoticeLine notice={notice} />
      </section>

      <section className="card card-pad cr-rules">
        <div className="row between" style={{ alignItems: 'center' }}>
          <h3 className="card-title">Rules</h3>
          {canEdit && !editing ? (
            <button type="button" className="btn cr-btn-sm" disabled={busy} onClick={() => { setDraft(draftOf(summary)); setRuleErrors({}); setEditing(true); }}>Edit</button>
          ) : null}
        </div>
        <div className="cr-rule-list">
          {RULES.map((r) => (
            <div key={r.key} className="cr-rule">
              <label className="cr-rule-label" htmlFor={`cr-rule-${r.field}`}>{r.label}</label>
              {editing ? (
                <div className="cr-rule-edit">
                  <input
                    id={`cr-rule-${r.field}`} className={`input cr-rule-input${ruleErrors[r.field] ? ' bad' : ''}`} inputMode="numeric" value={draft[r.field]} disabled={busy}
                    onChange={(e) => { setDraft((d) => ({ ...d, [r.field]: e.target.value })); setRuleErrors((x) => { const n = { ...x }; delete n[r.field]; return n; }); }}
                  />
                  <span className="cr-rule-unit">{r.unit}</span>
                </div>
              ) : (
                <div className="cr-rule-value" id={`cr-rule-${r.field}`}>{r.money ? inr(summary.rules[r.field]) : <>{num(summary.rules[r.field])} <span className="cr-rule-unit">{r.unit}</span></>}</div>
              )}
              {editing && ruleErrors[r.field] ? <p className="cr-err" role="alert">{ruleErrors[r.field]}</p> : null}
            </div>
          ))}
        </div>
        <p className="cr-note">
          One payout is {inr(summary.rules.rewardPerFriend * summary.rules.friendsPerPayout)}: {inr(summary.rules.rewardPerFriend)} for each of {num(summary.rules.friendsPerPayout)} friends who get the card.
        </p>
        {editing ? (
          <div className="row" style={{ gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
            <button type="button" className="btn" disabled={busy} onClick={() => { setEditing(false); setRuleErrors({}); }}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveRules()}>{busy ? 'Saving…' : 'Save rules'}</button>
          </div>
        ) : null}
      </section>

      {asking ? (() => {
        const c = switchConfirm(asking.def, asking.to);
        // Switching something off for customers, or pausing payouts, is the "red" direction.
        const red = asking.def.field === 'payoutsPaused' ? asking.to : !asking.to;
        return (
          <ConfirmDialog title={c.title} message={c.message} confirmLabel={c.confirmLabel} tone={red ? 'red' : 'brand'} busy={busy}
            onCancel={() => { if (!busy) setAsking(null); }} onConfirm={() => void confirmSwitch()} />
        );
      })() : null}
    </div>
  );
}
