import { api, useLive } from '../api';
import { useToast } from '../App';

const STEPS: Record<string, { title: string; how: string; href?: string }> = {
  claude: { title: 'Sign in to Claude Code', how: 'The agents that review roles and write drafts run through it. Open a terminal, run claude, and sign in. Then check again.' },
  resume: { title: 'Add your resume', how: 'In Settings, press Upload a new resume. Your profile is built from it in a few minutes.', href: '#/settings' },
  facts: { title: 'Answer what the resume does not say', how: 'Settings asks for the facts the app will not guess, such as your country and currency.', href: '#/settings' },
  search: { title: 'Run your first search', how: 'Every enabled source is searched and each new role gets a quick review.' },
};

/** Shown on Jobs until the first search has run: what is left before GiggleGig can work. */
export function GettingStarted() {
  const toast = useToast();
  const { data, refresh } = useLive(api.setup, [], (m) => Boolean(m.runs));
  // A lost sign-in on a working setup has its own notice on Jobs.
  if (!data || data.steps.every((s) => s.done || s.key === 'claude')) return null;
  const ready = data.steps.filter((s) => s.key !== 'search').every((s) => s.done);
  async function search() {
    try { await api.start('auto'); toast('Searching every source. Good matches appear here.'); refresh(); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <section className="source" aria-label="Getting started">
      <div className="source-head"><div><h3>Getting started</h3><p className="muted">Four steps before the first search. The <a href="#/help">guide</a> explains each.</p></div></div>
      <ol style={{ margin: '8px 0 0', paddingLeft: 20 }}>
        {data.steps.map((s) => {
          const step = STEPS[s.key];
          return (
            <li key={s.key} style={{ marginBottom: 8 }}>
              <b>{s.done ? '✓ ' : ''}{step.title}</b>
              {!s.done && <span className="sub block">{step.how}{s.detail ? ` (${s.detail})` : ''}</span>}
              {!s.done && s.key === 'claude' && <button className="btn ghost" style={{ marginTop: 4 }} onClick={() => api.setup(true).then(refresh)}>Check again</button>}
              {!s.done && step.href && <a className="small" href={step.href}> Go to Settings</a>}
              {!s.done && s.key === 'search' && <button className="btn frank" style={{ marginTop: 4 }} disabled={!ready} onClick={search}>Search everything now</button>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
