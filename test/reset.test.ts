// Intake and reset on a temporary data root: what "Update resume" keeps, what "Start a new candidate" clears,
// where the previous candidate's data goes, and that search stays gated until intake passes.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async () => ({ code: 0, stdout: '', stderr: '', json: { onboardingNeeded: false } })),
}));
vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => ({ runId: 1, ok: true, text: 'done' })),
}));

import { runAgent } from '../os/agent.ts';
import { backup, listBackups } from '../os/backup.ts';
import { saveSearch } from '../os/config.ts';
import { candidateState, db, kvGet, kvSet, setCandidateState } from '../os/db.ts';
import { ENGINE_DATA, ENGINE_FILES } from '../os/engine/paths.ts';
import { CONTEXT_DIR, DATA_DIR, JOBS_OUT, OUTPUT_DIR } from '../os/paths.ts';
import { intake } from '../os/pipeline/intake.ts';
import { purgeQuarantine, quarantined, resetCandidateWorkspace, resetProfile, restoreCandidate } from '../os/reset.ts';
import { addContact, addManualJob, addQueue } from '../os/store.ts';

const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const count = (table: string) => (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as any).n as number;
const TABLES = ['jobs', 'job_history', 'queue', 'contacts', 'interviews', 'runs', 'events', 'inbox_seen'];

/** A made-up candidate: profile files, one job with a slip, a contact, an interview, research output. */
function seed(name = 'Test Candidate One') {
  put(ENGINE_FILES.cv, `# ${name}\n\n${'Experience line. '.repeat(30)}`);
  put(ENGINE_FILES.profile, 'candidate:\n  full_name: Test\n');
  put(join(ENGINE_DATA, 'modes/_brief.md'), 'brief');
  put(join(ENGINE_DATA, 'modes/_profile.md'), 'profile');
  put(ENGINE_FILES.portals, 'tracked_companies: []\n');
  put(join(CONTEXT_DIR, 'base-resume.json'), JSON.stringify({ name }));
  put(join(CONTEXT_DIR, 'target-companies.json'), JSON.stringify({ companies: [{ name: 'Example Co' }] }));
  put(join(CONTEXT_DIR, 'qa-master.md'), 'answers');
  const id = addManualJob(`https://example.test/${Math.random()}`, 'JD', 'Example Co', 'Engineer');
  addQueue('application', id, 'slip', {});
  addContact('Example Co', 'Sam Example');
  db.prepare('INSERT INTO interviews (job_id, round) VALUES (?, ?)').run(id, 'screen');
  db.prepare(`INSERT INTO inbox_seen (thread_id, kind) VALUES (?, 'other')`).run(`t-${Math.random()}`);
  put(join(JOBS_OUT, id, 'jd.md'), 'jd');
  put(join(OUTPUT_DIR, 'companies/example-co.md'), 'research about the old candidate');
  put(join(ENGINE_DATA, 'reports/001-example.md'), 'report');
  return id;
}

describe('Update resume (resetProfile)', () => {
  it('archives the profile, keeps target companies and form answers in place, and keeps every job', () => {
    seed();
    const before = Object.fromEntries(TABLES.map((t) => [t, count(t)]));
    resetProfile();
    expect(existsSync(ENGINE_FILES.cv)).toBe(false);
    expect(existsSync(join(CONTEXT_DIR, 'base-resume.json'))).toBe(false);
    expect(existsSync(join(CONTEXT_DIR, 'target-companies.json'))).toBe(true);
    expect(existsSync(join(CONTEXT_DIR, 'qa-master.md'))).toBe(true);
    const archive = join(DATA_DIR, 'previous-candidate');
    const files = readdirSync(join(archive, readdirSync(archive).sort().at(-1)!));
    expect(files).toEqual(expect.arrayContaining(['cv.md', 'base-resume.json', 'target-companies.json', 'qa-master.md']));
    expect(Object.fromEntries(TABLES.map((t) => [t, count(t)]))).toEqual(before);
    expect(readdirSync(join(ENGINE_DATA, 'inbox'))).toEqual([]);
  });

  it('can put the archived profile back', () => {
    const r = restoreCandidate();
    expect(r.restored.length).toBeGreaterThan(0);
    expect(readFileSync(ENGINE_FILES.cv, 'utf8')).toContain('Test Candidate One');
  });
});

