// Read/write helpers shared by the CLI (which skills call), the pipeline and the desk server.
import { mkdirSync, writeFileSync, existsSync, readFileSync, copyFileSync, renameSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { db, kvGet, kvSet, setJobStatus, statusHooks } from './db.ts';
import { DATA_ROOT, JOBS_OUT } from './paths.ts';
import { ENGINE_DATA } from './engine/paths.ts';
import { insideDir } from './guard.ts';
import { checkCv } from './cv-checks.ts';
import { renderResume } from './render.ts';
import { alertSlip } from './notify.ts';
import { dedupeKey, urlKey } from './pipeline/ingest.ts';
import { parseCsv } from './contacts.ts';
import { postingFlag } from './pipeline/posting-guard.ts';

export const STAGES = [
  'sourced', 'evaluating', 'shortlisted', 'needs-referral', 'tailoring', 'awaiting-approval', 'approved', 'applied',
  'referral-pending', 'referred', 'interviewing', 'offer', 'accepted', 'rejected', 'withdrawn', 'skipped', 'filtered',
] as const;

export function jobDir(id: string) {
  const dir = join(JOBS_OUT, id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function getJob(id: string): any {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any;
  if (!job) throw new Error(`no job ${id}`);
  job.fit = job.fit ? JSON.parse(job.fit) : null;
  job.sources = JSON.parse(job.sources);
  return job;
}

/** Writes output/jobs/<id>/jd.md so skills and reviewers can Read the posting. */
export function writeJd(job: any) {
  const lines = [
    `# ${job.title} — ${job.company}`,
    `- **Location:** ${job.location ?? 'n/a'}${job.remote ? ' (remote)' : ''}`,
    `- **Apply:** ${job.apply_url ?? job.url ?? 'n/a'}`,
    `- **Posted:** ${job.posted_at ?? 'unknown'} · **Sources:** ${job.sources.join(', ')}`,
    job.salary_min ? `- **Posted comp:** ${job.salary_min}–${job.salary_max ?? '?'} ${job.currency ?? ''}` : '',
    job.fit ? `- **Fit:** ${job.fit.score}/100 (${job.fit.verdict}) — ${job.fit.rationale}` : '',
    job.fit?.keywords?.length ? `- **Keywords:** ${job.fit.keywords.join(', ')}` : '',
    '', '## Description', '', postingFlag(job.id) ? '(withheld: this posting is flagged as unsafe for agents. Do not fetch it.)' : job.description ?? '(no description captured — fetch the apply URL)',
  ];
  const path = join(jobDir(job.id), 'jd.md');
  writeFileSync(path, lines.filter((l) => l !== '').join('\n') + '\n');
  return path;
}

/** What you applied with, kept as it was: output/jobs/<id>/sent/ is written once, when the role first becomes applied. */
export function freezeSent(id: string) {
  const dir = jobDir(id);
  const sent = join(dir, 'sent');
  if (existsSync(sent)) return false;
  const tmp = join(dir, '.sent-partial');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp);
  const job = getJob(id);
  writeFileSync(join(tmp, 'posting.md'), `# ${job.title} — ${job.company}\n\n${job.apply_url ?? job.url ?? ''}\n\n${postingFlag(id) ? '(withheld: flagged posting)' : job.description ?? '(no description captured)'}\n`);
  const row = db.prepare(`SELECT body FROM queue WHERE kind = 'application' AND job_id = ? AND status != 'rejected' ORDER BY id DESC LIMIT 1`).get(id) as { body: string } | undefined;
  const body = row ? JSON.parse(row.body) : {};
  const copy = (from: string, root: string, name: string) => {
    if (insideDir(from, root) && existsSync(from)) copyFileSync(from, join(tmp, name));
  };
  for (const [key, name] of [['pdf', 'cv.pdf'], ['html', 'cv.html'], ['docx', 'cv.docx']] as const) {
    const ref = body[key];
    if (typeof ref !== 'string') continue;
    if (ref.startsWith('engine/')) copy(join(ENGINE_DATA, ref.slice(7)), ENGINE_DATA, name);
    else copy(join(DATA_ROOT, ref), DATA_ROOT, name);
  }
  for (const f of ['cover-letter.md', 'application.json']) copy(join(dir, f), dir, f);
  renameSync(tmp, sent);
  return true;
}

statusHooks.push((jobId, status) => { if (status === 'applied') freezeSent(jobId); });

export function findJobs(q: string, statuses?: string[]) {
  const where: string[] = [];
  const args: any[] = [];
  if (q) { where.push('(company LIKE ? OR title LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  if (statuses?.length) { where.push(`status IN (${statuses.map(() => '?').join(',')})`); args.push(...statuses); }
  else where.push(`status != 'filtered'`);
  return db.prepare(`SELECT id, company, title, location, status, fit_score FROM jobs
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY fit_score DESC NULLS LAST, first_seen DESC LIMIT 50`).all(...args);
}

export function addManualJob(url: string, description: string, company = 'Unknown', title = 'Unknown role') {
  const key = `manual|${url}`;
  const id = createHash('sha1').update(key).digest('hex').slice(0, 12);
  db.prepare(`INSERT OR IGNORE INTO jobs (id, dedupe_key, source, sources, company, title, url, apply_url, description, url_key)
    VALUES (?, ?, 'manual', '["manual"]', ?, ?, ?, ?, ?, ?)`).run(id, key, company, title, url, url, description, urlKey(url));
  return id;
}

const CSV_STATUS: Record<string, string> = { applied: 'applied', 'in process': 'interviewing', 'update received': 'interviewing', offer: 'offer', rejected: 'rejected', withdrawn: 'withdrawn' };

/** Applications made outside the app, from a CSV with company, role, platform, applied_on and status columns, so the same job is not offered twice. */
export function importApplied(csv: string) {
  const [head, ...rows] = parseCsv(csv);
  const at = (name: string) => { const i = head.findIndex((h) => h.trim().toLowerCase() === name); if (i < 0) throw new Error(`the CSV has no "${name}" column`); return i; };
  const c = { company: at('company'), role: at('role'), platform: at('platform'), on: at('applied_on'), status: at('status') };
  const add = db.prepare(`INSERT OR IGNORE INTO jobs (id, dedupe_key, source, sources, company, title, status, first_seen, last_seen, updated_at) VALUES (?, ?, 'tracker', '["tracker"]', ?, ?, ?, ?, ?, ?)`);
  const move = db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?');
  const note = db.prepare('INSERT INTO job_history (job_id, status, note, ts) VALUES (?, ?, ?, ?)');
  const OPEN = ['sourced', 'filtered', 'skipped', 'shortlisted', 'needs-referral'];
  const n = { added: 0, matched: 0, skipped: 0 };
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const company = r[c.company]?.trim(), title = r[c.role]?.trim(), status = CSV_STATUS[r[c.status]?.trim().toLowerCase()];
      if (!company || !title || !status || /^(not named|unnamed)/i.test(company)) { n.skipped++; continue; }
      const day = /^\d{4}-\d{2}-\d{2}$/.test(r[c.on]?.trim() ?? '') ? `${r[c.on].trim()} 12:00:00` : new Date().toISOString().slice(0, 19).replace('T', ' ');
      const key = dedupeKey({ source: 'tracker', company, title });
      const old = db.prepare('SELECT id, status FROM jobs WHERE dedupe_key = ?').get(key) as { id: string; status: string } | undefined;
      const id = old?.id ?? createHash('sha1').update(key).digest('hex').slice(0, 12);
      if (old && !OPEN.includes(old.status)) { n.matched++; continue; }
      if (old) { move.run(status, day, id); n.matched++; } else { add.run(id, key, company, title, status, day, day, day); n.added++; }
      note.run(id, 'applied', `applied through ${r[c.platform]?.trim() || 'another site'}`, day);
      if (status !== 'applied') note.run(id, status, 'from the application tracker', day);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}

/** Every kind of slip the desk knows how to show. `cli queue` refuses anything else. */
export const QUEUE_KINDS = ['application', 'referral', 'connection', 'email', 'followup', 'thank-you', 'hiring-manager', 'status-change'] as const;

export const MAX_FOLLOWUPS = 2;
/** How many more follow-up messages this application may get. One the user rejected was never sent, so it does not count. */
export function followupsLeft(jobId: string): number {
  const { n } = db.prepare(`SELECT COUNT(*) n FROM queue WHERE kind = 'followup' AND job_id = ? AND status != 'rejected'`).get(jobId) as { n: number };
  return Math.max(0, MAX_FOLLOWUPS - n);
}

export function addQueue(kind: string, jobId: string | null, title: string, body: object, opts: { dueAt?: string; contactId?: number } = {}) {
  if (!QUEUE_KINDS.includes(kind as any)) throw new Error(`unknown queue kind "${kind}" (one of: ${QUEUE_KINDS.join(', ')})`);
  // Enforced here, not on the desk: agents queue follow-ups through the CLI too.
  if (kind === 'followup' && jobId && !followupsLeft(jobId)) throw new Error(`this application already has ${MAX_FOLLOWUPS} follow-ups`);
  const { lastInsertRowid } = db.prepare(`INSERT INTO queue (kind, job_id, contact_id, title, body, status, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(kind, jobId, opts.contactId ?? null, title, JSON.stringify(body), opts.dueAt ? 'scheduled' : 'pending', opts.dueAt ?? null);
  return Number(lastInsertRowid);
}

/** Put a freshly tailored CV on the job's one open application slip, or open one. A replaced CV always goes back to
 * pending: an approval covers only the CV the user saw (G-37). */
export function putApplicationSlip(jobId: string, title: string, body: object): { id: number; created: boolean; approvalCleared: boolean } {
  const open = db.prepare(`SELECT id, body, status FROM queue WHERE kind = 'application' AND job_id = ? AND status IN ('pending','approved')`).get(jobId) as any;
  if (!open) return { id: addQueue('application', jobId, title, body), created: true, approvalCleared: false };
  db.prepare(`UPDATE queue SET body = ?, status = 'pending', decided_at = NULL WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(open.body), ...body }), open.id);
  return { id: open.id, created: false, approvalCleared: open.status === 'approved' };
}

/** After resume-tailor: render, fact-check, move the job to awaiting-approval, and queue the application once. */
export async function markTailored(id: string) {
  const job = getJob(id);
  const dir = jobDir(id);
  const json = join(dir, 'resume.json');
  if (!existsSync(json)) throw new Error(`${json} missing — run /resume-tailor ${id} first`);
  const rendered = renderResume(json);
  // Same hard gate as the engine path: nothing is queued that the fact check has not passed. Imported late: engine/tailor imports this file.
  const blocked = await (await import('./engine/tailor.ts')).factGate(join(dir, 'resume.md'));
  if (blocked) throw new Error(blocked);
  const pdf = rendered.pdf;
  const checks = checkCv(pdf ? join(dir, 'resume.pdf') : null, join(dir, 'resume.html'), job.description);
  if (checks.block) throw new Error(checks.block);
  const review = existsSync(join(dir, 'review.json')) ? JSON.parse(readFileSync(join(dir, 'review.json'), 'utf8')) : null;
  const body = {
    applyUrl: job.apply_url ?? job.url,
    resume: `output/jobs/${id}/resume.md`,
    pdf: pdf ? `output/jobs/${id}/resume.pdf` : null,
    html: `output/jobs/${id}/resume.html`,
    pages: rendered.pages,
    fit: job.fit?.score ?? null,
    positioning: review?.positioning ?? null,
    coverage: review?.coverage ?? null,
    gaps: review?.gaps ?? [],
    reviews: review?.reviews ?? [],
    warnings: checks.warnings,
    ...(existsSync(join(dir, 'application.json')) ? { kit: JSON.parse(readFileSync(join(dir, 'application.json'), 'utf8')) } : {}),
  };
  // Re-tailoring refreshes the slip in place, keeping any application kit already attached.
  const slip = putApplicationSlip(id, `${job.title} · ${job.company}`, body);
  if (slip.created) void alertSlip(slip.id, `Resume ready · ${job.company}`, `${job.title}\nCoverage ${review?.coverage ?? '?'} · fit ${job.fit?.score ?? '?'}. Approve to open the apply page.`);
  setJobStatus(id, 'awaiting-approval', `coverage ${review?.coverage ?? '?'}${slip.approvalCleared ? ' · new CV, approve again' : ''}`);
  return { pdf, pages: rendered.pages, scale: rendered.scale, coverage: review?.coverage ?? null };
}

export function saveFit(id: string, fit: any) {
  db.prepare(`UPDATE jobs SET fit_score = COALESCE(ROUND(score5 * 20), ?), fit = ?, updated_at = datetime('now') WHERE id = ?`).run(fit.score, JSON.stringify(fit), id);
}

export function addContact(company: string, name: string, role?: string, linkedin?: string, email?: string, relationship = 'cold') {
  const existing = db.prepare('SELECT id FROM contacts WHERE company = ? AND name = ?').get(company, name) as any;
  if (existing) return existing.id as number;
  const { lastInsertRowid } = db.prepare(`INSERT INTO contacts (company, name, role, linkedin, email, relationship) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(company, name, role || null, linkedin || null, email || null, relationship);
  return Number(lastInsertRowid);
}

/** Lowest-scoring question types across mocks and debriefs — interview-prep and mock-interview target these. */
export function weakSpots() {
  const rows = db.prepare('SELECT scores FROM interviews WHERE scores IS NOT NULL').all() as any[];
  const byType: Record<string, { total: number; n: number }> = {};
  for (const r of rows) {
    for (const g of JSON.parse(r.scores)) {
      const t = (byType[g.type] ??= { total: 0, n: 0 });
      t.total += g.total ?? g.structure + g.specificity + g.skill;
      t.n++;
    }
  }
  return Object.entries(byType).map(([type, { total, n }]) => ({ type, avg: +(total / n).toFixed(1), answers: n }))
    .sort((a, b) => a.avg - b.avg);
}

export function pipelineCounts() {
  return db.prepare(`SELECT status, COUNT(*) n FROM jobs WHERE status != 'filtered' GROUP BY status`).all();
}

/** Week funnel for /weekly-retro. */
export function retro(weekStart: string) {
  const end = `date('${weekStart}', '+7 days')`;
  const moved = (s: string) => (db.prepare(`SELECT COUNT(DISTINCT job_id) n FROM job_history WHERE status = ? AND ts >= ? AND ts < ${end}`)
    .get(s, weekStart) as any).n;
  const queued = (k: string, st?: string) => (db.prepare(`SELECT COUNT(*) n FROM queue WHERE kind = ? ${st ? 'AND status = ?' : ''}
    AND created_at >= ? AND created_at < ${end}`).get(...(st ? [k, st, weekStart] : [k, weekStart])) as any).n;
  return {
    weekStart,
    sourced: (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE first_seen >= ? AND first_seen < ${end}`).get(weekStart) as any).n,
    shortlisted: moved('shortlisted'), needsReferral: moved('needs-referral'), tailored: moved('awaiting-approval'),
    applied: moved('applied'), referred: moved('referred'), interviewing: moved('interviewing'), offers: moved('offer'),
    rejected: moved('rejected'),
    connectionBatches: queued('connection'), referralAsks: queued('referral'), referralAsksSent: queued('referral', 'done'),
    contactsByRelationship: db.prepare('SELECT relationship, COUNT(*) n FROM contacts GROUP BY relationship').all(),
    agentRuns: db.prepare(`SELECT agent, COUNT(*) runs, SUM(status = 'failed') failed, ROUND(SUM(cost_usd), 2) usd
      FROM runs WHERE started_at >= ? AND started_at < ${end} GROUP BY agent`).all(weekStart),
    weakSpots: weakSpots(),
  };
}

// ── The Google account behind Gmail and Calendar ──
// The connector belongs to whoever is signed in to Claude Code, and the app cannot see which account that is. So the
// user confirms it once per candidate; a new candidate clears the confirmation (reset.ts) and is asked again.

export function gmailAcknowledged(): { acknowledged: boolean; at: string | null } {
  const at = kvGet('gmail_ack') ?? null;
  return { acknowledged: Boolean(at), at };
}

export function acknowledgeGmail() {
  kvSet('gmail_ack', new Date().toISOString());
  return gmailAcknowledged();
}

export const GMAIL_NOT_CONFIRMED = 'Gmail and Calendar are paused: confirm on Profile that the Google account connected to Claude Code belongs to this candidate.';
