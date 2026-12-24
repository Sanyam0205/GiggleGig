import { useEffect, useState } from 'react';
import { api, useLive } from '../api';
import { useToast } from '../App';
import { Sources } from './Sources';
import { Contacts } from './Contacts';
import { Grow, NeedsYou, UsageAndData } from './Profile';

const MORE = [{ key: 'sources', label: 'All sources and alerts' }, { key: 'grow', label: 'Grow your profile' }, { key: 'contacts', label: 'Contacts' }, { key: 'usage', label: 'Usage, backups and phone' }];

/** Settings: what runs by itself, your resume and your rules on one page. Everything else is one step deeper. */
export function Settings({ tab }: { tab?: string }) {
  const more = MORE.find((m) => m.key === tab);
  if (more) return (
    <>
      <header className="head"><h1>{more.label}</h1><span className="sp" /><a className="btn ghost small" href="#/settings">Back to Settings</a></header>
      {tab === 'sources' && <Sources embedded />}{tab === 'grow' && <Grow />}{tab === 'contacts' && <Contacts embedded />}{tab === 'usage' && <UsageAndData />}
    </>
  );
  return (
    <>
      <header className="head"><h1>Settings</h1></header>
      <NeedsYou />
      <div className="settings"><Automatic /><Resume /><Rules /><Where />
        <section className="source"><h3>More</h3><p className="more-links">{MORE.map((m) => <a key={m.key} href={`#/settings/${m.key}`}>{m.label}</a>)}</p></section>
      </div>
    </>
  );
}

function Automatic() {
  const toast = useToast();
  const { data, refresh } = useLive(api.feed, [], (m) => Boolean(m.runs));
  if (!data) return null;
  const a = data.auto;
  const save = async (patch: object) => { try { await api.settings(patch); refresh(); toast('Saved.'); } catch (e: any) { toast(e.message, true); } };
  return (
    <section className="source">
      <div className="source-head">
        <div><h3>Works by itself</h3><p className="muted">While the desk is open it searches, drops what does not fit, checks that jobs are still open and prepares CVs. It never applies or sends anything: that is always you.</p></div>
        <span className="sp" />
        <label className="switch"><input type="checkbox" checked={a.enabled} onChange={(e) => save({ auto: { enabled: e.target.checked } })} /><span aria-hidden="true" /><span className="sr-only">Automatic search</span></label>
      </div>
      <div className="form-row">
        <label>Search every<select className="field" value={a.everyHours} onChange={(e) => save({ auto: { everyHours: Number(e.target.value) } })}>{[...new Set([3, 6, 12, 24, a.everyHours])].sort((x, y) => x - y).map((h) => <option key={h} value={h}>{h} hours</option>)}</select></label>
        <label>Jobs shown at once<select className="field" value={a.perDay} onChange={(e) => save({ auto: { perDay: Number(e.target.value) } })}>{[...new Set([5, 10, 15, 20, a.perDay])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>CVs prepared a day<select className="field" value={a.tailor ? a.tailorPerDay : 0} onChange={(e) => { const n = Number(e.target.value); save({ auto: { tailorPerDay: n }, automation: { tailor: n ? 'auto' : 'manual' } }); }}>{[0, 1, 2, 3, 5].map((n) => <option key={n} value={n}>{n || 'None, I press Tailor'}</option>)}</select></label>
      </div>
    </section>
  );
}

function Resume() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data: candidate } = useLive(() => api.candidate(), [], (m) => Boolean(m.runs));
  async function upload(e: React.ChangeEvent<HTMLInputElement>, mode: 'update' | 'new-candidate') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const confirm = mode === 'new-candidate' ? window.prompt('This wipes every job, status and note (a backup is taken first). Type NEW CANDIDATE to continue.') ?? '' : undefined;
    if (mode === 'new-candidate' && confirm !== 'NEW CANDIDATE') return;
    setBusy(true);
    try { await api.uploadResume(file, mode, confirm); toast('Rebuilding your profile from this resume.'); } catch (err: any) { toast(err.message, true); } finally { setBusy(false); }
  }
  return (
    <section className="source">
      <h3>Your resume</h3>
      <p className="muted">Every CV is built from it and checked against it. Uploading a new one keeps your jobs and applications.</p>
      <div className="row-actions">
        <label className={`btn frank${busy ? ' disabled' : ''}`}>{busy ? <span className="spin" /> : null}Upload a new resume<input type="file" accept=".pdf,.docx,.txt,.md" disabled={busy} onChange={(e) => upload(e, 'update')} hidden /></label>
        <label className="link small">Start over for someone else<input type="file" accept=".pdf,.docx,.txt,.md" disabled={busy} onChange={(e) => upload(e, 'new-candidate')} hidden /></label>
      </div>
      {candidate?.state === 'intake' && <p className="notice small" style={{ marginTop: 10 }}>Rebuilding the profile. Searching is paused until it is ready.</p>}
      {candidate?.state === 'failed' && <p className="notice small" style={{ marginTop: 10 }}>The last upload failed: {candidate.error}</p>}
    </section>
  );
}

