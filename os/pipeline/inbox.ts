// Inbox watcher: reads recent mail about jobs in the pipeline and moves them without you touching a tracker.
import { db, setJobStatus, withLock } from '../db.ts';
import { GMAIL_READ, runAgent, startRun } from '../agent.ts';
import { loadSearch } from '../config.ts';
import { push } from '../notify.ts';
import { normCompany } from './ingest.ts';
import { addQueue, GMAIL_NOT_CONFIRMED, gmailAcknowledged } from '../store.ts';

const SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          threadId: { type: 'string' },
          company: { type: 'string' },
          role: { type: 'string', description: 'Role title if the email names one' },
          kind: { type: 'string', enum: ['application-received', 'assessment', 'interview', 'recruiter-reply', 'rejection', 'offer', 'other'] },
          summary: { type: 'string', description: 'One line: what happened and what is asked of the candidate' },
          deadline: { type: 'string', description: 'ISO datetime for an OA deadline or interview slot, if stated' },
          from: { type: 'string', description: 'Sender name and address' },
        },
        required: ['threadId', 'company', 'kind', 'summary'],
      },
    },
  },
  required: ['events'],
};

const ACTIVE = ['awaiting-approval', 'approved', 'applied', 'referral-pending', 'referred', 'interviewing', 'offer'];

// Email is external content (agent rule 2), so what it may change is limited (G-39, decided 2026-11-16):
// forward moves on a job already applied for happen on their own; rejections, offers and any move on a job not yet
// applied for wait for the user's approval on a status-change slip; a move backwards never happens.
const TARGET: Record<string, string> = { 'application-received': 'applied', assessment: 'interviewing', interview: 'interviewing', rejection: 'rejected', offer: 'offer' };
const RANK: Record<string, number> = { applied: 1, interviewing: 2, offer: 3 };
const CONFIRM = new Set(['rejected', 'offer']);

/** What an email of this kind may do to a job at this status. */
export function emailMove(status: string, kind: string): { target?: string; how: 'auto' | 'confirm' | 'none' } {
  const target = TARGET[kind];
  if (!target || status === target) return { target, how: 'none' };
  if (CONFIRM.has(target)) return { target, how: 'confirm' };
  const from = RANK[status] ?? 0;
  if (RANK[target] <= from) return { target, how: 'none' };
  return { target, how: from === 0 ? 'confirm' : 'auto' };
}

export function watchInbox() {
  return withLock('inbox', { events: 0, busy: true } as any, watchNow);
}

async function watchNow() {
  const cfg = loadSearch();
  if (!cfg.inbox.enabled) return { skipped: 'inbox watcher is off' };
  if (!gmailAcknowledged().acknowledged) return { skipped: GMAIL_NOT_CONFIRMED };
  const run = startRun('inbox');
  const companies = (db.prepare(`SELECT DISTINCT company FROM jobs WHERE status IN (${ACTIVE.map(() => '?').join(',')})`).all(...ACTIVE) as any[])
    .map((r) => r.company);
  const seen = new Set((db.prepare(`SELECT thread_id FROM inbox_seen WHERE ts >= datetime('now', '-14 days')`).all() as any[]).map((r) => r.thread_id));
  const hours = cfg.inbox.lookbackHours;

  const r = await runAgent<{ events: any[] }>({
    agent: 'inbox:scan',
    tools: GMAIL_READ,
    maxTurns: 20,
    schema: SCHEMA,
    prompt: `You watch the candidate's inbox for hiring activity. Search Gmail for mail from the last ${Math.ceil(hours / 24) || 1} day(s)
(newer_than:${Math.max(1, Math.ceil(hours / 24))}d) that is about the candidate's own job applications:
application confirmations, online assessments (HackerRank, CodeSignal, HackerEarth, Mettl, iMocha), interview scheduling,
recruiter replies, rejections, offers. Ignore job-alert digests and newsletters.
Companies currently in the pipeline: ${companies.join(', ') || 'none yet'} (others count too if clearly about an application).
Already processed, as thread:kind: ${[...seen].slice(-200).join(', ') || 'none'}. Report a thread again only when its newest message means a different kind.
Return one event per thread with its thread id, classified by its newest message. Do not modify, label or reply to anything.`,
  });
  if (!r.ok) { run.finish('inbox scan failed', r.error); return { events: 0 }; }

  const record = db.prepare(`INSERT OR IGNORE INTO inbox_seen (thread_id, kind, company, job_id, summary) VALUES (?, ?, ?, ?, ?)`);
  const jobs = db.prepare(`SELECT id, company, title, status FROM jobs WHERE status IN (${ACTIVE.map(() => '?').join(',')})`).all(...ACTIVE) as any[];
  let applied = 0;
  for (const e of r.data?.events ?? []) {
    // Keyed by thread and kind: the confirmation and the later rejection usually share one thread.
    const key = `${e.threadId}:${e.kind}`;
    if (seen.has(key)) continue;
    const matches = jobs.filter((j) => normCompany(j.company) === normCompany(e.company));
    // The role the email names; otherwise the only job at that company. With several and no role named, alert but move nothing.
    const job = matches.find((j) => e.role && j.title.toLowerCase().includes(String(e.role).toLowerCase().slice(0, 20))) ?? (matches.length === 1 ? matches[0] : undefined);
    record.run(key, e.kind, e.company, job?.id ?? null, e.summary);
    run.log(`${e.kind} · ${e.company}${job ? ` → ${job.title}` : ' (not in pipeline)'} · ${e.summary}`);

    if (job) {
      if (e.kind === 'assessment' || e.kind === 'interview') {
        db.prepare('INSERT INTO interviews (job_id, round, scheduled_at) VALUES (?, ?, ?)').run(job.id, e.kind === 'assessment' ? 'oa' : 'interview', e.deadline ?? null);
      }
      const move = emailMove(job.status, e.kind);
      if (move.how === 'auto') {
        setJobStatus(job.id, move.target!, `email: ${e.summary}`);
        job.status = move.target;
        applied++;
      } else if (move.how === 'confirm') {
        const open = db.prepare(`SELECT 1 FROM queue WHERE kind = 'status-change' AND job_id = ? AND status = 'pending' AND json_extract(body, '$.jobStatus') = ?`).get(job.id, move.target);
        if (!open) addQueue('status-change', job.id, `${job.title} · ${job.company} → ${move.target}?`,
          { jobStatus: move.target, from: e.from ?? null, body: `Email (${e.kind}): ${e.summary}\nApprove to move this role from ${job.status} to ${move.target}.` });
        run.log(`  waits for you: ${job.status} → ${move.target}`);
      } else if (move.target && move.target !== job.status) run.log(`  ignored: would move ${job.status} back to ${move.target}`);
    }
    if (['assessment', 'interview', 'offer', 'recruiter-reply'].includes(e.kind)) {
      await push(`${e.kind === 'assessment' ? 'Assessment' : e.kind === 'interview' ? 'Interview' : e.kind === 'offer' ? 'Offer' : 'Recruiter reply'} · ${e.company}`,
        `${e.summary}${e.deadline ? `\nWhen: ${e.deadline}` : ''}`, { priority: e.kind === 'offer' || e.kind === 'interview' ? 5 : 4, tags: ['incoming_envelope'] });
    }
  }
  run.finish(`${r.data?.events?.length ?? 0} hiring emails · ${applied} pipeline updates on their own`);
  return { events: r.data?.events?.length ?? 0, applied };
}
