import { useEffect, useState } from 'react';
import { api, ago, useLive, type FeedRow } from '../api';
import { useToast } from '../App';
import { deadlineLabel, fitOf, payOf, placeOf, postedAge } from '../parts/Classified';
import { GettingStarted } from '../parts/GettingStarted';
import { platformName } from '../parts/platform';

const REASONS = ['too senior', 'wrong skills', 'wrong location', 'pay too low', 'not this company', 'already applied', 'other'];

/** Jobs: today's short list. Every role here fits the rules, was read in full and was open when last checked. */
export function Jobs() {
  const toast = useToast();
  const { data, error, refresh } = useLive(api.feed, [], (m) => Boolean(m.jobsChanged || m.queueChanged || m.runs));
  const [maybe, setMaybe] = useState(false);
  const run = async (label: string, fn: () => Promise<unknown>) => { try { await fn(); toast(label); refresh(); } catch (e: any) { toast(e.message, true); } };
  if (error) return <p className="notice">{error}</p>;
  if (!data) return <div className="empty-line">Loading…</div>;
  const a = data.auto;
  const status = data.running ? 'Searching now. New jobs appear as they are checked.'
    : a.last ? `Last search ${ago(a.last)}${a.enabled && a.next ? `, next ${Date.parse(a.next) <= Date.now() + 60_000 ? 'in a moment' : ago(a.next)}` : '. Automatic search is off'}` : 'No search yet.';
  return (
    <>
      <header className="head">
        <h1>Jobs</h1>
        <span className="meta">{data.today.length} for you{data.more > 0 ? `, ${data.more} more waiting` : ''}</span>
        <span className="sp" />
        <span className="meta">{status}</span>
        <button className="btn ghost small" disabled={data.running} onClick={() => run('Searching. This takes a while; you can leave the page.', () => api.start('auto'))}>{data.running ? <span className="spin" /> : null}Search now</button>
      </header>
      {a.signIn && (
        <div className="notice signin">
          <div><b>{a.signIn}</b> {data.unreviewed > 0 ? `${data.unreviewed} job${data.unreviewed === 1 ? ' is' : 's are'} waiting. ` : ''}Open Terminal, run <span className="mono">claude</span>, type <span className="mono">/login</span>, then press the button.</div>
          <button className="btn frank" onClick={() => run('Checking, then reviewing the waiting jobs.', api.signedIn)}>I signed in</button>
        </div>
      )}
      <GettingStarted />
      {data.today.length === 0 && (
        <div className="counter-empty">
          <h3>{data.running ? 'Looking…' : 'Nothing new worth your time.'}</h3>
          <p>{data.running ? 'The first good match shows up here as soon as it has been read and confirmed open.' : `Only jobs that fit your rules and are confirmed open appear here.${data.unconfirmed > 0 ? ` ${data.unconfirmed} good match${data.unconfirmed === 1 ? '' : 'es'} could not be confirmed open and stay hidden.` : ''}`}</p>
        </div>
      )}
      <div className="picks">{data.today.map((j) => <Pick key={j.id} j={j} act={run} />)}</div>
      {data.maybe.length > 0 && (
        <section className="maybe">
          <button className="link" aria-expanded={maybe} onClick={() => setMaybe(!maybe)}>{maybe ? 'Hide' : 'Show'} {data.maybe.length} maybe{data.maybe.length === 1 ? '' : 's'}: open, but a weaker fit</button>
          {maybe && <div className="picks">{data.maybe.map((j) => <Pick key={j.id} j={j} act={run} />)}</div>}
        </section>
      )}
    </>
  );
}

function Pick({ j, act }: { j: FeedRow; act: (label: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const toast = useToast();
  const [ask, setAsk] = useState<'reason' | 'applied' | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => setAsk(null), [j.status]);
  const fit = fitOf(j);
  const age = postedAge(j);
  const due = deadlineLabel(j.deadline);
  const via = [...new Set<string>(JSON.parse(j.sources || '[]').map(platformName))].slice(0, 2).join(', ');
  const facts = [placeOf(j), payOf(j), j.exp_min == null ? null : j.exp_min > 0 ? `${j.exp_min}+ yrs` : 'entry level', `${age.estimated ? 'seen' : 'posted'} ${age.label}`, via].filter(Boolean);
  const busy = j.status === 'tailoring' ? 'Preparing your CV' : j.status === 'evaluating' ? 'Reading it in depth' : null;

  // The posting is checked again at this moment, so a closed one never costs an application. The tab opens first: browsers block one opened later.
  async function apply() {
    const tab = window.open('', '_blank');
    setChecking(true);
    try {
      const r = await api.openCheck(j.id);
      if (!r.open || !r.url) { tab?.close(); toast(`${j.company} has closed this job. It is off your list.`, true); return; }
      if (tab) { tab.opener = null; tab.location.href = r.url; } else window.location.href = r.url;
      if (r.state !== 'open') toast('Could not confirm it is still open. If it is closed, press "It was closed".');
      setAsk('applied');
    } catch (e: any) { tab?.close(); toast(e.message, true); } finally { setChecking(false); }
  }
  return (
    <article className="pick-row">
      <span className="fit" title="How well it fits you, out of 5">{fit != null ? fit.toFixed(1) : '—'}</span>
      <div className="pick-body">
        <h2><a href={`#/jobs/job/${j.id}`}>{j.title}</a></h2>
        <div className="by"><b>{j.company}</b> · {facts.join(' · ')}</div>
        {(j.rationale || j.triage?.reason) && <p>{j.report_num ? j.rationale : j.triage?.reason ?? j.rationale}</p>}
        <div className="flags">
          {due && <span className="tag red">{due}</span>}
          {Boolean(j.appliedHere?.length) && <span className="tag ink">Applied here before</span>}
          {busy && <span className="tag violet"><span className="spin" />&nbsp;{busy}</span>}
        </div>
      </div>
      <div className="pick-acts">
        {ask === 'applied' ? <>
          <span className="small muted">Did you apply?</span>
          <button className="btn frank small" onClick={() => act(`Saved. ${j.company} is under Applied.`, () => api.applied(j.id))}>Yes, I applied</button>
          <button className="btn ghost small" onClick={() => setAsk(null)}>Not yet</button>
          <button className="btn reject small" onClick={() => act('Removed.', () => api.markClosed(j.id))}>It was closed</button>
        </> : ask === 'reason' ? <>
          <span className="small muted">Why not?</span>
          <div className="reasons">{REASONS.map((r) => <button key={r} className="btn ghost small" onClick={() => act('Removed. The next review learns from it.', () => api.decline(j.id, r))}>{r}</button>)}</div>
          <button className="link small" onClick={() => setAsk(null)}>Keep it</button>
        </> : <>
          <button className="btn frank" disabled={checking} onClick={apply}>{checking ? <span className="spin" /> : null}{checking ? 'Checking it is open' : 'Apply'}</button>
          {j.slip ? <a className="btn ghost" href={`#/jobs/slip/${j.slip.id}`}>See your CV</a>
            : !busy && <button className="btn ghost" onClick={() => act('Preparing your CV: about 10 minutes.', () => api.tailor(j.id))}>Tailor CV</button>}
          <button className="btn reject" onClick={() => setAsk('reason')}>Not for me</button>
        </>}
      </div>
    </article>
  );
}
