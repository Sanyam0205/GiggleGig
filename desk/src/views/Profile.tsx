import { useState } from 'react';
import { api, useLive } from '../api';
import { useToast } from '../App';
import { UsagePanel } from '../parts/Usage';
import { EnginePanel } from '../parts/EnginePanel';
import { ModePanel, StylePanel } from '../parts/ModePanel';

/** Engine modes that look at the profile itself. Only an approved proposal writes to it. */
export function Grow() {
  return (
    <>
      <StylePanel />
      <ModePanel mode="expand" title="Find skills your resume leaves out" blurb="Reads your work history and proposes evidence you have but do not list. You approve each addition before it is written." approveLabel="Add the approved rows" />
      <ModePanel mode="add" title="Add a project or article" blurb="Paste a link or describe it. You see the entry first; it is written only when you approve." inputLabel="A link, or a few lines about it" />
      <ModePanel mode="upskill" title="What to learn next" blurb="Reads your evaluations and finds the skills that keep costing you roles, with a plan to close them." />
      <ModePanel mode="training" title="Is this course worth it?" blurb="Weighs a course or certification against the roles you want." inputLabel="Course or certification name, or its link" />
      <ModePanel mode="project" title="Is this side project worth it?" blurb="Weighs a portfolio project idea against the roles you want." inputLabel="Describe the project idea" />
    </>
  );
}

export function UsageAndData() {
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
