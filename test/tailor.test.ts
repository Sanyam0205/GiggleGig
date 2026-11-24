// Tailoring: the fact check is a hard gate on both paths (G-36), and a new CV never keeps an old approval (G-37).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// No engine script, agent, browser or notification ever runs in tests.
vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
  engineAgent: vi.fn(),
}));
vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => ({ runId: 1, ok: true, text: '', data: { reviews: [] } })),
}));
vi.mock('../os/render.ts', async (original) => ({
  ...(await original<typeof import('../os/render.ts')>()),
  renderResume: vi.fn((json: string) => { writeFileSync(join(dirname(json), 'resume.md'), '# A resume'); return { pdf: null, pages: null, scale: 1 }; }),
}));
vi.mock('../os/notify.ts', async (original) => ({ ...(await original<typeof import('../os/notify.ts')>()), alertSlip: vi.fn(async () => undefined) }));

import { runAgent } from '../os/agent.ts';
import { db } from '../os/db.ts';
import { ENGINE_DATA } from '../os/engine/paths.ts';
import { engineAgent, engineScript } from '../os/engine/run.ts';
import { factGate, tailorWithEngine } from '../os/engine/tailor.ts';
import { decide } from '../os/server.ts';
import { addManualJob, jobDir, markTailored } from '../os/store.ts';

let n = 0;
const PASS = { code: 0, stdout: 'ok', stderr: '' };
const BLOCK = { code: 1, stdout: '', stderr: 'claim "led 40 engineers" absent from sources' };
const jobStatus = (id: string) => (db.prepare('SELECT status FROM jobs WHERE id = ?').get(id) as any).status as string;
const slips = (id: string) => (db.prepare(`SELECT * FROM queue WHERE kind = 'application' AND job_id = ?`).all(id) as any[]);

/** An evaluated job (report number set) resting at shortlisted. */
function evaluatedJob() {
  const id = addManualJob(`https://example.test/tailor/${++n}`, 'A job description.', 'Example Co', `Engineer ${n}`);
  db.prepare(`UPDATE jobs SET report_num = ?, status = 'shortlisted' WHERE id = ?`).run(String(100 + n), id);
  return { id, report: String(100 + n) };
}

/** The engine agent "renders" a CV: a fresh PDF, optionally its HTML, recorded in pdf-index.tsv. */
function engineMakes(report: string, withHtml: boolean) {
  vi.mocked(engineAgent).mockImplementation(async () => {
    const pdf = `output/cv-${report}.pdf`, html = withHtml ? `output/cv-${report}.html` : '';
    mkdirSync(join(ENGINE_DATA, 'output'), { recursive: true });
    mkdirSync(join(ENGINE_DATA, 'data'), { recursive: true });
    writeFileSync(join(ENGINE_DATA, pdf), '%PDF-1.4');
    if (html) writeFileSync(join(ENGINE_DATA, html), '<p>A resume</p>');
    writeFileSync(join(ENGINE_DATA, 'data/pdf-index.tsv'), `${report}\t${pdf}\t${html}\tx\t2026-11-16\tcv\n`, { flag: 'a' });
    return { runId: 1, ok: true, text: 'TAILORED: pdf=x | coverage=80 | gaps=none' } as any;
  });
}

beforeEach(() => { vi.mocked(engineScript).mockReset().mockResolvedValue(PASS); vi.mocked(engineAgent).mockReset(); });

describe('factGate', () => {
  it('blocks when there is no file, and when the check fails or times out', async () => {
    expect(await factGate(null)).toMatch(/not shipped/);
    expect(await factGate('/nonexistent/cv.html')).toMatch(/not shipped/);
    const f = join(ENGINE_DATA, 'gate.md'); mkdirSync(ENGINE_DATA, { recursive: true }); writeFileSync(f, 'x');
    vi.mocked(engineScript).mockResolvedValueOnce(BLOCK);
    expect(await factGate(f)).toMatch(/fact check blocked this CV: .*absent from sources/);
    expect(await factGate(f)).toBeNull();
  });
});

