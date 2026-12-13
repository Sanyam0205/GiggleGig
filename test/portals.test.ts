// Engine board-wide feeds come from config (sources.engineBoards), and every field of the engine's pending lines is read.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { saveSearch } from '../os/config.ts';
import { ENGINE_FILES, yaml } from '../os/engine/paths.ts';
import { syncPortals } from '../os/engine/portals.ts';
import { readPending } from '../os/engine/scan.ts';

describe('syncPortals job boards', () => {
  it('writes the chosen engine boards, drops the template list, and skips unknown ids', () => {
    mkdirSync(dirname(ENGINE_FILES.portals), { recursive: true });
    writeFileSync(ENGINE_FILES.portals, yaml.dump({ job_boards: [{ name: 'SolidJobs IT', provider: 'solidjobs', enabled: false }] }));
    saveSearch((c) => { c.sources.engineBoards = ['jobicy', 'startup-jobs:backend-engineer', 'no-such-board', '../evil']; });
    const r = syncPortals();
    expect(r).toMatchObject({ boards: 2, unknownBoards: ['no-such-board', '../evil'] });
    expect(yaml.load(readFileSync(ENGINE_FILES.portals, 'utf8')).job_boards).toEqual([
      { name: 'jobicy', provider: 'jobicy', enabled: true },
      { name: 'Startup Jobs — backend-engineer (remote)', provider: 'startup-jobs', startup_jobs: { role: 'backend-engineer', workplace: 'remote' }, enabled: true },
    ]);
  });
});

describe('readPending', () => {
  it('keeps the title clean and reads location and posting date', () => {
    mkdirSync(dirname(ENGINE_FILES.pipeline), { recursive: true });
    writeFileSync(ENGINE_FILES.pipeline, [
      '## Pending',
      '- [ ] https://a.test/1 | Acme | Backend Engineer',
      '- [ ] https://a.test/2 | Acme | SDE II, Ads / Infra | Bengaluru, IND | posted: 2026-12-06',
      '- [ ] https://a.test/3 | Beta | Engineer |  | ₹20L–30L | posted: 2026-12-01 | trust: 80 repost',
      '- [x] https://a.test/4 | Done | Engineer',
      '- [ ] local:jds/x.md | Gamma | Engineer',
    ].join('\n'));
    expect(readPending().map(({ title, location, postedAt }) => ({ title, location, postedAt }))).toEqual([
      { title: 'Backend Engineer', location: undefined, postedAt: undefined },
      { title: 'SDE II, Ads / Infra', location: 'Bengaluru, IND', postedAt: '2026-12-06T00:00:00.000Z' },
      { title: 'Engineer', location: undefined, postedAt: '2026-12-01T00:00:00.000Z' },
    ]);
  });
});
