import { useState } from 'react';
import { api, ago, useLive, type MatchRow } from '../api';
import { useToast } from '../App';
import { placeOf } from '../parts/Classified';
import { Interviews } from './Interviews';
import { ModePanel } from '../parts/ModePanel';
import { KIND_LABEL } from '../parts/postal';

const WAITING = ['applied', 'referral-pending', 'referred'];
const TALKING = ['interviewing', 'offer'];
const CLOSED = ['accepted', 'rejected', 'withdrawn'];

/** Applied: what is waiting on you, then every application by where it stands. */
export function Applied() {
  const toast = useToast();
  const { data } = useLive(() => api.matches({ status: [...WAITING, ...TALKING, ...CLOSED].join(',') }), [], (m) => Boolean(m.jobsChanged || m.queueChanged));
  const { data: today } = useLive(api.today, [], (m) => Boolean(m.queueChanged || m.jobsChanged || m.runs));
  const [closed, setClosed] = useState(false);
  const rows = data ?? [];
  const of = (s: string[]) => rows.filter((j) => s.includes(j.status)).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const slips = (today?.queue ?? []).filter((q) => q.kind !== 'application');
  const quiet = today?.quiet ?? [];
  const run = async (label: string, fn: () => Promise<unknown>) => { try { await fn(); toast(label); } catch (e: any) { toast(e.message, true); } };
  const talking = of(TALKING); const waiting = of(WAITING); const done = of(CLOSED);
  return (
    <>
      <header className="head">
        <h1>Applied</h1>
        <span className="meta">{waiting.length} waiting for a reply, {talking.length} in interviews</span>
        <span className="sp" />
        <button className="btn ghost small" onClick={() => run('Exported to data/exports.', api.exportApplications)}>Export</button>
      </header>
      {(slips.length > 0 || quiet.length > 0 || (today?.needsYou ?? []).length > 0) && (
        <section className="lane">
          <div className="lane-head"><h2>Do now</h2></div>
          {slips.map((q) => <div key={q.id} className="li"><span><b>{KIND_LABEL[q.kind] ?? q.kind}</b>: {q.title}</span><a className="btn ghost small" href={`#/applied/slip/${q.id}`}>Open</a></div>)}
          {(today?.needsYou ?? []).map((r) => <div key={r.id} className="li"><span>{r.needs}</span><button className="btn ghost small" onClick={() => run('Dismissed.', () => api.dismissRun(r.id))}>Dismiss</button></div>)}
          {quiet.map((j) => (
            <div key={j.id} className="li"><span><b>{j.company}</b>, {j.title}: no news for {ago(j.last).replace(/d ago$/, ' days')}</span>
              <span className="row-actions" style={{ marginTop: 0 }}>
                <button className="btn ghost small" onClick={() => run('Closed.', () => api.setStatus(j.id, 'withdrawn', 'no reply in 60 days'))}>Close it</button>
                <button className="btn ghost small" onClick={() => run('Kept.', () => api.setStatus(j.id, j.status, 'still waiting'))}>Still waiting</button>
              </span></div>
          ))}
        </section>
      )}
      {talking.length > 0 && <section className="lane"><div className="lane-head"><h2>Interviews and offers</h2></div>{talking.map((j) => <Row key={j.id} j={j} run={run} />)}<Interviews embedded /></section>}
      {talking.some((j) => j.status === 'offer') && <ModePanel mode="ofertas" title="Compare offers" blurb="Pay, growth and risk side by side." inputLabel="Leave empty to compare the offers above, or name them" />}
      <section className="lane">
        <div className="lane-head"><h2>Waiting for a reply</h2></div>
        {waiting.length === 0 && <div className="empty-line">Jobs you mark as applied show up here.</div>}
        {waiting.map((j) => <Row key={j.id} j={j} run={run} />)}
      </section>
      {done.length > 0 && (
        <section className="maybe">
          <button className="link" aria-expanded={closed} onClick={() => setClosed(!closed)}>{closed ? 'Hide' : 'Show'} {done.length} closed</button>
          {closed && done.map((j) => <Row key={j.id} j={j} run={run} />)}
        </section>
      )}
    </>
  );
}

const NEXT: Record<string, [string, string][]> = {
  applied: [['interviewing', 'Got an interview'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrew']],
  interviewing: [['offer', 'Got an offer'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrew']],
  offer: [['accepted', 'Accepted'], ['withdrawn', 'Declined']],
};

function Row({ j, run }: { j: MatchRow; run: (label: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const next = NEXT[j.status] ?? (WAITING.includes(j.status) ? NEXT.applied : []);
  return (
    <div className="li app-row">
      <span><a href={`#/applied/job/${j.id}`}><b>{j.company}</b></a> · {j.title}{placeOf(j) ? <span className="muted"> · {placeOf(j)}</span> : null}</span>
      <span className="row-actions" style={{ marginTop: 0 }}>
        <span className="mono">{CLOSED.includes(j.status) ? `${j.status} · ` : ''}{ago(j.updated_at)}</span>
        {next.length > 0 && (
          <select className="field" value="" aria-label={`Update ${j.company}`} onChange={(e) => e.target.value && run('Updated.', () => api.setStatus(j.id, e.target.value, 'set on desk'))}>
            <option value="">Update…</option>{next.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
      </span>
    </div>
  );
}