function Rules() {
  const toast = useToast();
  const { data: cfg, refresh } = useLive(api.config, [], () => false);
  const s = cfg?.search;
  const [f, setF] = useState<{ years: string; pay: string; cities: string; never: string; roles: string } | null>(null);
  useEffect(() => { if (s) setF({ years: String(s.fit?.maxYears ?? ''), pay: String(s.preferences?.minAnnualSalary ?? ''), cities: (s.fit?.officeLocations ?? []).join(', '), never: (s.titleExclude ?? []).join(', '), roles: (s.queries ?? []).join(', ') }); }, [s]);
  if (!f) return null;
  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const save = async () => {
    try {
      await api.settings({ rules: { maxYears: f.years.trim() === '' ? null : Number(f.years), minAnnualSalary: f.pay.trim() === '' ? null : Number(f.pay), officeLocations: list(f.cities), titleExclude: list(f.never), queries: list(f.roles) } });
      refresh(); toast('Saved. The next search uses these rules.');
    } catch (e: any) { toast(e.message, true); }
  };
  const field = (k: keyof typeof f, label: string, hint: string, wide = false) => (
    <label className={wide ? 'wide' : ''}>{label}{wide ? <textarea className="msg short" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /> : <input className="field" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} inputMode={k === 'cities' ? 'text' : 'numeric'} />}<span className="small muted">{hint}</span></label>
  );
  return (
    <section className="source">
      <h3>Your rules</h3>
      <p className="muted">A job that breaks one never reaches your list. {s.remote?.only ? 'Remote jobs open to your country are always in.' : ''}</p>
      <div className="form-row">
        {field('years', 'Most years a job may ask', 'Jobs asking for more are dropped')}
        {field('pay', `Lowest yearly pay${s.preferences?.currency ? ` (${s.preferences.currency})` : ''}`, 'Jobs that state no pay still show')}
        {field('cities', 'Cities where office work is fine', 'Separate with commas')}
      </div>
      <details><summary>Job titles</summary>
        <div className="form-row">{field('roles', 'Search for', 'Separate with commas', true)}{field('never', 'Never show titles with', 'Separate with commas', true)}</div>
      </details>
      <div className="row-actions"><button className="btn" onClick={save}>Save rules</button></div>
    </section>
  );
}

function Where() {
  const { data } = useLive(api.sources, [], (m) => Boolean(m.runs));
  if (!data) return null;
  const health = data.lastScout?.health ?? {};
  const on = data.platforms.filter((p) => p.enabled && p.key !== 'manual' && !['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters'].includes(p.key) && (p.found > 0 || health[p.key] || p.key === 'boards'));
  return (
    <section className="source">
      <h3>Where it looks</h3>
      <p className="muted">Curated boards and company career pages only. Links to {(data.blockedSites ?? []).slice(0, 4).map((b) => b.replace(/\.com$/, '')).join(', ') || 'no site'} are {data.blockedSites?.length ? 'always dropped' : 'excluded'}.</p>
      <table className="ledger compact"><thead><tr><th>Board</th><th className="r">Found</th><th className="r">Fit your rules</th><th className="r">Good matches</th><th>Last run</th></tr></thead>
        <tbody>{on.map((p) => { const h = health[p.key === 'boards' ? 'ats' : p.key]; return (
          <tr key={p.key}><td className="t">{p.name}</td><td className="r">{p.found}</td><td className="r">{p.passed}</td><td className="r">{p.matched}</td><td className={h?.error ? 'err' : 'sub'}>{h ? (h.error ? 'Could not be read' : `${h.found} read`) : 'Not yet'}</td></tr>); })}</tbody></table>
    </section>
  );
}
