import { useState } from 'react';
import { api, money, useLive } from '../api';
import { useToast } from '../App';
import { Sources } from './Sources';
import { Contacts } from './Contacts';
import { UsagePanel } from '../parts/Usage';
import { EnginePanel } from '../parts/EnginePanel';
import { ModePanel, StylePanel } from '../parts/ModePanel';

const TABS = [
  { key: 'you', label: 'Resume & preferences' }, { key: 'sources', label: 'Sources & alerts' },
  { key: 'contacts', label: 'Contacts' }, { key: 'usage', label: 'Usage & data' },
];

/** You: the resume everything is built from, your rules, where the search looks, and what it costs. */
export function Profile({ tab = 'you' }: { tab?: string }) {
  return (
    <>
      <header className="head"><h1>Profile</h1><span className="meta">Your resume, your rules, your sources and your usage</span></header>
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => { window.location.hash = `#/profile/${t.key}`; }}>{t.label}</button>)}
      </div>
      {tab === 'you' && <><You /><Grow /></>}
      {tab === 'sources' && <Sources embedded />}
      {tab === 'contacts' && <Contacts embedded />}
      {tab === 'usage' && <UsageAndData />}
    </>
  );
}

/** Engine modes that look at the profile itself. Only an approved proposal writes to it. */
function Grow() {
  return (
    <>
      <h2 style={{ marginTop: 24 }}>Grow your profile</h2>
      <StylePanel />
      <ModePanel mode="expand" title="Find skills your resume leaves out" blurb="Reads your work history and proposes evidence you have but do not list. You approve each addition before it is written." approveLabel="Add the approved rows" />
      <ModePanel mode="add" title="Add a project or article" blurb="Paste a link or describe it. You see the entry first; it is written only when you approve." inputLabel="A link, or a few lines about it" />
      <ModePanel mode="upskill" title="What to learn next" blurb="Reads your evaluations and finds the skills that keep costing you roles, with a plan to close them." />
      <ModePanel mode="training" title="Is this course worth it?" blurb="Weighs a course or certification against the roles you want." inputLabel="Course or certification name, or its link" />
      <ModePanel mode="project" title="Is this side project worth it?" blurb="Weighs a portfolio project idea against the roles you want." inputLabel="Describe the project idea" />
    </>
  );
}

function You() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data: cfg } = useLive(api.config, [], () => false);
  const { data: candidate } = useLive(() => api.candidate(), [], (m) => Boolean(m.runs));
  const s = cfg?.search;
  const p = s?.preferences ?? {};
  async function upload(e: React.ChangeEvent<HTMLInputElement>, mode: 'update' | 'new-candidate') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const confirm = mode === 'new-candidate' ? window.prompt('This wipes every job, status and note (a backup is taken first). Type NEW CANDIDATE to continue.') ?? '' : undefined;
    if (mode === 'new-candidate' && confirm !== 'NEW CANDIDATE') return;
    setBusy(true);
    try {
      await api.uploadResume(file, mode, confirm);
      toast(mode === 'update' ? 'Rebuilding your profile from this resume. Jobs and applications are kept.' : 'Starting a new candidate from this resume.');
    } catch (err: any) { toast(err.message, true); } finally { setBusy(false); }
  }
  return (
    <div className="profile-grid">
      <section className="source">
        <div className="source-head">
          <div><h3>Your resume</h3><p className="muted">Every tailored CV is built from it and fact-checked against it. Upload an updated version as PDF, DOCX, TXT or Markdown; your jobs and applications stay.</p></div>
        </div>
        <div className="row-actions">
          <label className={`btn frank${busy ? ' disabled' : ''}`}>{busy ? <span className="spin" /> : null}Update resume<input type="file" accept=".pdf,.docx,.txt,.md" disabled={busy} onChange={(e) => upload(e, 'update')} hidden /></label>
        </div>
        {candidate?.state === 'intake' && <p className="notice small" style={{ marginTop: 10 }}>Rebuilding the profile. Searching is paused until it is ready.</p>}
        {candidate?.state === 'failed' && <p className="notice small" style={{ marginTop: 10 }}>The last upload failed: {candidate.error}</p>}
        {candidate?.state === 'none' && <p className="notice small" style={{ marginTop: 10 }}>No profile yet. Upload a resume to start.</p>}
        <p className="small muted" style={{ marginTop: 12 }}>
          Someone else's resume? <label className="link">Start a new candidate<input type="file" accept=".pdf,.docx,.txt,.md" disabled={busy} onChange={(e) => upload(e, 'new-candidate')} hidden /></label> wipes every job, status and note after a backup.
        </p>
      </section>
      <NeedsYou />
      <section className="source">
        <div className="source-head"><div><h3>Your rules</h3><p className="muted">Every review applies these. They live in config/search.json and survive a resume update.</p></div></div>
        {s && (
          <dl className="prefs">
            <dt>Where</dt><dd>{s.remote?.only ? 'Remote only' : p.remotePreferred ? `Remote preferred; offices in ${p.country || 'your locations'} are fine` : 'Remote or office'} · {(s.locations ?? []).slice(0, 6).join(', ')}{(s.locations ?? []).length > 6 ? '…' : ''}</dd>
            <dt>Pay floor</dt><dd>{p.minAnnualSalary ? (p.currency ? `${money(p.minAnnualSalary, p.currency)} a year; posted pay in ${p.currency} below it is dropped` : `${money(p.minAnnualSalary)} a year, but no currency is set, so it cannot be applied yet`) : 'None set'}</dd>
            <dt>Experience asked</dt><dd>{p.experience ? `${p.experience} years fits best` : 'Not set'}</dd>
            <dt>Never</dt><dd>{(p.exclude ?? []).join(', ') || 'Nothing excluded'}</dd>
            <dt>Searching for</dt><dd>{(s.queries ?? []).join(', ')}</dd>
            {(p.notes ?? []).length > 0 && <><dt>Notes</dt><dd>{p.notes.join(' ')}</dd></>}
          </dl>
        )}
      </section>
    </div>
  );
}

