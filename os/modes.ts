// Engine modes behind desk buttons (merge plan phase 4): run one unattended, keep its answer, and let the user answer its
// question or approve its proposal on the desk, which runs it again. A mode stops at every gate when unattended and ends
// with one `needs_confirmation:` line (core/modes/_shared.md, "Unattended runs").
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { slashes } from './agent.ts';
import { backup } from './backup.ts';
import { db } from './db.ts';
import { ENGINE_DATA, ENGINE_DIR, ENGINE_FILES } from './engine/paths.ts';
import { engineAgent, ENGINE_TOOLS } from './engine/run.ts';
import { OUTPUT_DIR } from './paths.ts';
import { getJob, jobDir, writeJd } from './store.ts';

/** job: runs on one role. input: what the user types first. writes: can change the candidate's profile once approved. */
export const MODES: Record<string, { job?: boolean; input?: boolean; writes?: boolean }> = {
  cover: { job: true },
  'interview-redflag': { job: true },
  upskill: {},
  titles: {},
  ofertas: {},
  training: { input: true },
  project: { input: true },
  add: { input: true, writes: true },
  expand: { writes: true },
};

/** The desk offers MODES only; the CLI may run any other engine mode, unapproved, with the same write limits. */
function specOf(mode: string) {
  if (MODES[mode]) return MODES[mode];
  if (/^[a-z][a-z0-9-]*$/.test(mode) && existsSync(join(ENGINE_DIR, 'modes', `${mode}.md`))) return {};
  throw new Error(`unknown mode ${mode}`);
}

export interface ModeRun { at: string; ok: boolean; text: string; error?: string }
export interface Needs { gate: string; detail: string; resume: string }

export const resultFile = (mode: string, jobId?: string) => (jobId ? join(jobDir(jobId), `mode-${mode}.json`) : join(OUTPUT_DIR, 'modes', `${mode}.json`));

/** The closing `needs_confirmation:` line, if the run stopped at a gate. */
export function needsOf(text: string): Needs | null {
  const last = text.trim().split('\n').pop() ?? '';
  const m = /^needs_confirmation:\s*(\w+)\s+(.*?)\s+-\s+(.*)$/.exec(last.trim());
  return m ? { gate: m[1], detail: m[2], resume: m[3] } : null;
}

export function readMode(mode: string, jobId?: string): (ModeRun & { needs: Needs | null }) | null {
  const f = resultFile(mode, jobId);
  if (!existsSync(f)) return null;
  const r = JSON.parse(readFileSync(f, 'utf8')) as ModeRun;
  return { ...r, needs: r.ok ? needsOf(r.text) : null };
}

/** Checks a desk request and turns it into `cli mode` arguments. Throws on anything the mode does not take. */
export function modeArgs(mode: string, b: { jobId?: unknown; input?: unknown; approve?: unknown }): string[] {
  const spec = MODES[mode];
  if (!spec) throw new Error(`unknown mode ${mode}`);
  const args = [mode];
  if (spec.job) {
    if (typeof b.jobId !== 'string' || !/^[\w-]{1,40}$/.test(b.jobId)) throw new Error('this mode needs a role');
    getJob(b.jobId);
    args.push('--job', b.jobId);
  }
  const input = typeof b.input === 'string' ? b.input.trim().slice(0, 4000) : '';
  if (spec.input && !input && !readMode(mode)) throw new Error('type what to look at first');
  if (input) args.push('--input', input);
  if (mode === 'ofertas' && !input && offerRoles().length < 2) throw new Error('comparing needs at least two evaluated roles at interview or offer stage; or type the offers to compare');
  if (b.approve === true) {
    if (!spec.writes) throw new Error('nothing to approve for this mode');
    if (readMode(mode)?.needs?.gate !== 'approval') throw new Error('there is no proposal waiting for approval; run it again first');
    args.push('--approve');
  }
  return args;
}

