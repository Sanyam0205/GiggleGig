// Grows the company list, at the end of the daily briefing: the engine's board finder on companies whose roles passed
// triage, and its reverse ATS sweep (every public Greenhouse/Lever/Ashby/Workday/iCIMS/BambooHR board, by title and location).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRun } from '../agent.ts';
import { loadSearch, loadTargets, type Ats } from '../config.ts';
import { db, kvGet, kvSet } from '../db.ts';
import { ENGINE_DATA, yaml } from '../engine/paths.ts';
import { engineScript } from '../engine/run.ts';
import { readPending } from '../engine/scan.ts';
import { ingest, normCompany } from './ingest.ts';
import { addBoards } from './scout.ts';

/** The board finder's vendor ids the app can poll (others need a careers-page entry the app does not write). */
const VENDOR: Record<string, Ats> = { greenhouse: 'greenhouse', ashby: 'ashby', lever: 'lever', workable: 'workable', smartrecruiters: 'smartrecruiters' };
const PER_DAY = 40;
const RETRY_DAYS = 30;
const SWEEP_CHECKPOINT = join(ENGINE_DATA, 'data/cache/ats-full-checkpoint.json');
const SWEEP_CAP_MS = 90 * 60_000;

/** Companies to look up: a role passed triage in the last 30 days, no known board, not looked up in the last 30 days. */
export function boardFinderCandidates(): string[] {
  const known = new Set(loadTargets().map((t) => normCompany(t.name)));
  const since = Date.now() - RETRY_DAYS * 86_400_000;
  return (db.prepare(`SELECT company, COUNT(*) n FROM jobs WHERE json_extract(triage, '$.verdict') = 'PASS'
      AND first_seen > datetime('now', '-30 days') GROUP BY lower(company) ORDER BY n DESC, MAX(first_seen) DESC`).all() as { company: string }[])
    .map((r) => r.company)
    .filter((c) => { const k = normCompany(c); return k && k !== 'unknown' && !known.has(k) && Number(kvGet(`board-finder:${k}`) ?? 0) < since; })
    .slice(0, PER_DAY);
}

/** The engine's `discover-ats.mjs` (preview mode: it writes nothing) on today's candidates; boards it resolves are added at tier 3. */
export async function findBoards(log: (s: string) => void) {
  const names = boardFinderCandidates();
  if (!names.length) { log('Board finder: no new companies to look up'); return { looked: 0, found: 0, added: 0 }; }
  const dir = mkdtempSync(join(tmpdir(), 'gigglegig-boards-'));
  try {
    const file = join(dir, 'companies.yml');
    writeFileSync(file, yaml.dump({ companies: names.map((name) => ({ name })) }));
    const r = await engineScript('discover-ats.mjs', ['--in', file, '--vendors', 'gh,ashby,lever,workable,smartrecruiters'], { timeoutMs: 20 * 60_000 });
    if (!r.json) { log(`Board finder failed: ${(r.stderr || r.stdout).trim().split('\n').pop()}`); return { looked: names.length, found: 0, added: 0 }; }
    for (const n of names) kvSet(`board-finder:${normCompany(n)}`, String(Date.now()));
    const found = ((r.json.resolved ?? []) as { name: string; vendor: string; slug?: string }[])
      .filter((b) => VENDOR[b.vendor] && b.slug).map((b) => ({ company: b.name, ats: VENDOR[b.vendor], slug: b.slug! }));
    const added = addBoards(found, log, 'auto-discovered (board finder)');
    log(`Board finder: ${names.length} companies looked up, ${found.length} boards found, ${added} added at tier 3`);
    return { looked: names.length, found: found.length, added };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * The engine's reverse ATS sweep, postings from the last 3 days, stopped after 90 minutes. An unfinished sweep keeps its
 * matches in its checkpoint and resumes next time; a finished one appends them to pipeline.md, imported here.
 */
export async function sweepAts(log: (s: string) => void) {
  const resume = existsSync(SWEEP_CHECKPOINT); // --resume without a checkpoint is an error
  const r = await engineScript('scan-ats-full.mjs', ['--since', '3', ...(resume ? ['--resume'] : [])], { timeoutMs: SWEEP_CAP_MS });
  if (existsSync(SWEEP_CHECKPOINT)) log(`ATS sweep ${resume ? 'resumed and ' : ''}stopped at its 90-minute cap; it continues next run`);
  else log(r.code === 0 ? 'ATS sweep finished' : `ATS sweep exited ${r.code}: ${(r.stderr || r.stdout).trim().split('\n').pop()}`);
  const stats = ingest(readPending(), loadSearch());
  log(`ATS sweep and boards → ${stats.inserted} new, ${stats.merged} already known, ${stats.filtered} filtered out`);
  return stats;
}

/** Both, as one briefing step with its own run log on the desk. */
export async function growCompanies() {
  const run = startRun('discover');
  try {
    const boards = await findBoards(run.log);
    const sweep = await sweepAts(run.log);
    run.finish(`${boards.added} boards added · ${sweep.inserted} new roles from the ATS sweep`);
    return { boards, sweep };
  } catch (e: any) { run.finish('company discovery failed', e.message); throw e; }
}
