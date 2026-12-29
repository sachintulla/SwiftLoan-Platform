'use client';
// The partner's (novio) status sheet: paste the text or choose a .csv / .tsv / .txt file (read here, in the browser, as
// text), preview what would change (apply: false), then apply (apply: true). Nothing is written until "Apply".
import React, { useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { Card } from '@/components/ui';
import { num } from '@/lib/format';
import { SHEET_FORMAT_TEXT, sheetApplyLabel, sheetResult, sheetSummary, statusLabel, type Labels, type SheetResult } from '@/lib/cardReferrals';

const MAX_CHARS = 2_000_000; // the server's limit for the text

export default function SheetUpload({ labels, onApplied, onClose }: { labels?: Labels | null; onApplied: () => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<SheetResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const change = (v: string) => { setText(v); setResult(null); setErr(''); };

  async function pickFile(file: File | null) {
    if (!file) return;
    setErr(''); setResult(null);
    if (!/\.(csv|tsv|txt)$/i.test(file.name)) { setErr('Choose a .csv, .tsv or .txt file. Save an Excel sheet as CSV first.'); return; }
    try {
      const body = await file.text();
      if (body.length > MAX_CHARS) { setErr('This file is too large. Split it into smaller sheets.'); return; }
      setText(body); setFileName(file.name);
    } catch { setErr('Could not read that file.'); }
  }

  async function send(apply: boolean) {
    if (!text.trim()) { setErr('Paste the sheet or choose a file first.'); return; }
    setBusy(apply ? 'apply' : 'preview'); setErr('');
    try {
      const res = await apiFetch<SheetResult>('/api/admin/card/applications/sheet', { method: 'POST', body: JSON.stringify({ text, apply }) });
      setResult(res.data);
      if (apply) await onApplied();
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : 'Could not read the sheet.');
    } finally { setBusy(null); }
  }

  const clear = () => { setText(''); setFileName(''); setResult(null); setErr(''); if (fileRef.current) fileRef.current.value = ''; };
  const c = result?.counts;
  const applied = result?.applied === true;

  return (
    <Card className="cr-card cr-sheet">
      <div className="row between" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h3 className="card-title">Upload novio status sheet</h3>
          <p className="page-sub" style={{ margin: '2px 0 0' }}>{SHEET_FORMAT_TEXT} Rows are matched to customers by mobile number. Preview first; nothing changes until you apply.</p>
        </div>
        <button type="button" className="btn cr-btn-sm" disabled={busy !== null} onClick={onClose}>Close</button>
      </div>

      <div className="cr-sheet-pick">
        <input ref={fileRef} type="file" className="input" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" aria-label="novio status sheet file"
          disabled={busy !== null} onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
        {fileName ? <span className="muted" style={{ fontSize: 12.5 }}>{fileName}</span> : <span className="muted" style={{ fontSize: 12.5 }}>or paste the sheet below</span>}
      </div>
      <textarea className="input cr-sheet-text mono" rows={6} value={text} disabled={busy !== null} spellCheck={false}
        placeholder={'mobile,status\n9876543210,Card issued\n9123456780,Declined'} aria-label="Sheet text" onChange={(e) => { setFileName(''); change(e.target.value); }} />

      <div className="row wrap" style={{ gap: 10, marginTop: 12 }}>
        <button type="button" className="btn" disabled={busy !== null || !text.trim()} onClick={() => void send(false)}>{busy === 'preview' ? 'Reading…' : result && !applied ? 'Preview again' : 'Preview'}</button>
        {result && !applied ? (
          <button type="button" className="btn btn-primary" disabled={busy !== null || !c || c.change === 0} onClick={() => void send(true)}>
            {busy === 'apply' ? 'Applying…' : sheetApplyLabel(c)}
          </button>
        ) : null}
        {text ? <button type="button" className="adm-link-btn" disabled={busy !== null} onClick={clear}>Clear</button> : null}
      </div>

      {err ? <div className="cr-notice cr-notice-bad" role="alert">{err}</div> : null}

      {result && c ? (
        <>
          <div className={`cr-notice ${applied ? 'cr-notice-ok' : 'cr-notice-info'}`} role="status">
            {applied ? 'Sheet applied. ' : 'Preview. '}{sheetSummary(result)}
          </div>
          <div className="cr-sheet-counts">
            <span><b>{num(c.rows)}</b> rows</span>
            <span><b>{num(c.change)}</b> {applied ? 'changed' : 'will change'}</span>
            <span><b>{num(c.noChange)}</b> no change</span>
            <span><b>{num(c.unknownPerson)}</b> person not found</span>
            <span><b>{num(c.unknownStatus)}</b> status word not understood</span>
            <span><b>{num(c.noNumber)}</b> no mobile number</span>
            {applied ? <span><b>{num(c.referralsApproved)}</b> referrals approved</span> : null}
          </div>
          {result.rows.length ? (
            <div className="table-wrap cr-sheet-rows">
              <table className="data cr-table cr-table-plain">
                <thead><tr><th>Line</th><th>Mobile</th><th>Customer</th><th>Status in the sheet</th><th>Read as</th><th>Result</th></tr></thead>
                <tbody>
                  {result.rows.map((r, i) => {
                    const o = sheetResult(r.result);
                    return (
                      <tr key={`${r.line}-${i}`}>
                        <td className="mono">{r.line}</td>
                        <td className="mono">{r.phone ?? '—'}</td>
                        <td>{r.name ?? <span className="muted">—</span>}</td>
                        <td>{r.statusText || <span className="muted">—</span>}</td>
                        <td>{r.status ? statusLabel('card', r.status, labels) : <span className="muted">—</span>}</td>
                        <td>
                          <span className={`badge tone-${o.tone}`}>{o.text}</span>
                          {r.referral === 'approved' ? <div className="cr-sub">Referral approved</div> : r.referral === 'not_approved' ? <div className="cr-sub">Referral closed</div> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {c.rows > result.rows.length ? <p className="cr-note">Showing the first {num(result.rows.length)} rows of {num(c.rows)}. The counts are for the whole sheet.</p> : null}
        </>
      ) : null}
    </Card>
  );
}
