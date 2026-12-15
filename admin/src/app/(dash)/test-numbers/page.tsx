'use client';
import React, { useEffect, useState } from 'react';
import useSWR from 'swr';
import { swrFetcher, apiFetch, ApiError, getAdmin } from '@/lib/api';
import { Card, Callout, ConfirmDialog, Empty, TableSkeleton } from '@/components/ui';
import { timeAgo } from '@/lib/format';

/* Phone numbers that may sign in to the app with ONE shared test code (set on the server as TEST_LOGIN_OTP).
 * The code works for these numbers only; it is never shown here. Only super admins can change the list. */

interface TestNumber {
  id: string; phone: string; label: string | null; active: boolean;
  createdBy: string | null; createdAt: string; lastLoginAt: string | null;
  keepOffers: boolean; savedOffersCount: number | null; savedOffersAt: string | null;
  sandbox: boolean; profileName: string | null; profileMaskedPan: string | null; profileSource: string | null; profileAt: string | null;
}

const EMPTY_PROFILE = { pan: '', firstName: '', lastName: '', dob: '', gender: '', addressLine1: '', addressLine2: '', city: '', state: '', pincode: '', employment: '', monthlyIncome: '' };
type ProfileForm = typeof EMPTY_PROFILE;

/** Set up a number's review profile: copy an existing customer's details by mobile number, or type them. */
function ProfileEditor({ n, busy, onSave, onClear, onClose }: {
  n: TestNumber; busy: boolean;
  onSave: (body: Record<string, unknown>) => void; onClear: () => void; onClose: () => void;
}) {
  const [mode, setMode] = useState<'copy' | 'type'>('copy');
  const [fromPhone, setFromPhone] = useState('');
  const [f, setF] = useState<ProfileForm>(EMPTY_PROFILE);
  const set = (k: keyof ProfileForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const field = (k: keyof ProfileForm, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
      <span className="muted">{label}</span>
      <input className="input" value={f[k]} onChange={set(k)} autoComplete="off" {...extra} />
    </label>
  );
  const typedBody = () => Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== ''));
  const canSave = mode === 'copy' ? fromPhone.replace(/\D/g, '').length >= 10 : !!(f.pan.trim() && f.firstName.trim() && f.dob.trim());
  return (
    <Card title={`Review profile for ${n.phone}`}>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
        When this number signs in, these details are filled into its account. Tapping Apply then skips the PAN step and opens Basic details with the PAN masked. The PAN is stored encrypted and is never shown again.
      </p>
      {n.profileAt ? <Callout tone="blue" icon="✓">Saved: {n.profileName || 'no name'} · PAN {n.profileMaskedPan} · {n.profileSource}. Saving again replaces it.</Callout> : null}
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <button type="button" className={`btn${mode === 'copy' ? ' btn-primary' : ''}`} onClick={() => setMode('copy')}>Copy from a customer</button>
        <button type="button" className={`btn${mode === 'type' ? ' btn-primary' : ''}`} onClick={() => setMode('type')}>Type the details</button>
      </div>
      {mode === 'copy' ? (
        <label style={{ display: 'grid', gap: 4, fontSize: 12, maxWidth: 320 }}>
          <span className="muted">Customer's mobile number (their PAN and details are copied on the server)</span>
          <input className="input" inputMode="numeric" value={fromPhone} onChange={(e) => setFromPhone(e.target.value)} placeholder="10-digit mobile number" autoComplete="off" />
        </label>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
          {field('pan', 'PAN', { maxLength: 10, style: { textTransform: 'uppercase' } })}
          {field('firstName', 'First name')}
          {field('lastName', 'Last name')}
          {field('dob', 'Date of birth', { type: 'date' })}
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            <span className="muted">Gender</span>
            <select className="input" value={f.gender} onChange={set('gender')}><option value="">Not set</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select>
          </label>
          {field('addressLine1', 'Address line 1')}
          {field('addressLine2', 'Address line 2')}
          {field('city', 'City')}
          {field('state', 'State')}
          {field('pincode', 'PIN code', { inputMode: 'numeric', maxLength: 6 })}
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            <span className="muted">Employment</span>
            <select className="input" value={f.employment} onChange={set('employment')}>
              <option value="">Not set</option><option value="salaried">Salaried</option><option value="self_employed">Self-employed</option>
              <option value="business_owner">Business owner</option><option value="student">Student</option><option value="retired">Retired</option>
            </select>
          </label>
          {field('monthlyIncome', 'Monthly income (₹)', { inputMode: 'numeric' })}
        </div>
      )}
      <div className="row" style={{ gap: 8, marginTop: 14 }}>
        <button type="button" className="btn btn-primary" disabled={busy || !canSave} onClick={() => onSave(mode === 'copy' ? { fromPhone } : typedBody())}>Save profile</button>
        {n.profileAt ? <button type="button" className="btn" disabled={busy} onClick={onClear}>Clear profile</button> : null}
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
      </div>
    </Card>
  );
}

