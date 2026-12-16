import { api } from '../api';
import { useToast } from '../App';

/** A flagged posting, and anything in it that may rule the candidate out. */
export function Gates({ job }: { job: any }) {
  const toast = useToast();
  const trust = async () => {
    try { await api.trustPosting(job.id); toast('Marked as fine. Agents can read this posting now.'); } catch (e: any) { toast(e.message, true); }
  };
  return <>
    {job.flagged && (
      <div className="notice small" role="alert" style={{ marginTop: 8 }}>
        <b>Kept from the agents:</b> this posting {job.flagged}. Read it yourself before you do anything with it.{' '}
        <button className="link" onClick={trust}>I read it, the posting is fine</button>
      </div>
    )}
    {(job.gates ?? []).map((g: { gate: string; reason: string }, i: number) => (
      <p key={i} className="notice small" style={{ marginTop: 8 }}><b>Check {g.gate}:</b> {g.reason}</p>
    ))}
  </>;
}
