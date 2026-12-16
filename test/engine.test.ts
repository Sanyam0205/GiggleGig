// The engine bridge: report parsing, evaluation outcomes, triage verdicts and the tracker mirror, on fixtures with no candidate data.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(),
  engineAgent: vi.fn(),
}));
vi.mock('../os/pipeline/jd.ts', async (original) => ({ ...(await original<typeof import('../os/pipeline/jd.ts')>()), fillJds: vi.fn(async () => undefined) }));
vi.mock('../os/notify.ts', async (original) => ({ ...(await original<typeof import('../os/notify.ts')>()), alertNewMatches: vi.fn(async () => undefined) }));

import { defaultSearch } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { evaluateJob } from '../os/engine/evaluate.ts';
import { ENGINE_DATA, ENGINE_FILES } from '../os/engine/paths.ts';
import { applyReport, parseReport } from '../os/engine/reports.ts';
import { engineAgent, engineScript } from '../os/engine/run.ts';
import { readTracker, syncFromTracker } from '../os/engine/sync.ts';
import { triage } from '../os/engine/triage.ts';
import { addManualJob } from '../os/store.ts';

const FIX = join(import.meta.dirname, 'fixtures/engine');
const row = (id: string) => db.prepare('SELECT status, score5, fit_score, decision, triage, report_num FROM jobs WHERE id = ?').get(id) as any;
let n = 0;
const newJob = () => addManualJob(`https://example.test/engine/${++n}`, 'A generic job description. '.repeat(20), 'Example Co', `Engineer ${n}`);

beforeAll(() => {
  mkdirSync(join(ENGINE_DATA, 'config'), { recursive: true });
  mkdirSync(join(ENGINE_DATA, 'modes'), { recursive: true });
  mkdirSync(ENGINE_FILES.reports, { recursive: true });
  writeFileSync(ENGINE_FILES.profile, 'spend_tier: standard\npipeline:\n  triage_threshold: 3.5\n');
  writeFileSync(join(ENGINE_DATA, 'modes/_brief.md'), '# A generic brief\n');
});

describe('parseReport', () => {
  it('reads the header, the Machine Summary and the verdict line', () => {
    const r = parseReport(join(FIX, 'report-apply.md'));
    expect(r.header).toMatchObject({ score: '4.2/5', decision: 'Apply', url: 'https://example.test/jobs/1' });
    expect(r.summary).toMatchObject({ score: 4.2, final_decision: 'Apply', confidence: 'High', top_strengths: ['a generic strength'] });
    expect(r.verdict).toBe('A strong match on the platform work the posting asks for.');
  });

  it('gives no summary for broken or missing YAML instead of throwing', () => {
    expect(parseReport(join(FIX, 'report-malformed.md')).summary).toBeNull();
    expect(parseReport(join(FIX, 'report-header-only.md')).summary).toBeNull();
  });

  it('falls back to the header score when there is no summary, and keeps fit_score = score5 × 20', () => {
    const id = newJob();
    expect(applyReport(id, parseReport(join(FIX, 'report-header-only.md')))).toMatchObject({ score: 3.8, decision: 'Apply' });
    expect(row(id)).toMatchObject({ score5: 3.8, fit_score: 76 });
  });
});

describe('evaluateJob', () => {
  let num = 200;
  /** The engine worker writes this fixture as the report for the number it was given. */
  function workerWrites(fixture: string | null) {
    const reserved = String(++num);
    vi.mocked(engineScript).mockImplementation(async (script: string, args: string[] = []) =>
      ({ code: 0, stdout: script === 'reserve-report-num.mjs' && !args.length ? reserved : '', stderr: '' }));
    vi.mocked(engineAgent).mockImplementation(async () => {
      if (fixture) copyFileSync(join(FIX, fixture), join(ENGINE_FILES.reports, `${reserved}-example-co-2026-11-18.md`));
      return { runId: 1, ok: true, text: '{"status": "completed"}' } as any;
    });
  }
  beforeEach(() => { vi.mocked(engineScript).mockReset(); vi.mocked(engineAgent).mockReset(); });

  it('an Apply report shortlists the job with both scores', async () => {
    const id = newJob();
    workerWrites('report-apply.md');
    expect(await evaluateJob(id)).toMatchObject({ ok: true, score: 4.2, decision: 'Apply' });
    expect(row(id)).toMatchObject({ status: 'shortlisted', score5: 4.2, fit_score: 84, decision: 'Apply', report_num: String(num) });
  });

  it('a Consider report at 3.7 asks for a referral first', async () => {
    const id = newJob();
    workerWrites('report-consider.md');
    await evaluateJob(id);
    expect(row(id)).toMatchObject({ status: 'needs-referral', score5: 3.7, fit_score: 74 });
  });

  it('a report with a broken Machine Summary puts the job back with no score', async () => {
    const id = newJob();
    workerWrites('report-malformed.md');
    expect(await evaluateJob(id)).toMatchObject({ ok: false, error: expect.stringMatching(/no usable Machine Summary/) });
    expect(row(id)).toMatchObject({ status: 'sourced', score5: null, fit_score: null });
  });

  it('no report at all puts the job back too', async () => {
    const id = newJob();
    workerWrites(null);
    expect(await evaluateJob(id)).toMatchObject({ ok: false, error: 'no report written' });
    expect(row(id).status).toBe('sourced');
  });
});

