import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, useLive } from './api';
import { Icon } from './parts/Icon';
import { DispatchLog } from './parts/DispatchLog';
import { Jobs } from './views/Jobs';
import { Applied } from './views/Applied';
import { Settings } from './views/Settings';
import { Agents } from './views/Agents';
import { Help } from './views/Help';
import { JobSheet } from './views/JobSheet';
import { SlipSheet } from './views/SlipSheet';
import { getTheme, setTheme, type Theme } from './theme';

// Hash routes keep the desk a single static bundle the Node server can serve as-is.
// A sheet (job or slip) can open over any view, at any depth: #/jobs/job/abc123
export type Route = { view: string; id?: string; sheet?: { kind: 'job' | 'slip'; id: string }; base: string };

// Addresses from the old desk (bookmarks, phone alerts) still land in the right place.
const MOVED: Record<string, string> = { today: 'jobs', review: 'jobs', find: 'jobs', matches: 'jobs', companies: 'jobs', applications: 'applied', pipeline: 'applied', interviews: 'applied', profile: 'settings', sources: 'settings', contacts: 'settings' };

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] && MOVED[parts[0]]) {
    const from = parts[0];
    parts[0] = MOVED[from];
    if (from === 'sources' || from === 'contacts') parts.splice(1, 0, from);
    // An old "review/<id>" or "find/<company>" had its own second part, which no screen has now.
    else if (parts[0] !== 'settings' && parts[1] && parts[1] !== 'job' && parts[1] !== 'slip') parts.splice(1, 1);
  }
  const at = parts.findIndex((p, i) => i > 0 && (p === 'job' || p === 'slip') && parts[i + 1]);
  const head = at === -1 ? parts : parts.slice(0, at);
  return {
    view: head[0] || 'jobs',
    id: head[1],
    sheet: at === -1 ? undefined : { kind: parts[at] as 'job' | 'slip', id: parts[at + 1] },
    base: `#/${head.join('/') || 'jobs'}`,
  };
}
export function go(path: string) { window.location.hash = path; }

function useRoute() {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

type Toast = { text: string; error?: boolean } | null;
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

const NAV = [
  { view: 'jobs', label: 'Jobs', icon: 'match' },
  { view: 'applied', label: 'Applied', icon: 'pipeline' },
  { view: 'settings', label: 'Settings', icon: 'sources' },
];

export function App() {
  const route = useRoute();
  const [toast, setToast] = useState<Toast>(null);
  const [drawer, setDrawer] = useState(false);
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const show = useCallback((text: string, error = false) => {
    setToast({ text, error });
    window.setTimeout(() => setToast(null), error ? 6000 : 2800);
  }, []);
  const { data: today } = useLive(api.today, [], (m) => Boolean(m.queueChanged || m.runs || m.jobsChanged));
  const { data: cfg } = useLive(api.config, [], () => false);
  const { data: feed } = useLive(api.feed, [], (m) => Boolean(m.queueChanged || m.jobsChanged));
  const todo = (today?.queue.filter((q) => q.kind !== 'application').length ?? 0) + (today?.quiet?.length ?? 0);
  const running = (today?.running ?? []).length;
  const count = (v: string) => (v === 'jobs' ? feed?.today.length ?? 0 : v === 'applied' ? todo : 0);
  const pickTheme = (t: Theme) => { setTheme(t); setThemeState(t); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Sheets layer over the current view: #/applied/slip/12, #/jobs/job/abc
  const sheet = route.sheet?.kind === 'slip' ? <SlipSheet id={Number(route.sheet.id)} back={route.base} />
    : route.sheet?.kind === 'job' ? <JobSheet id={route.sheet.id} back={route.base} /> : null;
  const masthead = <a className="masthead" href="#/jobs">Giggle<i>Gig</i></a>;

  return (
    <ToastCtx.Provider value={show}>
      <div className="mobile-top">
        {masthead}
        <span className="sp" />
        <button className="rail-btn" onClick={() => setDrawer(true)}><span className={`live-dot${running ? ' on' : ''}`} />Activity</button>
      </div>
      <div className="shell">
        <nav className="rail" aria-label="Desk">
          {masthead}
          <div className="masthead-sub">Situations vacant · {new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}<br />{cfg?.profile?.name ?? 'Your job search'}</div>
          {NAV.map((n) => (
            <a key={n.view} className="nav" href={`#/${n.view}`} aria-current={route.view === n.view ? 'page' : undefined}>
              <Icon name={n.icon} size={18} />
              {n.label}
              {count(n.view) > 0 && <span className="count">{count(n.view)}</span>}
            </a>
          ))}
          <span className="spacer" />
          <div className="rail-foot">
            <a className="rail-btn" href="#/help" aria-current={route.view === 'help' ? 'page' : undefined}>Help</a>
            <button className="rail-btn" onClick={() => setDrawer(true)}>
              <span className={`live-dot${running ? ' on' : ''}`} />Activity{running ? ` · ${running} running` : ''}
            </button>
            <div className="theme-switch" role="group" aria-label="Theme">
              {(['system', 'light', 'dark'] as Theme[]).map((t) => (
                <button key={t} aria-pressed={theme === t} onClick={() => pickTheme(t)}>{t === 'system' ? 'Auto' : t === 'light' ? 'Light' : 'Dark'}</button>
              ))}
            </div>
          </div>
        </nav>
        <main className="page">
          {route.view === 'jobs' && <Jobs />}
          {route.view === 'applied' && <Applied />}
          {route.view === 'settings' && <Settings tab={route.id} />}
          {route.view === 'agents' && <Agents runId={route.id ? Number(route.id) : undefined} />}
          {route.view === 'help' && <Help />}
        </main>
      </div>
      {drawer && (
        <div className="drawer-wrap" role="dialog" aria-modal="true" aria-label="Activity">
          <button className="scrim" aria-label="Close" onClick={() => setDrawer(false)} />
          <div className="drawer">
            <div className="top"><span className="sp" style={{ flex: 1 }} /><button className="iconbtn" aria-label="Close" onClick={() => setDrawer(false)}><Icon name="close" size={18} /></button></div>
            <DispatchLog title="Activity" limit={14} />
          </div>
        </div>
      )}
      {sheet}
      {toast && <div className={`toast${toast.error ? ' error' : ''}`} role="status">{toast.text}</div>}
    </ToastCtx.Provider>
  );
}
