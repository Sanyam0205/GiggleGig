// Engine modes from the desk: what a request may ask, what an unapproved run may write, and the approval loop.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: any[] = [];
let reply = 'A plan.';
vi.mock('../os/engine/run.ts', async (o) => ({ ...(await o<typeof import('../os/engine/run.ts')>()), engineAgent: vi.fn(async (opts: any) => { calls.push(opts); return { runId: 1, ok: true, text: reply }; }) }));
const backups: string[] = [];
vi.mock('../os/backup.ts', async (o) => ({ ...(await o<typeof import('../os/backup.ts')>()), backup: vi.fn((r: string) => { backups.push(r); return { db: '', profile: null }; }) }));

import { db } from '../os/db.ts';
import { ENGINE_DATA, ENGINE_FILES } from '../os/engine/paths.ts';
import { modeArgs, needsOf, PREVIEW_DENY, readMode, resultFile, runMode } from '../os/modes.ts';
import { readStyle, saveStyle } from '../os/style.ts';
import { addManualJob } from '../os/store.ts';

beforeEach(() => { calls.length = 0; backups.length = 0; reply = 'A plan.'; });

describe('modeArgs', () => {
  it('takes only known modes and the fields each one uses', () => {
    expect(() => modeArgs('update', {})).toThrow(/unknown mode/);
    expect(() => modeArgs('cover', {})).toThrow(/needs a role/);
    expect(() => modeArgs('cover', { jobId: '../../x' })).toThrow(/needs a role/);
    expect(() => modeArgs('training', {})).toThrow(/type what to look at/);
    expect(modeArgs('training', { input: ' A course ' })).toEqual(['training', '--input', 'A course']);
    expect(() => modeArgs('upskill', { approve: true })).toThrow(/nothing to approve/);
    expect(() => modeArgs('add', { input: 'x', approve: true })).toThrow(/no proposal waiting/);
    expect(() => modeArgs('deep', {})).toThrow(/unknown mode/);
  });

  it('lets the CLI run other engine modes, never as an approval, and never a path', async () => {
    await runMode('deep', { input: 'Example Co' });
    expect(calls[0].prompt).toContain('modes/deep.md');
    expect(calls[0].disallow).toEqual(PREVIEW_DENY);
    await expect(runMode('deep', { approve: true })).rejects.toThrow(/nothing to approve/);
    await expect(runMode('../x', {})).rejects.toThrow(/unknown mode/);
    await expect(runMode('_shared', {})).rejects.toThrow(/unknown mode/);
  });
});

describe('needsOf', () => {
  it('reads the closing line of a run that stopped at a gate', () => {
    expect(needsOf('Preview…\n\nneeds_confirmation: approval My Project - rerun with the same source and "approve My Project" to add it'))
      .toEqual({ gate: 'approval', detail: 'My Project', resume: 'rerun with the same source and "approve My Project" to add it' });
    expect(needsOf('Done.')).toBeNull();
  });
});

describe('runMode', () => {
  it('runs unapproved with no way to write the profile or the search settings', async () => {
    await runMode('upskill', {});
    const o = calls[0];
    expect(o.prompt).toContain('modes/upskill.md');
    for (const f of [ENGINE_FILES.cv, ENGINE_FILES.profile, ENGINE_FILES.portals]) expect(o.disallow.join()).toContain(f.replace(/\\/g, '/'));
    expect(o.tools.some((t: string) => t.includes('add-entry'))).toBe(false);
    expect(readMode('upskill')).toMatchObject({ ok: true, text: 'A plan.', needs: null });
  });

  it('approves only a proposal that is waiting, backs up first, and passes the proposal back', async () => {
    reply = 'Preview of the entry\nneeds_confirmation: approval Sample Project - rerun with "approve Sample Project"';
    await runMode('add', { input: 'https://example.test/sample-project' });
    expect(readMode('add')?.needs?.gate).toBe('approval');
    expect(modeArgs('add', { approve: true })).toEqual(['add', '--approve']);
    reply = 'Added.';
    await runMode('add', { approve: true });
    const o = calls[1];
    expect(backups).toEqual(['before-add']);
    expect(o.prompt).toContain('approve Sample Project');
    expect(o.prompt).toContain('Preview of the entry');
    expect(o.disallow).toEqual([]);
    expect(readMode('add')?.needs).toBeNull();
  });

  it('asks for two offers before comparing, and runs a cover letter on its role', async () => {
    await expect(runMode('ofertas', {})).rejects.toThrow(/at least two/);
    const id = addManualJob('https://example.test/jobs/cover', 'A generic job description.', 'Example Co', 'Engineer');
    await runMode('cover', { jobId: id });
    expect(calls[0].jobId).toBe(id);
    expect(calls[0].prompt).toContain('jd.md');
    expect(existsSync(resultFile('cover', id))).toBe(true);
    expect(PREVIEW_DENY.length).toBeGreaterThan(0);
  });
});

describe('work style and writing sample', () => {
  it('keeps one marked section per field, and leaves the rest of the file alone', () => {
    const custom = join(ENGINE_DATA, 'modes/_custom.md');
    mkdirSync(dirname(custom), { recursive: true });
    writeFileSync(custom, '# My rules\n\nKeep this line.\n');
    saveStyle({ workStyle: 'Small teams, written async.' });
    saveStyle({ workStyle: 'Small teams.', writingSample: 'Short sentences.' });
    expect(readStyle()).toEqual({ workStyle: 'Small teams.', writingSample: 'Short sentences.' });
    const text = readFileSync(custom, 'utf8');
    expect(text).toContain('Keep this line.');
    expect(text.match(/gigglegig:workStyle -->/g)).toHaveLength(2);
    saveStyle({ workStyle: '' });
    expect(readFileSync(custom, 'utf8').trim()).toBe('# My rules\n\nKeep this line.');
  });
});
