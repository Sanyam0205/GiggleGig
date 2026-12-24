// What a role's row and sheet say about it: fit, age, deadline, pay and place.
import { formatPay, type MatchRow } from '../api';

/** Fit on the 1–5 scale, from fit_score: the one score the desk filters and sorts on (decision 3; fit_score = score5 × 20). */
export const fitOf = (j: MatchRow): number | null => (j.fit_score != null ? j.fit_score / 20 : null);

/** When the posting went live: the date the board gave, else when this app first saw it (marked as an estimate). */
export function postedAge(j: { posted_at?: string | null; first_seen: string }): { days: number; label: string; estimated: boolean } {
  const t = (v: string) => Date.parse(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`);
  const stamp = j.posted_at ?? j.first_seen;
  const days = Math.max(0, Math.floor((Date.now() - t(stamp)) / 86_400_000));
  const label = days === 0 ? 'today' : days === 1 ? '1d ago' : days < 14 ? `${days}d ago` : `${Math.round(days / 7)}w ago`;
  return { days, label, estimated: !j.posted_at };
}

/** "Closes in 3d" when the posting's stated deadline is within a week, "Deadline passed" once it is gone, else nothing. */
export function deadlineLabel(deadline?: string | null): string | null {
  if (!deadline) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [y, m, d] = deadline.split('-').map(Number);
  const days = Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return 'Deadline passed';
  if (days > 7) return null;
  return days === 0 ? 'Closes today' : days === 1 ? 'Closes tomorrow' : `Closes in ${days}d`;
}

/** The same two warnings spelled out, for a role that is open on screen. */
export function RoleWarnings({ deadline, appliedHere }: { deadline?: string | null; appliedHere?: MatchRow['appliedHere'] }) {
  const due = deadlineLabel(deadline);
  return <>
    {due && <p className="notice small" style={{ marginTop: 8 }}><b>{due}.</b> The posting gives {deadline} as the last date to apply.</p>}
    {Boolean(appliedHere?.length) && (
      <p className="notice small" style={{ marginTop: 8 }}>
        <b>You have applied to this company before:</b>{' '}
        {appliedHere!.map((o, i) => <span key={o.id}>{i > 0 && ', '}<a href={`#/applied/job/${o.id}`}>{o.title}</a> ({o.status.replace(/-/g, ' ')})</span>)}
      </p>
    )}
  </>;
}

export const isRemote = (j: MatchRow) => Boolean(j.remote) || /remote|anywhere|worldwide|work from home/i.test(j.location ?? '');

export function payOf(j: MatchRow) {
  return formatPay(j.salary_min, j.salary_max, j.currency) ?? j.advertisedComp ?? null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Where the role is, said once: "Remote · Canada", "Remote · Worldwide", "Toronto". Never "Remote · Remote only". */
export function placeOf(j: MatchRow) {
  const parts = (j.location ?? '').split(/[,/;|]+/).map((p) => p
    .replace(/[()[\]]/g, ' ')
    .replace(/\b(remote|only|work from home|wfh|hybrid|onsite|on-site)\b/gi, ' ')
    .replace(/\s+/g, ' ').replace(/^[-–·:\s]+|[-–·:\s]+$/g, '')).filter(Boolean);
  const seen = [...new Set(parts.map((p) => (p.length <= 3 || /^(apac|emea|latam)$/i.test(p) ? p.toUpperCase() : cap(p.toLowerCase() === p || p.toUpperCase() === p ? p.toLowerCase() : p))))];
  const place = seen.slice(0, 2).join(', ');
  const hybrid = /hybrid/i.test(j.location ?? '');
  if (isRemote(j)) return place ? `Remote · ${place}` : 'Remote';
  return [hybrid ? 'Hybrid' : null, place].filter(Boolean).join(' · ') || null;
}