export default function TestNumbersPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/admin/test-numbers', swrFetcher);
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'red' | 'blue'; text: string } | null>(null);
  const [removing, setRemoving] = useState<TestNumber | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Read after mount (not during render) so the server and first client render agree. The API still enforces it.
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => { setCanEdit(getAdmin()?.role === 'super_admin'); }, []);

  const payload = data?.data as { otpConfigured?: boolean; numbers?: TestNumber[] } | undefined;
  const numbers = payload?.numbers ?? [];
  const forbidden = error instanceof ApiError && error.status === 403;
  const editing = numbers.find((n) => n.id === editingId) ?? null;

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true); setMsg(null);
    try {
      await fn();
      await mutate();
      if (ok) setMsg({ tone: 'blue', text: ok });
    } catch (e) {
      setMsg({ tone: 'red', text: e instanceof Error ? e.message : 'Something went wrong' });
    } finally { setBusy(false); }
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await apiFetch('/api/admin/test-numbers', { method: 'POST', body: JSON.stringify({ phone, label: label || undefined }) });
      setPhone(''); setLabel('');
    }, 'Number added. It can sign in with the test code right away.');
  };

  if (forbidden) {
    return (
      <div className="page">
        <h1 className="page-title">Test numbers</h1>
        <Card><Empty label="Only super admins can open this page." /></Card>
      </div>
    );
  }

  return (
    <div className="page">
      <h1 className="page-title">Test numbers</h1>
      <p className="page-sub">Numbers that can sign in to the app with the shared test code. Use them to try the production build; the code works for these numbers only.</p>

      {payload && !payload.otpConfigured ? (
        <Callout tone="amber" icon="⚠">The test code is not set on this server (<span className="mono">TEST_LOGIN_OTP</span>), so these numbers cannot sign in yet. Numbers can still be listed.</Callout>
      ) : null}
      <Callout tone="grey" icon="ℹ">A number runs the real flow (real PAN checks and lender calls) unless <b>Sample data only</b> is on for it: then it sees sample offers, nothing is sent to a lender and it gets no follow-up messages or calls. Use that, with a review profile, for app store review. <b>Keep first real offers</b> asks the lender once for a number and shows those same offers on every later check, so the person is not checked again each time. The test code is held by the server and is not shown here.</Callout>
      {msg ? <Callout tone={msg.tone} icon={msg.tone === 'red' ? '⚠' : '✓'}>{msg.text}</Callout> : null}

      {!canEdit ? <Callout tone="grey" icon="ℹ">Only a super admin can add, switch off or remove numbers. You can see the list.</Callout> : null}

      {canEdit ? <Card title="Add a number">
        <form className="row wrap" style={{ gap: 10 }} onSubmit={add}>
          <input className="input" inputMode="numeric" placeholder="10-digit mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ width: 220 }} />
          <input className="input" placeholder="Who is it for? (optional)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} style={{ width: 260 }} />
          <button className="btn btn-primary" type="submit" disabled={busy || phone.trim().length < 10}>Add number</button>
        </form>
      </Card> : null}

      <Card title={`Listed numbers${numbers.length ? ` (${numbers.length})` : ''}`}>
        {isLoading ? <TableSkeleton rows={4} cols={8} /> : error ? (
          <div className="empty">Couldn’t load the list. <button className="btn" onClick={() => mutate()}>Retry</button></div>
        ) : numbers.length === 0 ? <Empty label="No test numbers yet. Add one above." /> : (
          <div className="table-wrap"><table className="data">
            <thead><tr><th>Number</th><th>For</th><th>Status</th><th>Sample data only</th><th>Keep first real offers</th><th>Review profile</th><th>Last signed in</th><th>Added</th>{canEdit ? <th /> : null}</tr></thead>
            <tbody>
              {numbers.map((n) => (
                <tr key={n.id}>
                  <td className="mono">{n.phone}</td>
                  <td>{n.label || <span className="muted">—</span>}</td>
                  <td>
                    <button
                      className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} disabled={busy || !canEdit}
                      onClick={() => run(() => apiFetch(`/api/admin/test-numbers/${n.id}`, { method: 'PATCH', body: JSON.stringify({ active: !n.active }) }))}
                      title={!canEdit ? (n.active ? 'On' : 'Off') : n.active ? 'Click to switch off' : 'Click to switch on'}
                    >{n.active ? 'On' : 'Off'}</button>
                  </td>
                  <td>
                    <button
                      className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} disabled={busy || !canEdit}
                      onClick={() => run(() => apiFetch(`/api/admin/test-numbers/${n.id}`, { method: 'PATCH', body: JSON.stringify({ sandbox: !n.sandbox }) }))}
                      title={n.sandbox ? 'Sample offers, no lender calls' : 'Real PAN checks and lender calls'}
                    >{n.sandbox ? 'On' : 'Off'}</button>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    <button
                      className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} disabled={busy || !canEdit}
                      onClick={() => run(() => apiFetch(`/api/admin/test-numbers/${n.id}`, { method: 'PATCH', body: JSON.stringify({ keepOffers: !n.keepOffers }) }))}
                      title={n.keepOffers ? 'The lender is asked once; later checks show the saved offers' : 'Every check asks the lender'}
                    >{n.keepOffers ? 'On' : 'Off'}</button>
                    {n.savedOffersAt ? (
                      <span style={{ marginLeft: 8 }}>
                        {n.savedOffersCount ?? 0} saved · <span className="muted" title={n.savedOffersAt}>{timeAgo(n.savedOffersAt)}</span>
                        {canEdit ? <button className="btn" style={{ padding: '3px 8px', fontSize: 11.5, marginLeft: 8 }} disabled={busy} onClick={() => run(() => apiFetch(`/api/admin/test-numbers/${n.id}/offers`, { method: 'DELETE' }), 'Saved offers forgotten. The next check asks the lender again.')}>Forget</button> : null}
                      </span>
                    ) : n.keepOffers ? <span className="muted" style={{ marginLeft: 8 }}>{n.sandbox ? 'not used while sample data is on' : 'none saved yet'}</span> : null}
                    {canEdit ? (
                      <button
                        className="btn" style={{ padding: '3px 8px', fontSize: 11.5, marginLeft: 8 }} disabled={busy}
                        title="For a number the lender will not make offers to: show a real customer's offers instead. Lender links are removed, so Apply stays in the app."
                        onClick={() => {
                          const from = window.prompt('Copy real offers from which customer? Enter their 10-digit mobile number. The lender links are removed, so Apply stays inside the app.');
                          if (from && from.trim()) void run(() => apiFetch(`/api/admin/test-numbers/${n.id}/offers/copy`, { method: 'POST', body: JSON.stringify({ fromPhone: from.trim() }) }), 'Offers copied. They show from the next check.');
                        }}
                      >Copy from a customer</button>
                    ) : null}
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {n.profileAt ? <span>{n.profileName || 'Saved'} · <span className="mono">{n.profileMaskedPan}</span></span> : <span className="muted">None</span>}
                    {canEdit ? <button className="btn" style={{ padding: '3px 8px', fontSize: 11.5, marginLeft: 8 }} disabled={busy} onClick={() => setEditingId(n.id)}>{n.profileAt ? 'Change' : 'Set up'}</button> : null}
                  </td>
                  <td className="muted" style={{ fontSize: 12 }} title={n.lastLoginAt ?? ''}>{n.lastLoginAt ? timeAgo(n.lastLoginAt) : 'Never'}</td>
                  <td className="muted" style={{ fontSize: 12 }} title={n.createdAt}>{timeAgo(n.createdAt)}{n.createdBy ? ` · ${n.createdBy}` : ''}</td>
                  {canEdit ? <td><button className="btn" style={{ padding: '4px 10px', fontSize: 11.5 }} disabled={busy} onClick={() => setRemoving(n)}>Remove</button></td> : null}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>

      {editing && canEdit ? (
        <ProfileEditor
          key={editing.id} n={editing} busy={busy} onClose={() => setEditingId(null)}
          onSave={(body) => void run(() => apiFetch(`/api/admin/test-numbers/${editing.id}/profile`, { method: 'PUT', body: JSON.stringify(body) }), 'Review profile saved. It is used from the next sign-in.')}
          onClear={() => void run(() => apiFetch(`/api/admin/test-numbers/${editing.id}/profile`, { method: 'DELETE' }), 'Review profile cleared.')}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title="Remove this number?" tone="red" confirmLabel="Remove" busy={busy}
          message={<>{removing.phone} will no longer be able to sign in with the test code. Its account and data are not deleted.</>}
          onCancel={() => setRemoving(null)}
          onConfirm={() => { const n = removing; setRemoving(null); void run(() => apiFetch(`/api/admin/test-numbers/${n.id}`, { method: 'DELETE' }), 'Number removed.'); }}
        />
      ) : null}
    </div>
  );
}
