// The engine's zero-token portal scanner (55+ ATS providers, liveness, SimHash dedupe, scan-history),
// then its new pipeline.md entries are imported as desk jobs so triage and evaluation pick them up.
import { existsSync, readFileSync } from 'node:fs';
import { toIso, type Log, type RawJob } from '../sources/types.ts';
import { ENGINE_FILES } from './paths.ts';
import { syncPortals } from './portals.ts';
import { engineScript } from './run.ts';

export async function engineScan(log: Log, extra: string[] = []): Promise<RawJob[]> {
  // Boards found since the last run (scouts, company search) only reach the scanner through portals.yml.
  const portals = syncPortals();
  if (!portals.companies) log('No company boards configured for this candidate yet');
  if (portals.unknownBoards.length) log(`Engine boards not found, skipped: ${portals.unknownBoards.join(', ')} (sources.engineBoards)`);
  // Big career sites (Workday tenants with thousands of jobs) take a while; a cut-off run would lose every board's results.
  const r = await engineScript('scan.mjs', ['--quiet', ...extra], { timeoutMs: 45 * 60_000 });
  const added = /(\d+)\s+new/i.exec(r.stdout)?.[1];
  log(r.code === 0 ? `Company boards → scanned ${portals.companies} companies and ${portals.boards} job boards${added ? `, ${added} new offers` : ''}` : `Company board scan exited ${r.code}: ${r.stderr.trim().split('\n').slice(-2).join(' ')}`);
  return readPending();
}

/**
 * Pending lines in data/pipeline.md: `- [ ] url | company | title [| location [| pay]] [| posted: YYYY-MM-DD] [| trust: …]`.
 * The engine writes `/` for any `|` inside a field, so splitting on `|` is safe; labeled segments may follow the positional ones.
 */
export function readPending(): RawJob[] {
  if (!existsSync(ENGINE_FILES.pipeline)) return [];
  const jobs: RawJob[] = [];
  for (const line of readFileSync(ENGINE_FILES.pipeline, 'utf8').split('\n')) {
    const m = /^- \[ \]\s+(.+)$/.exec(line);
    if (!m) continue;
    const cells = m[1].split('|').map((c) => c.trim());
    const posted = cells.find((c) => c.startsWith('posted:'))?.slice(7).trim();
    const [url, company, title, location] = cells.filter((c) => !/^[a-z]+:\s/.test(c));
    if (!url || !company || !title || url.startsWith('local:')) continue;
    jobs.push({ source: 'boards', company, title, url, applyUrl: url, location: location || undefined, postedAt: posted ? toIso(posted) : undefined });
  }
  return jobs;
}
