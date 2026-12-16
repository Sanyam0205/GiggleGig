import { api, useLive } from '../api';
import { Markdown } from '../parts/Markdown';

/** The user guide (GUIDE.md, the same text that ships in the folder) and what this copy is. */
export function Help() {
  const { data } = useLive(api.guide, [], () => false);
  return (
    <>
      <header className="head"><h1>Help</h1><span className="meta">The guide, and about this copy</span></header>
      <section className="source">
        <h3>About</h3>
        <p className="muted">GiggleGig{data?.version ? ` ${data.version}` : ''} runs entirely on this computer, with your own Claude Code sign-in and your own data. It drafts; you decide and send.
          Licences are in the LICENSES file in the GiggleGig folder.</p>
      </section>
      {data && <div className="paper report" style={{ maxHeight: 'none' }}><Markdown text={data.text} /></div>}
    </>
  );
}