describe('Start a new candidate (resetCandidateWorkspace)', () => {
  it('clears the pipeline and generated files, keeps app settings, and quarantines the old data', () => {
    const id = seed('Test Candidate Two');
    kvSet('desk_token', 'kept-token');
    kvSet('gmail_ack', 'old-candidate');
    backup('before-new-candidate');
    expect(listBackups().length).toBeGreaterThan(0);

    const { quarantine } = resetCandidateWorkspace();

    for (const t of TABLES) expect([t, count(t)]).toEqual([t, 0]);
    expect(kvGet('desk_token')).toBe('kept-token');
    expect(kvGet('gmail_ack')).toBeUndefined();
    expect(existsSync(join(JOBS_OUT, id))).toBe(false);
    expect(existsSync(join(ENGINE_DATA, 'reports'))).toBe(false);
    expect(existsSync(ENGINE_FILES.cv)).toBe(false);
    expect(existsSync(join(CONTEXT_DIR, 'target-companies.json'))).toBe(false);
    expect(readFileSync(ENGINE_FILES.tracker, 'utf8')).toMatch(/^# Applications Tracker/);
    // Nothing about the previous candidate is left in the live folders…
    expect(listBackups()).toEqual([]);
    expect(existsSync(join(DATA_DIR, 'previous-candidate'))).toBe(false);
    expect(existsSync(join(OUTPUT_DIR, 'companies'))).toBe(false);
    // …it is all in one quarantine folder.
    expect(quarantined()).toHaveLength(1);
    expect(readdirSync(join(quarantine, 'backups')).some((f) => f.startsWith('jobs-'))).toBe(true);
    expect(existsSync(join(quarantine, 'output/companies/example-co.md'))).toBe(true);
    expect(readdirSync(join(quarantine, 'previous-candidate')).length).toBe(2);
  });

  it('a mistaken reset is recoverable from quarantine until it is purged', () => {
    expect(restoreCandidate().restored.length).toBeGreaterThan(0);
    expect(readFileSync(ENGINE_FILES.cv, 'utf8')).toContain('Test Candidate Two');
    expect(purgeQuarantine()).toEqual({ purged: 1 });
    expect(quarantined()).toEqual([]);
    expect(existsSync(join(DATA_DIR, 'quarantine'))).toBe(false);
  });
});

describe('intake gate', () => {
  beforeEach(() => { vi.mocked(runAgent).mockReset(); });

  it('fails, and keeps search gated, when the setup agent leaves the profile unwritten', async () => {
    resetCandidateWorkspace();
    setCandidateState('intake');
    vi.mocked(runAgent).mockResolvedValue({ runId: 1, ok: true, text: 'done' });
    const r = await intake('resume.txt');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not written/);
    expect(candidateState().state).toBe('failed');
  });

  it('fails when the setup agent itself fails', async () => {
    vi.mocked(runAgent).mockResolvedValue({ runId: 1, ok: false, text: '', error: 'usage limit' });
    expect(await intake('resume.txt')).toMatchObject({ ok: false, error: 'usage limit' });
    expect(candidateState().state).toBe('failed');
  });

  it('is ready only after the profile files, queries and titles exist', async () => {
    vi.mocked(runAgent).mockImplementation(async () => {
      seed('Test Candidate Three');
      saveSearch((c) => { c.queries = ['engineer']; c.titleInclude = ['engineer']; });
      return { runId: 1, ok: true, text: 'done' };
    });
    expect(await intake('resume.txt')).toEqual({ ok: true });
    expect(candidateState().state).toBe('ready');
  });
});