const FACT_FILES = [ENGINE_FILES.cv, join(ENGINE_DATA, 'article-digest.md'), ENGINE_FILES.profile, join(ENGINE_DATA, 'modes/_profile.md'), ENGINE_FILES.portals];
/** A run nobody approved can write reports and letters, never the profile or the search settings. */
export const PREVIEW_DENY = FACT_FILES.flatMap((f) => [`Write(/${slashes(f)})`, `Edit(/${slashes(f)})`]);

function offerRoles() {
  return db.prepare(`SELECT company, title, report_num FROM jobs WHERE status IN ('offer','interviewing') AND report_num IS NOT NULL ORDER BY status, company`).all() as { company: string; title: string; report_num: string }[];
}

export async function runMode(mode: string, o: { jobId?: string; input?: string; approve?: boolean; model?: string }) {
  const spec = specOf(mode);
  if (o.approve && !spec.writes) throw new Error('nothing to approve for this mode');
  const before = readMode(mode, o.jobId);
  const lines = [`Run the engine's ${mode} mode: read modes/_shared.md, then modes/${mode}.md, and follow it as an unattended run.`];
  if (mode === 'cover' && o.jobId) {
    const job = getJob(o.jobId);
    lines.push(job.report_num ? `Slug mode: evaluation report #${job.report_num} (${job.report_path}), ${job.title} at ${job.company}.` : `Paste mode: the job description is in ${writeJd(job)}.`,
      `When the letter is final, also write the letter text alone, as Markdown, to ${join(jobDir(o.jobId), 'cover-letter.md')}.`);
  }
  if (mode === 'interview-redflag' && o.jobId) {
    const job = getJob(o.jobId);
    lines.push(`Only this company: ${job.company} (${job.title}). If there are no session files for it, work from the candidate's notes below and treat them as the one session on file; do not stop for a missing transcript. Say plainly how little one set of notes can show.`);
  }
  if (mode === 'ofertas' && !o.input) {
    const roles = offerRoles();
    if (roles.length < 2) throw new Error('comparing needs at least two evaluated roles at interview or offer stage');
    lines.push(`Compare these roles from the tracker: ${roles.map((r) => `report #${r.report_num} ${r.company} · ${r.title}`).join('; ')}.`);
  }
  if (mode === 'titles') lines.push('Propose only: write nothing to portals.yml. GiggleGig keeps search titles in its own settings, and the candidate adds the ones they want there.');
  if (before?.ok && (o.input || o.approve)) lines.push(`Your previous run on this, which the candidate read on the desk:\n<<<\n${before.text.slice(-6000)}\n>>>`);
  if (o.input) lines.push(`${spec.input && !before ? 'What the candidate asks you to look at' : "The candidate's answer"}:\n${o.input}`);
  if (o.approve) {
    if (before?.needs?.gate !== 'approval') throw new Error('there is no proposal waiting for approval');
    lines.push(`approve ${before.needs.detail}: the candidate approved exactly what your previous run proposed, above. Write only that.`);
    backup(`before-${mode}`);
  }
  const r = await engineAgent({
    agent: `mode:${mode}`, role: 'mode', model: o.model, jobId: o.jobId, maxTurns: 60, timeoutMs: 30 * 60_000, prompt: lines.join('\n\n'),
    tools: o.approve ? ENGINE_TOOLS : ENGINE_TOOLS.filter((t) => !t.startsWith('Bash(node add-entry.mjs')),
    disallow: o.approve ? [] : PREVIEW_DENY,
  });
  const out: ModeRun = { at: new Date().toISOString(), ok: r.ok, text: r.text, ...(r.ok ? {} : { error: r.error ?? 'the run failed' }) };
  const file = resultFile(mode, o.jobId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(out));
  renameSync(`${file}.tmp`, file);
  return { ok: r.ok, error: r.error, needs: r.ok ? needsOf(r.text) : null };
}