describe('triage verdicts', () => {
  it('keeps PASS, caps a PASS on a partial description, skips FAIL, and ignores lines it cannot trust', async () => {
    const [pass, partial, fail, other] = [newJob(), newJob(), newJob(), newJob()];
    db.prepare(`UPDATE jobs SET jd_status = 'full' WHERE id IN (?, ?)`).run(pass, fail);
    vi.mocked(engineAgent).mockResolvedValue({ runId: 1, ok: true, text: [
      `${pass} TRIAGE: PASS | Example Co | Engineer | 4.0/5 | fits`,
      `${partial} TRIAGE: PASS | Example Co | Engineer | 4.5/5 | fits`,
      `${fail} TRIAGE: FAIL | Example Co | Engineer | 2.0/5 | does not fit`,
      `0123456789ab TRIAGE: PASS | Not In Batch | Engineer | 5.0/5 | not asked about`,
      `${other} TRIAGE: maybe | garbage line`,
    ].join('\n') } as any);
    const r = await triage(10, [pass, partial, fail, other]);
    expect(r.counts).toEqual({ PASS: 1, MARGINAL: 1, FAIL: 1 });
    expect(row(pass)).toMatchObject({ status: 'sourced', fit_score: 80 });
    expect(JSON.parse(row(partial).triage)).toMatchObject({ verdict: 'MARGINAL', score: 3.4, reason: expect.stringMatching(/^JD incomplete/) });
    expect(row(fail).status).toBe('skipped');
    expect(row(other).triage).toBeNull();
  });
});

describe('tracker mirror', () => {
  beforeAll(() => {
    mkdirSync(join(ENGINE_DATA, 'data'), { recursive: true });
    copyFileSync(join(FIX, 'applications.md'), ENGINE_FILES.tracker);
    copyFileSync(join(FIX, 'report-apply.md'), join(ENGINE_FILES.reports, '301-example-co-2026-11-01.md'));
    copyFileSync(join(FIX, 'report-apply.md'), join(ENGINE_FILES.reports, '305-odd-status-co-2026-11-05.md'));
  });

  it('reads padded cells, report links and rows without a report, and drops rows without a number', () => {
    expect(readTracker().map((r) => [r.num, r.company, r.status, r.report])).toEqual([
      ['1', 'Example Co', 'Interview', '301'], ['2', 'Other Co', 'Applied', '302'],
      ['3', 'No Report Co', 'Applied', null], ['5', 'Odd Status Co', 'Pending review', '305'],
    ]);
  });

  it('adopts a report made outside the desk, maps tracker states, and leaves an unknown state alone', () => {
    syncFromTracker();
    const adopted = db.prepare(`SELECT report_num, status, engine_status, fit_score FROM jobs WHERE report_num IN ('301','305') ORDER BY report_num`).all();
    expect(adopted).toEqual([
      { report_num: '301', status: 'interviewing', engine_status: 'Interview', fit_score: 84 },
      { report_num: '305', status: 'shortlisted', engine_status: 'Evaluated', fit_score: 84 },
    ]);
    expect(db.prepare(`SELECT COUNT(*) n FROM jobs WHERE report_num = '302'`).get()).toEqual({ n: 0 });
  });

  it('a scout does not re-add an adopted role, by its link or by its company and title', () => {
    syncFromTracker();
    const count = () => (db.prepare('SELECT COUNT(*) n FROM jobs').get() as any).n;
    const before = count();
    ingest([{ source: 'remoteok', company: 'Another Spelling', title: 'Other words', url: 'https://example.test/jobs/1?utm_source=x' }], defaultSearch());
    expect(count()).toBe(before);
    const t = readTracker()[0];
    ingest([{ source: 'remoteok', company: t.company, title: t.role, url: 'https://example.test/elsewhere/9' }], defaultSearch());
    expect(count()).toBe(before);
  });
});

describe('decision 3: fit_score is the one score the desk filters and sorts on', () => {
  it('a later legacy score never overrides an engine score, and a job without one keeps its legacy score', async () => {
    const { saveFit } = await import('../os/store.ts');
    const evaluated = newJob();
    applyReport(evaluated, parseReport(join(FIX, 'report-consider.md')));
    saveFit(evaluated, { score: 95 });
    expect(row(evaluated)).toMatchObject({ score5: 3.7, fit_score: 74 });
    const legacy = newJob();
    saveFit(legacy, { score: 95 });
    expect(row(legacy)).toMatchObject({ score5: null, fit_score: 95 });
  });

  it('holds fit_score = round(score5 × 20) on every row this file wrote', () => {
    const drift = db.prepare('SELECT id, score5, fit_score FROM jobs WHERE score5 IS NOT NULL AND fit_score IS NOT ROUND(score5 * 20)').all();
    expect(db.prepare('SELECT COUNT(*) n FROM jobs WHERE score5 IS NOT NULL').get()).not.toEqual({ n: 0 });
    expect(drift).toEqual([]);
  });
});
