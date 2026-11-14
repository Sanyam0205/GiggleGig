import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';

const size = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/**
 * The prepared email, ready to send by hand: copy each part into Gmail (or open Gmail's compose window with the text
 * filled in), attach the files, and press Send there. The app never creates a draft and never sends.
 */
export function DraftPreview({ id, onClose, onSent }: { id: number; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [p, setP] = useState<Awaited<ReturnType<typeof api.emailView>> | null>(null);
  useEffect(() => { api.emailView(id).then(setP).catch((e) => toast(e.message, true)); }, [id]);

  const copyPart = async (name: string, text: string) => toast((await copy(text)) ? `${name} copied.` : 'Copy was blocked by the browser: select the text and copy it.', false);

  return (
    <div className="drawer-wrap" role="dialog" aria-modal="true" aria-label="Email to send from Gmail">
      <button className="scrim" aria-label="Close" onClick={onClose} />
      <div className="drawer" style={{ maxWidth: 640 }}>
        <h2>Send this from Gmail</h2>
        <p className="muted small">GiggleGig prepared this email. It does not create drafts or send anything: copy it into Gmail, attach the files, and send it yourself. Then mark it sent here.</p>
        {!p ? <p className="muted">Loading…</p> : (
          <>
            <dl className="prefs">
              <dt>To</dt><dd className="mono">{p.to || '—'} {p.to && <button className="btn ghost small" onClick={() => copyPart('Address', p.to)}>Copy</button>}</dd>
              <dt>Subject</dt><dd>{p.subject || '—'} {p.subject && <button className="btn ghost small" onClick={() => copyPart('Subject', p.subject)}>Copy</button>}</dd>
            </dl>
            <pre className="msg" style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}>{p.body || 'No message yet: write it on the slip first.'}</pre>
            {p.body && <button className="btn ghost small" onClick={() => copyPart('Message', p.body)}>Copy message</button>}
            <h3 style={{ marginTop: 12 }}>Attach in Gmail</h3>
            {p.files.length === 0 ? <p className="muted small">No files from this job.</p> : (
              <ul className="plain">
                {p.files.map((f) => {
                  const a = p.attachments.find((x) => x.name === f.name);
                  return <li key={f.path}><a href={f.url} download={f.name}>{f.name}</a>{a ? <span className="muted small"> · {size(a.bytes)} · suggested</span> : null}</li>;
                })}
              </ul>
            )}
            {p.problems.length > 0 && <div className="notice small" role="alert">{p.problems.map((x) => <p key={x}>{x}</p>)}</div>}
            <div className="actions" style={{ marginTop: 14 }}>
              <a className="btn frank" href={p.compose} target="_blank" rel="noreferrer">Open Gmail compose</a>
              <button className="btn ghost" onClick={onSent}>I sent it: mark sent</button>
              <button className="btn ghost" onClick={onClose}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
