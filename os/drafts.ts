// Email slips, prepared for the user to send by hand. The app never creates a Gmail draft and never sends: the desk shows
// the text and the files, the user copies them into Gmail, attaches the files and presses Send there (decided 2026-11-12).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { db } from './db.ts';
import { ENGINE_DATA } from './engine/paths.ts';
import { insideDir } from './guard.ts';
import { JOBS_OUT, OUTPUT_DIR } from './paths.ts';
import { addQueue } from './store.ts';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const MAX_ATTACH_BYTES = 20 * 1024 * 1024;
const MIME: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown', txt: 'text/plain', html: 'text/html', png: 'image/png', jpg: 'image/jpeg',
};

export interface DraftAttachment { path: string; name: string; bytes: number; mimeType: string }
export interface DraftPreview {
  queueId: number; to: string; subject: string; body: string; threadId: string | null;
  attachments: DraftAttachment[]; problems: string[];
}

/** Slip paths are relative: `output/jobs/<id>/…`, `jobs/<id>/…`, or `engine/output/…` for a CV the engine rendered. */
function resolveAttachment(rel: string, jobId: string | null): string | null {
  const clean = String(rel).replace(/^output\//, '');
  const abs = clean.startsWith('engine/') ? resolve(ENGINE_DATA, clean.slice('engine/'.length)) : resolve(OUTPUT_DIR, clean);
  // Only this job's own folder and the engine's rendered CVs can ever be attached.
  const allowed = (jobId && insideDir(abs, join(JOBS_OUT, jobId))) || insideDir(abs, join(ENGINE_DATA, 'output'));
  return allowed && existsSync(abs) && statSync(abs).isFile() ? abs : null;
}

/** The email as the desk shows it for copying, with what is still missing. Never talks to Gmail. */
export function draftPreview(queueId: number, edits: { attachments?: string[] } = {}): DraftPreview {
  const q = db.prepare('SELECT id, job_id, body FROM queue WHERE id = ?').get(queueId) as any;
  if (!q) throw new Error('no such queue item');
  const b = JSON.parse(q.body);
  const problems: string[] = [];
  const to = String(b.to ?? '').trim();
  if (!EMAIL.test(to)) problems.push('No valid recipient address. Add one before creating the draft.');
  if (!String(b.body ?? '').trim()) problems.push('The message body is empty.');
  const wanted: string[] = edits.attachments ?? b.attachments ?? [];
  const attachments: DraftAttachment[] = [];
  for (const rel of wanted) {
    const abs = resolveAttachment(rel, q.job_id);
    if (!abs) { problems.push(`Cannot attach ${basename(String(rel))}: it is missing or outside this job's files.`); continue; }
    const ext = abs.split('.').pop()!.toLowerCase();
    attachments.push({ path: abs, name: basename(abs), bytes: statSync(abs).size, mimeType: MIME[ext] ?? 'application/octet-stream' });
  }
  if (attachments.reduce((n, a) => n + a.bytes, 0) > MAX_ATTACH_BYTES) problems.push('Attachments are larger than 20 MB in total.');
  return { queueId, to, subject: String(b.subject ?? ''), body: String(b.body ?? ''), threadId: b.threadId ?? null, attachments, problems };
}

/** Files the user may tick as extra attachments: this job's own generated files. */
export function attachable(queueId: number): string[] {
  const q = db.prepare('SELECT job_id, body FROM queue WHERE id = ?').get(queueId) as any;
  if (!q) return [];
  const b = JSON.parse(q.body);
  return [b.pdf, b.docx, ...(q.job_id ? ['resume.pdf', 'cover-letter.md', 'work-product.md'].map((f) => `jobs/${q.job_id}/${f}`) : [])]
    .filter((p): p is string => typeof p === 'string' && Boolean(resolveAttachment(p, q.job_id)))
    .filter((p, i, all) => all.indexOf(p) === i);
}

/** A link that opens Gmail's own compose window with the text filled in. The user attaches files and presses Send. */
export function gmailComposeUrl(p: Pick<DraftPreview, 'to' | 'subject' | 'body'>): string {
  const q = new URLSearchParams({ view: 'cm', fs: '1', to: p.to, su: p.subject, body: p.body });
  return `https://mail.google.com/mail/?${q.toString()}`;
}

/** Where the desk can download an attachment: `/files/...` for job files, `/files/engine/...` for engine CVs. */
export function downloadUrl(rel: string): string {
  const clean = String(rel).replace(/^output\//, '');
  return clean.startsWith('engine/') ? `/files/engine/${clean.slice('engine/'.length)}` : `/files/${clean}`;
}

// ── Roles that ask for applications by email ──

const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const APPLY_WORDS = /apply|application|send|submit|resume|cv|email|e-mail|mail/i;

/** Addresses the posting itself gives for applying: a mailto: apply link, or an address next to "apply/send your CV". */
export function applyEmails(job: { apply_url?: string | null; url?: string | null; description?: string | null }): string[] {
  const found = new Set<string>();
  for (const link of [job.apply_url, job.url]) {
    const m = /^mailto:([^?]+)/i.exec(link ?? '');
    if (m && EMAIL.test(decodeURIComponent(m[1]))) found.add(decodeURIComponent(m[1]).toLowerCase());
  }
  const text = job.description ?? '';
  for (const m of text.matchAll(ADDRESS)) {
    const around = text.slice(Math.max(0, m.index! - 120), m.index! + m[0].length + 40);
    if (APPLY_WORDS.test(around) && !/noreply|no-reply|donotreply|privacy|gdpr|unsubscribe/i.test(m[0])) found.add(m[0].toLowerCase());
  }
  return [...found].slice(0, 5);
}

/**
 * An email slip for a role that asks for applications by email. Body: the job's tailored cover letter when one exists,
 * otherwise empty (the user writes it on the desk). Attachment: the tailored CV.
 * The user copies it into Gmail from the desk.
 */
export function emailApplication(jobId: string, to: string): number {
  if (!EMAIL.test(to.trim())) throw new Error('Choose a valid address to apply to.');
  const job = db.prepare('SELECT id, company, title FROM jobs WHERE id = ?').get(jobId) as any;
  if (!job) throw new Error(`no job ${jobId}`);
  const app = db.prepare(`SELECT body FROM queue WHERE kind = 'application' AND job_id = ? ORDER BY id DESC LIMIT 1`).get(jobId) as any;
  const appBody = app ? JSON.parse(app.body) : {};
  const letter = join(JOBS_OUT, jobId, 'cover-letter.md');
  const body = existsSync(letter) ? readFileSync(letter, 'utf8').replace(/^#.*\n+/, '').replace(/\*\*|__/g, '').trim() : '';
  const cv = [appBody.pdf, `jobs/${jobId}/resume.pdf`].find((p) => p && resolveAttachment(p, jobId));
  return addQueue('email', jobId, `Email application · ${job.title} · ${job.company}`, {
    channel: 'email', to: to.trim(), subject: `Application: ${job.title}`, body, attachments: cv ? [cv] : [], purpose: 'application',
  });
}
