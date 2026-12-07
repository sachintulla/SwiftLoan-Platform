'use client';
// New WhatsApp campaign, in four steps: name it, pick the template, upload the people, set the speed.
// Saving makes a DRAFT (nothing is sent) and opens the campaign page, where it is tested and started or given a time.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import '../campaigns.css';
import { ApiError, apiUpload, getAdmin, swrFetcher } from '@/lib/api';
import { Callout, Card, Empty } from '@/components/ui';
import { num } from '@/lib/format';
import {
  DEFAULT_PACE, PACE_LIMITS, SAMPLE_CSV, defaultSources, durationText, fillTemplate, paceProblem, paceText, secondsToSend, sourcesProblem, valuesForRow,
  variablesInBody, type VariableSource,
} from '@/lib/campaigns';
import { PhonePreview } from '../parts';

interface TemplateItem { name: string; language: string; category: string; status: string; body: string }
interface Parsed { fileName: string | null; columns: string[]; headless: boolean; totalRows: number; sample: string[][]; guess: { phone: number | null; name: number | null } }
interface CreateResult { campaign: { id: string }; leftOut: number; issues: { rowNumber: number; phone: string; detail: string }[]; doNotContact: number }

const STEPS = [
  { key: 'details', label: 'Campaign details', hint: 'A name for your team' },
  { key: 'template', label: 'Template', hint: 'The approved message' },
  { key: 'people', label: 'People', hint: 'Upload the list' },
  { key: 'speed', label: 'Speed', hint: 'How fast it goes' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];

const CATEGORY_OPTIONS = [{ v: '', l: 'As set in Configs' }, { v: 'UTILITY', l: 'Utility' }, { v: 'MARKETING', l: 'Marketing' }, { v: 'AUTHENTICATION', l: 'Authentication' }];

export default function NewCampaignPage() {
  const router = useRouter();
  const [canWrite, setCanWrite] = useState<boolean | null>(null);
  useEffect(() => { const r = getAdmin()?.role; setCanWrite(r === 'admin' || r === 'super_admin'); }, []);
  const [step, setStep] = useState<StepKey>('details');

  /* 1. details */
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  /* 2. template */
  const { data: tData, isLoading: tLoading } = useSWR('/api/admin/whatsapp/templates', swrFetcher);
  const templates = useMemo(() => {
    const items = ((tData?.data as { items?: TemplateItem[] } | undefined)?.items ?? []).filter((t) => t.name);
    // Approved first: only an approved template can be sent.
    return [...items].sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name));
  }, [tData]);
  const [search, setSearch] = useState('');
  const [manual, setManual] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [language, setLanguage] = useState('en');
  const [category, setCategory] = useState('');
  const [body, setBody] = useState('');
  const [manualCount, setManualCount] = useState(0);
  const variableCount = body.trim() ? variablesInBody(body) : manualCount;
  const shown = templates.filter((t) => !search.trim() || `${t.name} ${t.body}`.toLowerCase().includes(search.trim().toLowerCase()));
  const picked = !manual ? templates.find((t) => t.name === templateName) : undefined;

  function pickTemplate(t: TemplateItem) {
    setManual(false); setTemplateName(t.name); setLanguage(t.language || 'en'); setCategory(t.category || ''); setBody(t.body || '');
  }

  /* 3. people */
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [phoneColumn, setPhoneColumn] = useState<number | null>(null);
  const [nameColumn, setNameColumn] = useState<number | null>(null);
  const [sources, setSources] = useState<VariableSource[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // The variables follow the template: keep what was already chosen, add or drop the rest.
  useEffect(() => {
    setSources((prev) => {
      const fresh = defaultSources(variableCount, nameColumn);
      return fresh.map((f, i) => prev[i] ?? f);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variableCount]);

  async function readFile(f: File) {
    setReading(true); setFileError(null); setParsed(null); setFile(f);
    try {
      const form = new FormData(); form.append('file', f);
      const res = await apiUpload<Parsed>('/api/admin/wa-campaigns/parse', form);
      const p = res.data;
      setParsed(p); setPhoneColumn(p.guess.phone); setNameColumn(p.guess.name);
      // Text already typed for a variable is kept; the rest take the first guess.
      setSources((prev) => defaultSources(variableCount, p.guess.name).map((d, k) => { const was = prev[k]; return was && was.kind === 'fixed' && was.value ? was : d; }));
    } catch (e) {
      setFile(null);
      setFileError((e as ApiError)?.message || 'This file could not be read.');
    } finally { setReading(false); }
  }
  const clearFile = () => { setFile(null); setParsed(null); setFileError(null); setPhoneColumn(null); setNameColumn(null); if (inputRef.current) inputRef.current.value = ''; };

  function downloadSample() {
    const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'campaign-sample.csv'; a.click();
    URL.revokeObjectURL(url);
  }

  /* 4. speed */
  const [intervalSeconds, setIntervalSeconds] = useState<number>(DEFAULT_PACE.intervalSeconds);
  const [concurrency, setConcurrency] = useState<number>(DEFAULT_PACE.concurrency);
  const [respectCallingHours, setRespectCallingHours] = useState(true);

  /* what stops each step */
  const problems: Record<StepKey, string | null> = {
    details: !name.trim() ? 'Give the campaign a name.' : null,
    template: !templateName.trim() ? 'Choose a template.'
      : manual && !/^[a-z0-9_]+$/.test(templateName.trim()) ? 'A template name has only small letters, numbers and underscores.'
        : null,
    people: !parsed ? 'Upload the list of people.'
      : phoneColumn === null ? 'Choose the column that holds the mobile number.'
        : sourcesProblem(sources),
    speed: paceProblem(intervalSeconds, concurrency),
  };
  const index = STEPS.findIndex((s) => s.key === step);
  const reachable = (i: number) => STEPS.slice(0, i).every((s) => !problems[s.key]);

  /* save */
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  async function save() {
    if (!file || phoneColumn === null) return;
    setBusy(true); setSaveError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('config', JSON.stringify({
        name: name.trim(), description: description.trim(), templateName: templateName.trim(), language: language.trim() || 'en', category,
        templateBody: body.trim(), variableCount, intervalSeconds, concurrency, respectCallingHours,
        mapping: { phoneColumn, nameColumn, variables: sources },
      }));
      const res = await apiUpload<CreateResult>('/api/admin/wa-campaigns', form);
      // The campaign page shows once which rows were left out and why.
      try { sessionStorage.setItem(`wc-created-${res.data.campaign.id}`, JSON.stringify({ leftOut: res.data.leftOut, issues: res.data.issues, doNotContact: res.data.doNotContact })); } catch { /* private window */ }
      router.push(`/campaigns/${res.data.campaign.id}`);
    } catch (e) {
      setSaveError((e as ApiError)?.message || 'The campaign could not be saved.');
      setBusy(false);
    }
  }

  /* preview: the first row of the sheet in the chosen template */
  const firstRow = parsed?.sample[0];
  const previewValues = firstRow ? valuesForRow(firstRow, sources) : sources.map((s) => (s.kind === 'fixed' ? s.value : ''));
  const previewText = body.trim() ? fillTemplate(body, previewValues) : templateName ? `Template: ${templateName}${variableCount ? `\n\n${previewValues.map((v, i) => `{{${i + 1}}} = ${v || '…'}`).join('\n')}` : ''}` : null;
  const previewTo = firstRow && phoneColumn !== null ? firstRow[phoneColumn] : null;

  if (canWrite === false) {
    return (
      <div className="page wc-page">
        <Link href="/campaigns" className="wc-back">← Campaigns</Link>
        <h1 className="page-title">New campaign</h1>
        <Card><Empty label="Only an admin or super admin can make a campaign." /></Card>
      </div>
    );
  }

  const next = () => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)].key);
  const back = () => setStep(STEPS[Math.max(index - 1, 0)].key);
  const last = index === STEPS.length - 1;
  const people = parsed?.totalRows ?? 0;

  return (
    <div className="page wc-page">
      <Link href="/campaigns" className="wc-back">← Campaigns</Link>
      <h1 className="page-title">New campaign</h1>
      <p className="page-sub">Four steps. Saving makes a draft: nothing is sent until you start it on the next page.</p>

      <div className="wc-wizard">
        <nav className="card wc-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <button key={s.key} type="button" className={`wc-step${step === s.key ? ' on' : ''}${i < index && !problems[s.key] ? ' done' : ''}`} disabled={!reachable(i)} aria-current={step === s.key ? 'step' : undefined} onClick={() => setStep(s.key)}>
              <span className="wc-step-num">{i < index && !problems[s.key] ? '✓' : i + 1}</span>
              <span><span className="wc-step-label">{s.label}</span><br /><span className="wc-step-hint">{s.hint}</span></span>
            </button>
          ))}
        </nav>

        <Card>
          {step === 'details' && (
            <div className="wc-fields">
              <div>
                <label className="wc-label" htmlFor="wc-name">Campaign name</label>
                <input id="wc-name" className="input" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} placeholder="For example Explore lenders, 4 Dec calls" />
                <p className="wc-help">Only your team sees this. Customers see the template.</p>
              </div>
              <div>
                <label className="wc-label" htmlFor="wc-desc">What is it for? <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
                <textarea id="wc-desc" className="input" rows={3} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} placeholder="Who is on the list and why they are getting this message" />
              </div>
            </div>
          )}

          {step === 'template' && (
            <div className="wc-fields">
              {!manual ? (
                <div>
                  <label className="wc-label" htmlFor="wc-tsearch">Choose the template</label>
                  <input id="wc-tsearch" className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or words in the message" />
                  <div className="wc-templates" style={{ marginTop: 10 }}>
                    {tLoading ? <p className="wc-help">Loading templates…</p>
                      : shown.length === 0 ? <p className="wc-help">No template matches. Use “My template is not in this list” below.</p>
                        : shown.map((t) => (
                          <button key={t.name} type="button" className={`wc-template${templateName === t.name ? ' on' : ''}`} onClick={() => pickTemplate(t)}>
                            <div className="wc-template-top">
                              <span className="wc-template-name mono">{t.name}</span>
                              <span className="wc-tag">{t.category || 'No category'}</span>
                              <span className="wc-tag">{t.language}</span>
                              {t.status !== 'APPROVED' && <span className="badge tone-amber">{t.status === 'PENDING' ? 'Waiting for approval' : t.status === 'REJECTED' ? 'Rejected' : 'Not approved'}</span>}
                            </div>
                            {t.body && <div className="wc-template-body">{t.body}</div>}
                          </button>
                        ))}
                  </div>
                  {picked && picked.status !== 'APPROVED' && <div style={{ marginTop: 10 }}><Callout tone="amber" icon="⚠">This template is recorded as not approved. WhatsApp only sends approved templates, so the messages may all fail.</Callout></div>}
                  <button type="button" style={{ marginTop: 12, border: 0, background: 'none', color: 'var(--teal)', fontWeight: 700, fontSize: 12.5, textDecoration: 'underline', cursor: 'pointer', padding: 0 }}
                    onClick={() => { setManual(true); setTemplateName(''); setBody(''); setCategory(''); setLanguage('en'); }}>
                    My template is not in this list
                  </button>
                </div>
              ) : (
                <>
                  <Callout tone="blue" icon="ℹ">Type the template exactly as it is named in Vox (WhatsApp → My Templates). To have it in the list next time, add it in Configs → WhatsApp (Vox) → Templates.</Callout>
                  <div className="wc-two">
                    <div>
                      <label className="wc-label" htmlFor="wc-tname">Template name</label>
                      <input id="wc-tname" className="input mono" value={templateName} onChange={(e) => setTemplateName(e.target.value.trim())} placeholder="explore_lenders_steps_hi" />
                      <p className="wc-help">Small letters, numbers and underscores.</p>
                    </div>
                    <div className="wc-two">
                      <div>
                        <label className="wc-label" htmlFor="wc-lang">Language code</label>
                        <input id="wc-lang" className="input mono" value={language} onChange={(e) => setLanguage(e.target.value.trim())} placeholder="hi" />
                      </div>
                      <div>
                        <label className="wc-label" htmlFor="wc-cat">Category</label>
                        <select id="wc-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
                          {CATEGORY_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="wc-label" htmlFor="wc-body">Template text <span className="muted" style={{ fontWeight: 400 }}>(optional, for the preview)</span></label>
                    <textarea id="wc-body" className="input" rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'Paste the text from Vox, with {{1}}, {{2}} where the variables are.'} />
                  </div>
                  {!body.trim() && (
                    <div style={{ maxWidth: 260 }}>
                      <label className="wc-label" htmlFor="wc-count">How many variables does it have?</label>
                      <input id="wc-count" className="input" type="number" min={0} max={20} value={manualCount} onChange={(e) => setManualCount(Math.max(0, Math.min(20, Number(e.target.value) || 0)))} />
                      <p className="wc-help">Count {'{{1}}'}, {'{{2}}'}… in the template. It must match exactly or WhatsApp refuses the message.</p>
                    </div>
                  )}
                  <button type="button" style={{ border: 0, background: 'none', color: 'var(--teal)', fontWeight: 700, fontSize: 12.5, textDecoration: 'underline', cursor: 'pointer', padding: 0, justifySelf: 'start' }}
                    onClick={() => { setManual(false); setTemplateName(''); setBody(''); }}>
                    Back to the list of templates
                  </button>
                </>
              )}
              {templateName && <p className="wc-help" style={{ marginTop: 0 }}>This template has <b>{variableCount}</b> variable{variableCount === 1 ? '' : 's'}.</p>}
            </div>
          )}

          {step === 'people' && (
            <div className="wc-fields">
              {!parsed ? (
                <div
                  className={`wc-drop${over ? ' over' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                  onDragLeave={() => setOver(false)}
                  onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void readFile(f); }}
                >
                  <div className="wc-drop-title">{reading ? 'Reading the file…' : 'Drop the sheet here'}</div>
                  <div className="wc-help" style={{ margin: 0 }}>Excel (.xlsx, .xls) or CSV. One row per person, with the mobile number in one column. Up to 20,000 rows.</div>
                  <div className="wc-inline" style={{ justifyContent: 'center' }}>
                    <button type="button" className="btn btn-primary" disabled={reading} onClick={() => inputRef.current?.click()}>Choose file</button>
                    <button type="button" className="btn" onClick={downloadSample}>Download a sample</button>
                  </div>
                  <input ref={inputRef} type="file" hidden accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />
                </div>
              ) : (
                <>
                  <div className="wc-file">
                    <div>
                      <div className="wc-file-name">{parsed.fileName || file?.name}</div>
                      <div className="wc-sub">{num(parsed.totalRows)} row{parsed.totalRows === 1 ? '' : 's'}{parsed.headless ? ' · no heading row, so columns are named A, B, C' : ''}</div>
                    </div>
                    <button type="button" className="btn" onClick={clearFile}>Use another file</button>
                  </div>

                  <div className="wc-map">
                    <div className="wc-map-row">
                      <div className="wc-map-var">Mobile number</div>
                      <select className="input" aria-label="Mobile number column" value={phoneColumn ?? ''} onChange={(e) => setPhoneColumn(e.target.value === '' ? null : Number(e.target.value))}>
                        <option value="">Choose the column</option>
                        {parsed.columns.map((c, i) => <option key={i} value={i}>{c}</option>)}
                      </select>
                      <span className="wc-help" style={{ margin: 0 }}>Indian mobile numbers, with or without +91.</span>
                    </div>
                    <div className="wc-map-row">
                      <div className="wc-map-var">Name <small>shown in this dashboard</small></div>
                      <select className="input" aria-label="Name column" value={nameColumn ?? ''} onChange={(e) => setNameColumn(e.target.value === '' ? null : Number(e.target.value))}>
                        <option value="">No name column</option>
                        {parsed.columns.map((c, i) => <option key={i} value={i}>{c}</option>)}
                      </select>
                      <span />
                    </div>
                    {sources.map((s, i) => (
                      <div className="wc-map-row" key={i}>
                        <div className="wc-map-var">{`{{${i + 1}}}`} <small>in the message</small></div>
                        <select className="input" aria-label={`Where {{${i + 1}}} comes from`} value={s.kind === 'column' ? String(s.column) : 'fixed'}
                          onChange={(e) => setSources(sources.map((x, j) => (j !== i ? x : e.target.value === 'fixed' ? { kind: 'fixed', value: '' } : { kind: 'column', column: Number(e.target.value) })))}>
                          <option value="fixed">Same text for everyone</option>
                          {parsed.columns.map((c, ci) => <option key={ci} value={ci}>Column: {c}</option>)}
                        </select>
                        {s.kind === 'fixed'
                          ? <input className="input" aria-label={`Text for {{${i + 1}}}`} value={s.value} maxLength={400} placeholder="For example https://api.swiftloan.ai/dl?campaign=…"
                            onChange={(e) => setSources(sources.map((x, j) => (j === i ? { kind: 'fixed', value: e.target.value } : x)))} />
                          : <span className="wc-help" style={{ margin: 0 }}>First row: <b>{firstRow?.[s.column] || 'empty'}</b></span>}
                      </div>
                    ))}
                  </div>
                  {variableCount === 0 && <p className="wc-help" style={{ margin: 0 }}>This template has no variables, so everyone gets the same message.</p>}

                  <div>
                    <div className="wc-label">First rows of the file</div>
                    <div className="table-wrap"><table className="data wc-sample">
                      <thead><tr>{parsed.columns.map((c, i) => <th key={i} className={i === phoneColumn ? 'picked' : ''}>{c}</th>)}</tr></thead>
                      <tbody>{parsed.sample.slice(0, 5).map((r, ri) => <tr key={ri}>{parsed.columns.map((_, ci) => <td key={ci} className={ci === phoneColumn ? 'picked mono' : ''}>{r[ci]}</td>)}</tr>)}</tbody>
                    </table></div>
                    <p className="wc-help">Rows with a missing or wrong number, a repeated number, or an empty value the message needs are left out. You will see the list after saving.</p>
                  </div>
                </>
              )}
              {fileError && <Callout tone="red" icon="⚠">{fileError}</Callout>}
            </div>
          )}

          {step === 'speed' && (
            <div className="wc-fields">
              <div>
                <div className="wc-label">How fast should it send?</div>
                <div className="wc-speed">
                  <span>Send</span>
                  <input className="input" type="number" aria-label="Messages at a time" min={PACE_LIMITS.concurrencyMin} max={PACE_LIMITS.concurrencyMax} value={concurrency} onChange={(e) => setConcurrency(Math.floor(Number(e.target.value)))} />
                  <span>message{concurrency === 1 ? '' : 's'} at a time, every</span>
                  <input className="input" type="number" aria-label="Seconds between" min={PACE_LIMITS.intervalMin} max={PACE_LIMITS.intervalMax} value={intervalSeconds} onChange={(e) => setIntervalSeconds(Math.floor(Number(e.target.value)))} />
                  <span>second{intervalSeconds === 1 ? '' : 's'}</span>
                </div>
                <div className="wc-presets">
                  {[{ l: 'Careful: 1 every 10 sec', i: 10, c: 1 }, { l: 'Steady: 1 every 2 sec', i: 2, c: 1 }, { l: 'Fast: 5 every 2 sec', i: 2, c: 5 }, { l: 'Very fast: 10 every second', i: 1, c: 10 }].map((p) => (
                    <button key={p.l} type="button" className={`chip-filter${intervalSeconds === p.i && concurrency === p.c ? ' active' : ''}`} onClick={() => { setIntervalSeconds(p.i); setConcurrency(p.c); }}>{p.l}</button>
                  ))}
                </div>
                {!problems.speed && (
                  <div className="wc-sum">
                    <b>{paceText(intervalSeconds, concurrency)}</b><br />
                    {people ? <>{num(people)} people will take about <b>{durationText(secondsToSend(people, intervalSeconds, concurrency))}</b>.</> : 'Upload the list to see how long it takes.'}
                    {' '}You can change the speed while it is sending.
                  </div>
                )}
                {problems.speed && <p className="wc-err">{problems.speed}</p>}
              </div>
              <label className="wc-switch">
                <input type="checkbox" checked={respectCallingHours} onChange={(e) => setRespectCallingHours(e.target.checked)} />
                <span><b>Send only during calling hours</b><br /><span className="muted">Outside the hours set in Timings (7 am to 9 pm by default) the campaign waits and carries on by itself when they open.</span></span>
              </label>
              <Callout tone="grey" icon="ℹ">When to send is chosen on the next page: start it at once, or set a date and time. A test message can be sent first.</Callout>
            </div>
          )}

          <div className="wc-foot">
            <span className="wc-why">{saveError ? <span style={{ color: 'var(--sl-error)' }}>{saveError}</span> : problems[step] ?? ''}</span>
            <div className="wc-inline">
              {index > 0 && <button type="button" className="btn" disabled={busy} onClick={back}>Back</button>}
              {!last
                ? <button type="button" className="btn btn-primary" disabled={!!problems[step]} onClick={next}>Next</button>
                : <button type="button" className="btn btn-primary" disabled={busy || STEPS.some((s) => !!problems[s.key])} aria-busy={busy} onClick={() => { void save(); }}>{busy ? 'Saving…' : 'Save and review'}</button>}
            </div>
          </div>
        </Card>

        <div className="wc-preview">
          <Card title="Preview" sub="The message for the first person on the list.">
            <PhonePreview to={previewTo} text={previewText}
              note={templateName ? <>Template <span className="mono">{templateName}</span> · {language}{category ? ` · ${category.toLowerCase()}` : ''}{!body.trim() ? <><br />The template text is not recorded, so only the values are shown.</> : null}</> : null} />
          </Card>
        </div>
      </div>
    </div>
  );
}
