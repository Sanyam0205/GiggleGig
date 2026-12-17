// Closed postings: every board goes through the engine's liveness check; only `expired` closes a role, and applied roles are never checked.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The posting-date read (retireOldPages) fetches pages directly: no network in tests.
vi.stubGlobal('fetch', async () => { throw new Error('no network in tests'); });

// The engine's checker, faked: a URL containing "closed" is expired, "wall" is uncertain, anything else is active.
const seen: string[][] = [];
vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async (script: string, args: string[]) => {
    if (script !== 'check-liveness.mjs') return { code: 0, stdout: '', stderr: '' };
    expect(args).toContain('--no-fallback'); // never a visible browser window
    const urls = readFileSync(args[args.indexOf('--file') + 1], 'utf8').split('\n');
    seen.push(urls);
    const stdout = urls.map((u) => u.includes('closed') ? `❌ expired    (api) ${u}\n           ATS API 404 — posting removed`
      : u.includes('wall') ? `⚠️ uncertain        ${u}\n           bot challenge` : `✅ active     ${u}`).join('\n');
    return { code: 0, stdout: `Checking ${urls.length} URL(s)...\n\n${stdout}\n\nResults: …`, stderr: '' };
  }),
}));

import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { parseLiveness, stillOpen, sweepClosed } from '../os/pipeline/jd.ts';
import { refuseClosed } from '../os/server.ts';
import { addQueue } from '../os/store.ts';

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] };
const id = (n: string) => (db.prepare('SELECT id FROM jobs WHERE company = ?').get(`Co ${n}`) as any).id as string;
const status = (n: string) => (db.prepare('SELECT status FROM jobs WHERE company = ?').get(`Co ${n}`) as any).status as string;
const note = (n: string) => (db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(id(n)) as any)?.note as string;
const slip = (q: number) => (db.prepare('SELECT status FROM queue WHERE id = ?').get(q) as any).status as string;

describe('engine liveness check', () => {
  beforeEach(() => {
    seen.length = 0;
    db.exec('DELETE FROM queue; DELETE FROM job_history; DELETE FROM jobs;');
    ingest([['gone', 'closed'], ['walled', 'wall'], ['live', 'open'], ['listed', 'closed-2'], ['applied', 'closed-3'], ['busy', 'closed-4']]
      .map(([n, path]) => ({ source: 'remoteok', company: `Co ${n}`, title: 'Software Engineer', url: `https://example.test/${path}`, postedAt: new Date().toISOString() })), cfg);
    db.prepare(`UPDATE jobs SET status = 'awaiting-approval' WHERE company = 'Co listed'`).run();
    db.prepare(`UPDATE jobs SET status = 'applied' WHERE company = 'Co applied'`).run();
    db.prepare(`UPDATE jobs SET status = 'tailoring' WHERE company = 'Co busy'`).run();
  });

  it('reads the checker output, including a two-code-point icon and the reason line', () => {
    expect(parseLiveness('❌ expired    (api) https://a.test/1\n           HTTP 410\n⚠️ uncertain        https://b.test/2\n           bot wall\n✅ active     https://c.test/3\nResults: 1 active'))
      .toEqual([{ url: 'https://a.test/1', result: 'expired', reason: 'HTTP 410' }, { url: 'https://b.test/2', result: 'uncertain', reason: 'bot wall' },
        { url: 'https://c.test/3', result: 'active', reason: '' }]);
  });

  it('the sweep closes expired open roles with the reason, withdraws their slip, and leaves the rest', async () => {
    const q = addQueue('application', id('listed'), 'Co listed · Engineer', {});
    expect(await sweepClosed(() => {})).toEqual({ checked: 4, closed: 2 });
    expect(seen.flat()).not.toContain('https://example.test/closed-3'); // applied: never checked
    expect(seen.flat()).not.toContain('https://example.test/closed-4'); // mid-tailoring: left alone
    expect([status('gone'), status('listed'), status('walled'), status('live'), status('applied'), status('busy')])
      .toEqual(['skipped', 'skipped', 'sourced', 'sourced', 'applied', 'tailoring']);
    expect(note('gone')).toBe('posting closed: ATS API 404 — posting removed');
    expect(slip(q)).toBe('rejected');
  });

  it('a click checks only the named roles and returns those still open', async () => {
    expect(await stillOpen([id('gone'), id('live')], () => {})).toEqual([id('live')]);
    expect(seen.map((b) => [...b].sort())).toEqual([['https://example.test/closed', 'https://example.test/open']]);
  });

  it('approving a slip whose posting closed is refused; an open one goes through', async () => {
    const closed = addQueue('application', id('listed'), 'closed', {});
    await expect(refuseClosed(closed)).rejects.toThrow(/Not approved: posting closed: ATS API 404/);
    expect(slip(closed)).toBe('rejected');
    db.prepare(`UPDATE jobs SET status = 'awaiting-approval' WHERE company = 'Co live'`).run();
    await expect(refuseClosed(addQueue('application', id('live'), 'open', {}))).resolves.toBeUndefined();
  });
});
