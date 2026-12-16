import { useState } from 'react';
import { ago, api } from '../api';
import { useToast } from '../App';

interface Board { key: string; name: string; enabled: boolean; urls: string[]; maxPages: number; runsPerDay: number; paused?: string; pausedAt?: string; runs?: string[] }

const WARNING = 'This board may forbid automated access in its terms. GiggleGig reads it slowly in a visible window and never signs in, but a block on your connection or account is still possible, and it is your risk. Switch it on?';

/** Boards that block scraping, read in a visible window only when the user presses Read now (D31). */
export function BrowserBoards({ boards, running, refresh }: { boards: Board[]; running: boolean; refresh: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [urls, setUrls] = useState('');
  async function change(b: object, ok?: string) {
    try { await api.browserBoards(b); refresh(); if (ok) toast(ok); } catch (e: any) { toast(e.message, true); }
  }
  async function read() {
    try { await api.scoutOne('browser'); toast('A browser window opens and reads each board slowly. Leave it be; it closes itself.'); refresh(); } catch (e: any) { toast(e.message, true); }
  }
  const ready = boards.some((b) => b.enabled && !b.paused);
  return (
    <section className="source">
      <div className="source-head">
        <div><h3>Boards read in a browser window</h3>
          <p className="muted">For boards that block the other sources. Paste the address of a search you ran yourself on the board. GiggleGig opens it in a visible window with a fresh profile that is never signed in, reads at most {boards[0]?.maxPages ?? 2} result pages slowly, and stops at any sign-in page or CAPTCHA. It never clicks Apply, Save or anything else. It runs only when you press Read now, at most once a day per board.</p></div>
        <span className="sp" />
        <button className="btn ghost" disabled={!ready || running} onClick={read}>{running ? <><span className="spin" /> Reading…</> : 'Read now'}</button>
      </div>
      {boards.map((b) => (
        <div key={b.key} className="li" style={{ alignItems: 'flex-start' }}>
          <span style={{ flex: 1 }}>
            <b>{b.name}</b>
            <span className="sub block">{b.urls.length} search page{b.urls.length === 1 ? '' : 's'} · {b.runs?.length ? `last read on ${b.runs[b.runs.length - 1]}` : 'never read'}</span>
            {b.paused && <span className="notice small block" role="alert" style={{ marginTop: 4 }}>Paused {b.pausedAt ? ago(b.pausedAt) : ''}: {b.paused}. Visit the board yourself in your own browser before you resume it.</span>}
          </span>
          {b.paused && <button className="btn ghost" onClick={() => change({ action: 'resume', key: b.key }, `${b.name} resumed.`)}>Resume</button>}
          <label className="small"><input type="checkbox" checked={b.enabled} onChange={(e) => { if (!e.target.checked || window.confirm(WARNING)) change({ action: 'toggle', key: b.key, enabled: e.target.checked }); }} /> On</label>
          <button className="btn ghost" onClick={() => change({ action: 'remove', key: b.key })}>Remove</button>
        </div>
      ))}
      <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Board name" aria-label="Board name" />
        <textarea className="msg short" rows={2} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="Search result addresses, one per line (page 1, page 2)" aria-label="Search result addresses" />
        <div><button className="btn ghost" disabled={!name.trim() || !urls.trim()} onClick={() => change({ action: 'save', name, urls }, 'Board saved, switched off. Switch it on when you are ready.').then(() => { setName(''); setUrls(''); })}>Add board</button></div>
      </div>
    </section>
  );
}
