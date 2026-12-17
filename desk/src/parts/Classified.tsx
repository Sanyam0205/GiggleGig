import { formatPay, money, type MatchRow } from '../api';
import { platformName } from './platform';

/** One number for a role however far it got: the full evaluation, else the quick review, else the legacy 0–100 fit. */
/** Fit on the 1–5 scale, from fit_score: the one score the desk filters and sorts on (decision 3; fit_score = score5 × 20). */
export const fitOf = (j: MatchRow): number | null => (j.fit_score != null ? j.fit_score / 20 : null);

/** The box's rule weight is its fit: the strongest roles are the heaviest boxes on the page. */
export const weightOf = (f: number | null) => (f == null ? 'w3' : f >= 4.5 ? 'w5' : f >= 4 ? 'w4' : 'w3');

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
        {appliedHere!.map((o, i) => <span key={o.id}>{i > 0 && ', '}<a href={`#/applications/job/${o.id}`}>{o.title}</a> ({o.status.replace(/-/g, ' ')})</span>)}
      </p>
    )}
  </>;
}

const CLOSED = ['skipped', 'rejected', 'withdrawn'];
const BUSY: Record<string, string> = {
  evaluating: 'Evaluating', tailoring: 'Tailoring', 'awaiting-approval': 'CV ready', approved: 'Approved', applied: 'Applied',
  interviewing: 'Interviewing', offer: 'Offer',
};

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

/** Years the posting asks for, read from its own text ("2+ years", "1-3 yrs"); null when it doesn't say. */
export function yearsAsked(text?: string | null): { min: number; max?: number } | null {
  const m = (text ?? '').match(/(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+\w+){0,3}\s+experience|experience[^.\n]{0,30}?(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)/i);
  if (!m) return null;
  const min = Number(m[1] ?? m[3]); const max = m[2] ?? m[4];
  return min > 20 ? null : { min, max: max ? Number(max) : undefined };
}
export const yearsLabel = (y: { min: number; max?: number } | null) => (y ? (y.max ? `${y.min}–${y.max} yrs` : `${y.min}+ yrs`) : 'Not stated');

const WORLDWIDE = /worldwide|anywhere|global/i;

export interface Rules { floor?: number; currency?: string; experience?: string; country?: string; locations?: string[] }

/** The checks a quick-reviewed role can be held to before a full evaluation: where, pay, years, description. Only against what the profile states. */
export function quickChecks(j: MatchRow, description: string | null | undefined, rules: Rules) {
  const loc = j.location ?? '';
  const out: { criterion: string; status: 'met' | 'unmet' | 'unknown' }[] = [];
  const home = [rules.country, ...(rules.locations ?? [])].filter((p): p is string => Boolean(p));
  const atHome = home.some((p) => loc.toLowerCase().includes(p.toLowerCase()));
  const here = rules.country || 'your locations';
  const where = placeOf(j)?.replace(/^Remote( · )?/, '');
  if (isRemote(j)) {
    out.push(WORLDWIDE.test(loc) || atHome ? { criterion: `Remote, open to ${here}`, status: 'met' }
      : where && home.length ? { criterion: `Remote, limited to ${where}`, status: 'unmet' }
        : { criterion: 'Remote; the countries it hires in are not stated', status: 'unknown' });
  } else {
    out.push(!loc ? { criterion: 'Location not stated', status: 'unknown' }
      : !home.length ? { criterion: `Office in ${placeOf(j)}; your country is not set on Profile`, status: 'unknown' }
        : atHome ? { criterion: `Office in ${here} (${placeOf(j)})`, status: 'met' } : { criterion: `Office outside ${here} (${placeOf(j)})`, status: 'unmet' });
  }
  if (rules.floor) {
    const floor = money(rules.floor, rules.currency);
    const same = Boolean(j.currency && rules.currency) && j.currency!.toUpperCase() === rules.currency!.toUpperCase();
    const top = same ? (j.salary_max ?? j.salary_min) : null;
    out.push(top ? { criterion: top >= rules.floor ? `Pay reaches your ${floor} floor` : `Pay tops out below your ${floor} floor`, status: top >= rules.floor ? 'met' : 'unmet' }
      : { criterion: payOf(j) ? `Pay stated as ${payOf(j)}; check it against ${floor}` : `Pay not stated; your floor is ${floor}`, status: 'unknown' });
  }
  const y = yearsAsked(description);
  const cap = Number((rules.experience ?? '').split(/[-–]/).pop()) || null;
  out.push(!y ? { criterion: 'Years of experience not stated', status: 'unknown' } : { criterion: `Asks ${yearsLabel(y)}${cap ? `; you are aiming at ${rules.experience} years` : ''}`, status: cap == null || y.min <= cap ? 'met' : 'unmet' });
  return out;
}

