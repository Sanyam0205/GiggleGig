import { useEffect, useState } from 'react';
import { api, ago, type ReferralKit } from '../api';
import { useToast } from '../App';

const copy = async (t: string, ok: string, toast: (m: string, e?: boolean) => void) => {
  try { await navigator.clipboard.writeText(t); toast(ok); } catch { toast('Copy failed: select the text and copy it', true); }
};

/** Who to ask for a referral at this company and what to say. It drafts and queues; the owner sends it from LinkedIn. */
export function Referral({ jobId, company, compact = false }: { jobId: string; company: string; compact?: boolean }) {
  const toast = useToast();
  const [kit, setKit] = useState<ReferralKit | null>(null);
  const [name, setName] = useState('');
  const [li, setLi] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.referralKit(jobId).then((k) => { setKit(k); setBody((b) => b || k.draft.ask); }).catch(() => setKit(null));
  useEffect(() => { setKit(null); setBody(''); setName(''); setLi(''); load(); }, [jobId]);
  if (!kit) return null;

  async function queue() {
    setBusy(true);
    try {
      await api.referralLog(jobId, { name, linkedin: li || undefined, body });
      toast('Queued under Applied as a referral ask. Send it from LinkedIn, then mark it sent: nudges are scheduled for day 4 and 9.');
      setName(''); setLi(''); load();
    } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  }
  const open = kit.asks.filter((a) => a.kind === 'referral' && a.status !== 'rejected').length;
  return (
    <section className="referral">
      <h3>Referral at {company}{open > 0 ? ` · ${open} ask${open === 1 ? '' : 's'} in motion` : ''}</h3>
      {kit.contacts.length > 0 && (
        <div style={{ marginBottom: 8 }}>
          {kit.contacts.slice(0, 4).map((c) => (
            <div key={c.id} className="li"><span>{c.linkedin ? <a href={c.linkedin} target="_blank" rel="noreferrer">{c.name}</a> : c.name}<span className="sub block">{c.role ?? ''} · {c.relationship}{c.last_contact_at ? ` · last ${ago(c.last_contact_at)}` : ''}</span></span></div>
          ))}
        </div>
      )}
      {kit.contacts.length === 0 && <p className="muted small">Nobody you know here yet. Find one or two people below, then queue the ask.</p>}
      <div className="chips" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {kit.links.slice(0, compact ? 4 : 6).map((l) => <a key={l.url} className="btn ghost small" href={l.url} target="_blank" rel="noreferrer" title={l.why}>{l.label}</a>)}
      </div>
      <div className="row" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
        <input placeholder="Person's name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Person's name" />
        <input placeholder="Their LinkedIn URL (optional)" value={li} onChange={(e) => setLi(e.target.value)} aria-label="LinkedIn URL" style={{ flex: 1, minWidth: 200 }} />
      </div>
      <textarea rows={compact ? 5 : 7} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Referral message" style={{ width: '100%' }} />
      <p className="small muted">Fill the [bracket] with one real project line. Nothing is sent from here.</p>
      <div className="acts">
        <button className="btn frank" disabled={busy || name.trim().length < 2} onClick={queue}>Queue this ask</button>
        <button className="btn ghost" onClick={() => copy(kit.draft.connectionNote.replace(/Hi [^,]+,/, `Hi ${name.split(' ')[0] || '[Name]'},`), 'Connection note copied (under 300 characters).', toast)}>Copy connection note</button>
        <button className="btn ghost" onClick={() => copy(body, 'Message copied.', toast)}>Copy message</button>
      </div>
    </section>
  );
}
