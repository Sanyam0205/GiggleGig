import { useState } from 'react';
import { ago, api, useLive } from '../api';
import { useToast } from '../App';
import { Markdown } from './Markdown';

/** One engine mode behind a button. A run that stops at a question or a proposal shows it here; the answer or the
 *  approval runs it again. Only "Approve" lets a mode write to the profile, and the server backs up first. */
export function ModePanel({ mode, jobId, title, blurb, inputLabel, approveLabel = 'Approve and add to my profile' }:
  { mode: string; jobId?: string; title: string; blurb: string; inputLabel?: string; approveLabel?: string }) {
  const toast = useToast();
  const { data, refresh } = useLive(() => api.mode(mode, jobId), [mode, jobId], (m) => Boolean(m.runs));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const r = data?.result;
  const running = Boolean(data?.running) || busy;
  const body = r?.text ? r.text.replace(/\n?needs_confirmation:.*$/, '').trim() : '';
  async function go(b: { input?: string; approve?: boolean }) {
    setBusy(true);
    try {
      const res = await api.runMode(mode, { jobId, ...b });
      toast(res.already ? 'Already running.' : 'Started. The answer appears here when it finishes.');
      setText(''); refresh();
    } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  }
  const asking = r?.needs && r.needs.gate !== 'approval';
  return (
    <section className="source">
      <div className="source-head">
        <div><h3>{title}</h3><p className="muted">{blurb}</p></div>
        <span className="sp" />
        {!inputLabel && <button className="btn ghost" disabled={running} onClick={() => go({})}>{running ? <><span className="spin" /> Running…</> : r ? 'Run again' : 'Run'}</button>}
      </div>
      {inputLabel && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <textarea className="msg short" rows={2} value={asking ? '' : text} onChange={(e) => setText(e.target.value)} placeholder={inputLabel} aria-label={inputLabel} style={{ flex: 1 }} disabled={Boolean(asking)} />
          <button className="btn ghost" disabled={running || !text.trim() || Boolean(asking)} onClick={() => go({ input: text })}>{running ? <><span className="spin" /> Running…</> : 'Run'}</button>
        </div>
      )}
      {r && !r.ok && <p className="notice small" role="alert" style={{ marginTop: 8 }}>The last run failed: {r.error}</p>}
      {body && (
        <details className="how" open style={{ marginTop: 8 }}>
          <summary>Last run {ago(r!.at)}</summary>
          <div className="paper report" style={{ marginTop: 8 }}><Markdown text={body} /></div>
        </details>
      )}
      {asking && (
        <div className="notice small" style={{ marginTop: 8 }}>
          <b>It needs your answer:</b> {r!.needs!.detail}
          <textarea className="msg short" value={text} onChange={(e) => setText(e.target.value)} aria-label="Your answer" style={{ width: '100%', marginTop: 6 }} />
          <button className="btn ghost" disabled={running || !text.trim()} onClick={() => go({ input: text })}>Send my answer</button>
        </div>
      )}
      {r?.needs?.gate === 'approval' && (
        <div className="notice small" style={{ marginTop: 8 }}>
          <b>Proposed:</b> {r.needs.detail}. Nothing is written until you approve; a backup is taken first.
          <div style={{ marginTop: 6 }}><button className="btn frank" disabled={running} onClick={() => go({ approve: true })}>{approveLabel}</button></div>
        </div>
      )}
    </section>
  );
}

/** How the candidate likes to work, and a sample of their own writing. Saved into the engine's profile files. */
export function StylePanel() {
  const toast = useToast();
  const { data, refresh } = useLive(api.profileStyle, [], () => false);
  const [edit, setEdit] = useState<{ workStyle?: string; writingSample?: string }>({});
  const v = { workStyle: edit.workStyle ?? data?.workStyle ?? '', writingSample: edit.writingSample ?? data?.writingSample ?? '' };
  async function save() {
    try { await api.saveProfileStyle(v); await refresh(); setEdit({}); toast('Saved. Evaluations and letters use it from the next run.'); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <section className="source">
      <div className="source-head"><div><h3>How you work and how you write</h3><p className="muted">Your own words. Evaluations use the first for culture and team fit; letters and messages match the voice of the second. Neither counts as experience.</p></div></div>
      <label className="small">How you like to work (team size, pace, remote habits, what drains you)
        <textarea className="msg short" rows={4} value={v.workStyle} onChange={(e) => setEdit({ ...edit, workStyle: e.target.value })} style={{ width: '100%' }} /></label>
      <label className="small">A few paragraphs you wrote yourself (an email, a post)
        <textarea className="msg short" rows={5} value={v.writingSample} onChange={(e) => setEdit({ ...edit, writingSample: e.target.value })} style={{ width: '100%' }} /></label>
      <button className="btn ghost" disabled={!Object.keys(edit).length} onClick={save}>Save</button>
    </section>
  );
}