/** A description as paragraphs: keeps its own line breaks and restores the ones lost where sentences ran together. */
export function JdText({ text }: { text: string }) {
  const paras = text.replace(/\r/g, '')
    .replace(/([a-z0-9)%][.!?:])([A-Z][a-z])/g, '$1\n$2')
    .split(/\n\s*\n|\n(?=\s*[-•*▪]\s)|\n/).map((s) => s.trim()).filter(Boolean);
  return <div className="jd">{paras.map((p, i) => <p key={i} className={/^[-•*▪]\s/.test(p) ? 'li' : i === 0 && p.length <= 160 ? 'lede' : undefined}>{p.replace(/^[-•*▪]\s*/, '')}</p>)}</div>;
}

export function Classified({ j, selected, onOpen, picked, onPick }: {
  j: MatchRow; selected?: boolean; onOpen: () => void; picked?: boolean; onPick?: (on: boolean) => void;
}) {
  const fit = fitOf(j);
  const pay = payOf(j);
  const where = placeOf(j);
  const reason = j.report_num ? (j.rationale ?? j.nextAction) : j.triage?.reason ?? j.rationale;
  const sources = [...new Set<string>(JSON.parse(j.sources || '[]').map(platformName))];
  const jd = (j as any).jd_status as string | undefined;
  const age = postedAge(j);
  const due = deadlineLabel(j.deadline);
  const applied = Boolean(j.appliedHere?.length);
  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={selected ?? false}
      className={`ad ${weightOf(fit)}${CLOSED.includes(j.status) ? ' closed' : ''}`}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      data-id={j.id}
    >
      <div className="ad-head">
        <h2>{j.title}</h2>
        {onPick && (
          <input className="pick" type="checkbox" checked={picked ?? false} aria-label={`Pick ${j.title}`}
            onClick={(e) => e.stopPropagation()} onChange={(e) => onPick(e.target.checked)} />
        )}
      </div>
      <div className="by">{j.company}{sources.length ? <span> · via {sources.slice(0, 2).join(', ')}</span> : null}</div>
      {reason && <p>{reason}</p>}
      <div className="row">
        <span>{[where || 'Location not stated', pay].filter(Boolean).join(' · ')} · <span className={`age${age.days <= 3 ? ' fresh' : age.days > 14 ? ' old' : ''}`} title={age.estimated ? 'The board gave no date: counted from when this app first saw it' : 'Posted'}>{age.estimated ? 'seen ' : 'posted '}{age.label}</span></span>
        {fit != null && <span className="fit">{fit.toFixed(1)}<small>{j.report_num ? 'of 5' : 'review'}</small></span>}
      </div>
      {(BUSY[j.status] || j.decision || due || applied || (jd && jd !== 'full') || CLOSED.includes(j.status)) && (
        <div className="flags">
          {due && <span className="tag red" title={`Last date to apply: ${j.deadline}`}>{due}</span>}
          {applied && <span className="tag ink" title={j.appliedHere!.map((o) => `${o.title} (${o.status})`).join('; ')}>Applied here before</span>}
          {BUSY[j.status] && <span className="tag violet">{BUSY[j.status]}</span>}
          {j.decision && <span className={`tag ${j.decision === 'Apply' ? 'red' : 'ink'}`}>{j.decision}</span>}
          {jd && jd !== 'full' && <span className="jd-flag">JD {jd === 'missing' ? 'not found' : 'incomplete'}</span>}
          {CLOSED.includes(j.status) && <span className="tag ink">{j.status}</span>}
        </div>
      )}
    </div>
  );
}

/** A column of classifieds that open the full job sheet (Today, company pages). */
export function ClassifiedList({ rows, base }: { rows: MatchRow[]; base: string }) {
  return (
    <div className="cols" role="listbox" aria-label="Roles">
      {rows.map((j) => <Classified key={j.id} j={j} onOpen={() => { window.location.hash = `${base}/job/${j.id}`; }} />)}
    </div>
  );
}
