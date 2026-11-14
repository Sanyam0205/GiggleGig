// The fast lane does only the steps switched on, and never anything outside the app.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
vi.mock('../os/pipeline/scout.ts', () => ({ scout: vi.fn(async () => { calls.push('search'); return { seen: 0 }; }) }));
vi.mock('../os/engine/triage.ts', () => ({ triage: vi.fn(async () => { calls.push('triage'); return { triaged: 0 }; }) }));
vi.mock('../os/engine/evaluate.ts', () => ({ evaluatePending: vi.fn(async (n: number) => { calls.push(`evaluate:${n}`); return { evaluated: 0 }; }) }));
vi.mock('../os/pipeline/rescreen.ts', () => ({ rescreen: vi.fn(async () => { calls.push('rescreen'); return { rescreened: 0 }; }) }));
vi.mock('../os/notify.ts', async (o) => ({ ...(await o<typeof import('../os/notify.ts')>()), alertNewMatches: vi.fn(async () => 0) }));
vi.mock('../os/pipeline/tailor.ts', async (o) => ({
  ...(await o<typeof import('../os/pipeline/tailor.ts')>()),
  tailor: vi.fn(async (ids: string[]) => { calls.push(`tailor:${ids.length}`); return { tailored: ids.length }; }),
  runSkill: vi.fn(async (name: string) => { calls.push(`skill:${name}`); return { runId: 1, ok: true, text: '' }; }),
}));
vi.mock('../os/agent.ts', async (o) => ({ ...(await o<typeof import('../os/agent.ts')>()), runAgent: vi.fn(async () => { throw new Error('no agent may run'); }) }));

import { FASTLANE_STEPS, saveSearch } from '../os/config.ts';
import { db } from '../os/db.ts';
import { fastlane, fastlaneSteps } from '../os/pipeline/fastlane.ts';
import { JOBS_OUT } from '../os/paths.ts';
import { addManualJob } from '../os/store.ts';

const set = (steps: Partial<typeof FASTLANE_STEPS>, enabled = true) => saveSearch((c) => { c.fastlane = { ...c.fastlane, enabled, steps: { ...FASTLANE_STEPS, ...steps }, maxPerStep: 2 }; });
beforeEach(() => { calls.length = 0; });

describe('fast lane', () => {
  it('does nothing while it is off', async () => {
    set({}, false);
    expect(await fastlane()).toEqual({ skipped: 'fast lane is off' });
    expect(calls).toEqual([]);
  });

  it('by default only finds and quick-reviews roles', async () => {
    saveSearch((c) => { c.fastlane = { ...c.fastlane, enabled: true, steps: undefined }; });
    expect(fastlaneSteps()).toEqual(FASTLANE_STEPS);
    await fastlane();
    expect(calls).toEqual(['search', 'triage']);
  });

  it('runs every step switched on, in order, and nothing switched off', async () => {
    const ready = addManualJob('https://example.test/ready', 'Send your CV to jobs@example.test to apply.', 'Example Co', 'Engineer');
    db.prepare(`UPDATE jobs SET status = 'awaiting-approval' WHERE id = ?`).run(ready);
    const fresh = addManualJob('https://example.test/fresh', 'JD', 'Example Co', 'Engineer II');
    db.prepare(`UPDATE jobs SET status = 'shortlisted', fit_score = 99 WHERE id = ?`).run(fresh);
    set({ rescreen: true, evaluate: true, tailor: true, applicationKit: true, emailApplication: true });
    const r = await fastlane();
    expect(calls).toEqual(['search', 'rescreen', 'triage', 'evaluate:3', 'tailor:1', 'skill:application-kit']);
    expect(r).toMatchObject({ emailApplications: 1, applicationKits: 1, tailored: 1 });
    // The email is prepared on the desk for the user to send; nothing went to Gmail.
    const slip = db.prepare(`SELECT kind, status, body FROM queue WHERE job_id = ?`).get(ready) as any;
    expect([slip.kind, slip.status, JSON.parse(slip.body).to]).toEqual(['email', 'pending', 'jobs@example.test']);
    // A second run does not prepare it twice, and skips a kit that already exists.
    mkdirSync(join(JOBS_OUT, ready), { recursive: true });
    writeFileSync(join(JOBS_OUT, ready, 'application.json'), '{}');
    calls.length = 0;
    expect(await fastlane()).toMatchObject({ emailApplications: 0, applicationKits: 0 });
    expect(calls).not.toContain('skill:application-kit');
  });

  it('has no step that reaches outside the app', () => {
    expect(Object.keys(FASTLANE_STEPS).sort()).toEqual(['applicationKit', 'emailApplication', 'evaluate', 'rescreen', 'search', 'tailor', 'triage']);
  });
});
