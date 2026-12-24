// Growing the company list: which companies the board finder looks up, what it adds, and how the ATS sweep resumes.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { script: string; args: string[]; input?: string }[] = [];
vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async (script: string, args: string[]) => {
    const input = args.includes('--in') ? readFileSync(args[args.indexOf('--in') + 1], 'utf8') : undefined;
    calls.push({ script, args, input });
    if (script === 'discover-ats.mjs') {
      const json = { resolved: [{ name: 'Acme', vendor: 'greenhouse', slug: 'acme' }, { name: 'Beta', vendor: 'recruitee', slug: 'beta' }], unresolved: [] };
      return { code: 0, stdout: JSON.stringify(json), stderr: '', json };
    }
    return { code: 0, stdout: '', stderr: '' };
  }),
}));

import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ENGINE_DATA, ENGINE_FILES } from '../os/engine/paths.ts';
import { CONTEXT_DIR } from '../os/paths.ts';
import { boardFinderCandidates, findBoards, sweepAts } from '../os/pipeline/discover.ts';
import { ingest } from '../os/pipeline/ingest.ts';

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] };
const TARGETS = join(CONTEXT_DIR, 'target-companies.json');
const CHECKPOINT = join(ENGINE_DATA, 'data/cache/ats-full-checkpoint.json');

describe('company discovery', () => {
  beforeEach(() => {
    calls.length = 0;
    db.exec(`DELETE FROM job_history; DELETE FROM jobs; DELETE FROM kv WHERE key LIKE 'board-finder:%';`);
    mkdirSync(CONTEXT_DIR, { recursive: true });
    writeFileSync(TARGETS, JSON.stringify({ companies: [{ name: 'Known Co', tier: 1, ats: 'lever', slug: 'known' }] }));
    ingest(['Acme', 'Beta', 'Known Co', 'Unknown', 'Failed Co'].map((company, i) =>
      ({ source: 'remoteok', company, title: 'Software Engineer', url: `https://example.test/${i}`, postedAt: new Date().toISOString() })), cfg);
    db.prepare(`UPDATE jobs SET triage = json_object('verdict', CASE company WHEN 'Failed Co' THEN 'FAIL' ELSE 'PASS' END)`).run();
  });

  it('looks up companies with a triage pass and no known board, once a month', async () => {
    expect(boardFinderCandidates().sort()).toEqual(['Acme', 'Beta']);
    const r = await findBoards(() => {});
    expect(calls[0].args).toEqual(expect.arrayContaining(['--vendors', 'gh,ashby,lever,workable,smartrecruiters']));
    expect(calls[0].args).not.toContain('--write'); // preview only: the engine's portals.yml is the app's to write
    expect(calls[0].input).toMatch(/name: Acme/);
    expect(r).toEqual({ looked: 2, found: 1, added: 1 }); // Beta's board is on an ATS the app cannot poll
    expect(JSON.parse(readFileSync(TARGETS, 'utf8')).companies.at(-1)).toEqual({ name: 'Acme', tier: 3, ats: 'greenhouse', slug: 'acme', notes: 'auto-discovered (board finder)' });
    expect(boardFinderCandidates()).toEqual([]); // Acme is a target now; Beta was looked up today
  });

  it('starts a fresh sweep, resumes an unfinished one, and imports what it found', async () => {
    rmSync(CHECKPOINT, { force: true });
    mkdirSync(dirname(ENGINE_FILES.pipeline), { recursive: true });
    writeFileSync(ENGINE_FILES.pipeline, `- [ ] https://boards.example.test/9 | Gamma | Backend Engineer | Remote | posted: ${new Date().toISOString().slice(0, 10)}\n`);
    expect(await sweepAts(() => {})).toMatchObject({ inserted: 1 });
    expect(calls.at(-1)!.args).toEqual(['--since', '3']);
    mkdirSync(dirname(CHECKPOINT), { recursive: true });
    writeFileSync(CHECKPOINT, '{}');
    await sweepAts(() => {});
    expect(calls.at(-1)!.args).toEqual(['--since', '3', '--resume']);
    expect(existsSync(CHECKPOINT)).toBe(true);
  });
});