function UsageAndData() {
  const toast = useToast();
  const { data: limits } = useLive(() => api.limits(), [], (m) => Boolean(m.runs));
  async function act(fn: () => Promise<any>, label: (r: any) => string) {
    try { toast(label(await fn())); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <>
      {limits && <UsagePanel l={limits} />}
      <section className="source">
        <div className="source-head">
          <div><h3>Your data</h3><p className="muted">The job database and your profile are backed up before every risky step (resume updates, merges, restores). Ten copies are kept in data/backups/. Restore one with <span className="mono">node os/cli.ts restore-backup &lt;file&gt;</span>.</p></div>
          <span className="sp" />
          <button className="btn ghost" onClick={() => act(api.backup, (r) => `Backed up to ${r.db.split('/').slice(-2).join('/')}.`)}>Back up now</button>
          <button className="btn ghost" onClick={() => act(api.exportApplications, (r) => `Exported ${r.count} applications.`)}>Export applications</button>
        </div>
      </section>
      <PhoneAccess />
      <EnginePanel />
    </>
  );
}

/** LAN access is off unless you turn it on here; the change applies the next time the desk starts. */
function PhoneAccess() {
  const toast = useToast();
  const { data: cfg, refresh } = useLive(api.config, [], () => false);
  const wanted = Boolean(cfg?.lan?.wanted);
  async function set(on: boolean) {
    try {
      await api.settings({ desk: { lan: on } });
      refresh();
      toast(on ? 'Phone access turns on the next time the desk starts.' : 'Phone access turns off the next time the desk starts.');
    } catch (e: any) { toast(e.message, true); }
  }
  return (
    <section className="source">
      <div className="source-head">
        <div>
          <h3>Phone access</h3>
          <p className="muted">By default the desk answers only on this computer. Turn this on to open it from your phone on the same Wi-Fi, using a private link. Anyone on your network who has the link can use the desk.</p>
          {cfg?.lan?.on && cfg.lanUrl && <p className="mono" style={{ wordBreak: 'break-all' }}>{cfg.lanUrl}</p>}
          {wanted !== Boolean(cfg?.lan?.on) && <p className="muted">Restart the desk to apply the change.</p>}
        </div>
        <span className="sp" />
        <label className="switch"><input type="checkbox" checked={wanted} onChange={(e) => set(e.target.checked)} /><span aria-hidden="true" /><span className="sr-only">Allow phone access</span></label>
      </div>
    </section>
  );
}


/** Facts the app will not guess (country, currency, level) and the Google account check. Shown only while something is missing. */
export function NeedsYou() {
  const toast = useToast();
  const { data, refresh } = useLive(api.profileGaps, [], () => false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  if (!data) return null;
  const asks = data.gaps.filter((g) => g.key !== 'queries');
  if (!asks.length && data.gmail.acknowledged && !data.gaps.length) return null;
  async function save() {
    try {
      await api.savePreferences(Object.fromEntries(Object.entries(answers).filter(([, v]) => v.trim())));
      setAnswers({});
      refresh();
      toast('Saved. Every review uses it from now on.');
    } catch (e: any) { toast(e.message, true); }
  }
  async function ack() {
    try { await api.ackGmail(); refresh(); toast('Confirmed. Gmail and Calendar features can run for this candidate.'); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <section className="source" aria-label="Needs you">
      <div className="source-head"><div><h3>Needs you</h3><p className="muted">The resume did not say these, and the app does not guess. Until you answer, the features that depend on them stay off.</p></div></div>
      {asks.map((g) => (
        <label key={g.key} style={{ display: "block", marginTop: 10 }}>
          <span className="small">{g.question}</span>
          <input className="field" value={answers[g.key] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [g.key]: e.target.value }))} placeholder={g.key === 'currency' ? 'e.g. USD' : g.key === 'country' ? 'e.g. Canada' : 'e.g. mid-level'} />
        </label>
      ))}
      {data.gaps.some((g) => g.key === 'queries') && <p className="notice small" style={{ marginTop: 10 }}>{data.gaps.find((g) => g.key === 'queries')!.question}</p>}
      {asks.length > 0 && <div className="row-actions" style={{ marginTop: 10 }}><button className="btn" disabled={!Object.values(answers).some((v) => v.trim())} onClick={save}>Save answers</button></div>}
      {!data.gmail.acknowledged && (
        <div style={{ marginTop: 14 }}>
          <p className="small">Gmail and Calendar features use the Google account connected to Claude Code on this computer. The app cannot see which account that is. Confirm it belongs to this candidate before any mail is read or any draft is created.</p>
          <div className="row-actions"><button className="btn ghost" onClick={ack}>Yes, it is this candidate's account</button></div>
        </div>
      )}
    </section>
  );
}