describe('engine tailoring', () => {
  it('ships nothing when the engine makes a PDF but no HTML to check', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, false);
    expect(await tailorWithEngine(id)).toMatchObject({ ok: false, error: expect.stringMatching(/not shipped/) });
    expect(slips(id)).toHaveLength(0);
    expect(jobStatus(id)).toBe('shortlisted');
  });

  it('ships nothing the fact check blocks', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, true);
    vi.mocked(engineScript).mockResolvedValue(BLOCK);
    expect(await tailorWithEngine(id)).toMatchObject({ ok: false, error: expect.stringMatching(/fact check blocked/) });
    expect(slips(id)).toHaveLength(0);
    expect(jobStatus(id)).toBe('shortlisted');
  });

  it('queues a checked CV once', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, true);
    expect(await tailorWithEngine(id)).toMatchObject({ ok: true });
    expect(slips(id)).toHaveLength(1);
    expect(jobStatus(id)).toBe('awaiting-approval');
  });

  it('keeps the first, checked CV when the reviewed revision fails the check', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, true);
    vi.mocked(runAgent).mockResolvedValueOnce({ runId: 1, ok: true, text: '', data: { reviews: [{ reviewer: 'recruiter', verdict: 'fix', issues: [{ problem: 'p', fix: 'f' }] }] } } as any);
    vi.mocked(engineScript).mockResolvedValueOnce(PASS).mockResolvedValueOnce(BLOCK);
    expect(await tailorWithEngine(id)).toMatchObject({ ok: true });
    expect(vi.mocked(engineAgent)).toHaveBeenCalledTimes(2);
    expect(JSON.parse(readFileSync(join(jobDir(id), 'review.json'), 'utf8')).changesFromReview).toEqual([]);
  });

  it('refuses a PDF left over from an earlier run', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, true);
    await tailorWithEngine(id); // leaves a PDF on disk
    db.prepare(`UPDATE jobs SET status = 'shortlisted' WHERE id = ?`).run(id);
    vi.mocked(engineAgent).mockResolvedValue({ runId: 1, ok: false, text: '', error: 'agent died' } as any);
    expect(await tailorWithEngine(id)).toMatchObject({ ok: false, error: 'agent died' });
  });
});

describe('tailoring without the engine (markTailored)', () => {
  const withResumeJson = () => {
    const { id } = evaluatedJob();
    writeFileSync(join(jobDir(id), 'resume.json'), JSON.stringify({ name: 'A Person', contact: {}, sections: [] }));
    return id;
  };

  it('fact-checks the rendered resume and queues nothing it blocks', async () => {
    const id = withResumeJson();
    vi.mocked(engineScript).mockResolvedValue(BLOCK);
    await expect(markTailored(id)).rejects.toThrow(/fact check blocked/);
    expect(vi.mocked(engineScript)).toHaveBeenCalledWith('verify-cv-facts.mjs', [join(jobDir(id), 'resume.md')], expect.anything());
    expect(slips(id)).toHaveLength(0);
    expect(jobStatus(id)).toBe('shortlisted');
  });

  it('queues a resume that passes', async () => {
    const id = withResumeJson();
    await markTailored(id);
    expect(slips(id)).toHaveLength(1);
    expect(jobStatus(id)).toBe('awaiting-approval');
  });
});

describe('a new CV never keeps an old approval (G-37)', () => {
  const approve = (id: string) => decide(slips(id)[0].id, 'approve');

  it('engine path: re-tailoring an approved role puts the one slip back to pending', async () => {
    const { id, report } = evaluatedJob();
    engineMakes(report, true);
    await tailorWithEngine(id);
    approve(id);
    expect([slips(id)[0].status, jobStatus(id)]).toEqual(['approved', 'approved']);
    await tailorWithEngine(id);
    expect(slips(id).map((q) => [q.status, q.decided_at])).toEqual([['pending', null]]);
    expect(jobStatus(id)).toBe('awaiting-approval');
  });

  it('engine-off path: the same', async () => {
    const { id } = evaluatedJob();
    writeFileSync(join(jobDir(id), 'resume.json'), JSON.stringify({ name: 'A Person', contact: {}, sections: [] }));
    await markTailored(id);
    approve(id);
    await markTailored(id);
    expect(slips(id).map((q) => q.status)).toEqual(['pending']);
    expect(jobStatus(id)).toBe('awaiting-approval');
    const note = (db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(id) as any).note;
    expect(note).toMatch(/approve again/);
  });
});
