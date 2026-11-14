import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';

const LABEL: Record<string, string> = {
  firstName: 'First name', lastName: 'Last name', fullName: 'Full name', email: 'Email', phone: 'Phone', city: 'City',
  country: 'Country', location: 'Location', linkedin: 'LinkedIn', website: 'Website', github: 'GitHub',
};

type Fill = Awaited<ReturnType<typeof api.fillPlan>>;

/** What the assisted fill will do, shown before anything opens; then, after a run, what it left for you. */
export function FillPreview({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Fill | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.fillPlan(jobId).then(setD).catch((e) => toast(e.message, true)); }, [jobId]);

  async function start() {
    if (!d?.plan.queueId) return;
    setBusy(true);
    try { await api.startFill(jobId, d.plan.queueId); toast('Opening the application in a browser window. You move through it and submit it yourself.'); onClose(); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }

  const p = d?.plan;
  const left = (d?.log?.pages ?? []).flatMap((pg) => pg.left);
  return (
    <div className="drawer-wrap" role="dialog" aria-modal="true" aria-label="Prepare application">
      <button className="scrim" aria-label="Close" onClick={onClose} />
      <div className="drawer" style={{ maxWidth: 640 }}>
        <h2>Prepare application</h2>
        {!p ? <p className="muted">Loading…</p> : (
          <>
            <p className="muted small">
              Opens the {p.provider === 'generic' ? '' : `${p.provider} `}application in a browser window that keeps this candidate's sign-ins. It fills the fields below
              and attaches the CV. It never clicks anything: you move through the form, check it, and submit it yourself. It stops and tells you when a page needs you
              (a CAPTCHA, a sign-in, a code, the review page). Passwords and codes are never stored or logged.
            </p>
            <h3>It will fill</h3>
            {Object.keys(p.values).length === 0 ? <p className="muted small">Nothing: the profile has no contact details yet.</p> : (
              <dl className="prefs">{Object.entries(p.values).map(([k, v]) => <><dt key={`k${k}`}>{LABEL[k] ?? k}</dt><dd key={`v${k}`}>{v}</dd></>)}</dl>
            )}
            <p className="small">CV attached: {p.resume ?? 'none yet'}</p>
            <h3>Always left for you</h3>
            <p className="small muted">{p.alwaysBlank.join(' · ')}. Plus any question the profile does not answer and any list to choose from.</p>
            {left.length > 0 && (
              <>
                <h3>Left blank last time</h3>
                <ul className="plain small">{left.map((x, i) => <li key={i}><b>{x.label}</b> — {x.reason}</li>)}</ul>
                {d?.log?.message && <p className="notice small">{d.log.message}</p>}
              </>
            )}
            {p.problems.length > 0 && <div className="notice small" role="alert">{p.problems.map((x) => <p key={x}>{x}</p>)}</div>}
            <div className="actions" style={{ marginTop: 14 }}>
              <button className="btn frank" disabled={busy || p.problems.length > 0} onClick={start}>{busy ? <span className="spin" /> : null}Open and fill</button>
              <button className="btn ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
