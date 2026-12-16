// Gates shown on a role, and the frozen copy of what was applied with.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../os/engine/run.ts', async (o) => ({ ...(await o<typeof import('../os/engine/run.ts')>()), engineScript: vi.fn(async () => ({ code: 1, stdout: '', stderr: '' })) }));

import { defaultSearch } from '../os/config.ts';
import { setJobStatus } from '../os/db.ts';
import { ENGINE_DATA } from '../os/engine/paths.ts';
import { gatesFor } from '../os/pipeline/gates.ts';
import { addManualJob, addQueue, jobDir } from '../os/store.ts';

describe('gatesFor', () => {
  const cfg = { ...defaultSearch(), preferences: { languages: ['English'], exclude: ['staffing'] } };
  const needs = { location: { needs_sponsorship: true } };
  const run = (description: string, profile: any = needs, title = 'Engineer') => gatesFor({ title, company: 'Example Co', description }, cfg, profile).map((g) => g.gate);

  it('flags no sponsorship only for someone who needs it', () => {
    expect(run('We are unable to sponsor visas for this role.')).toEqual(['eligibility']);
    expect(run('Visa sponsorship is not available.'.replace('Visa s', 'S'))).toEqual(['eligibility']);
    expect(run('We are unable to sponsor visas for this role.', null)).toEqual([]);
    expect(run('We are happy to sponsor visas.')).toEqual([]);
  });

  it('flags a required clearance and a language the candidate does not list', () => {
    expect(run('Active security clearance required.')).toEqual(['eligibility']);
    expect(run('You are fluent in German.')).toEqual(['language']);
    expect(run('You are fluent in English. Our German office is lovely.')).toEqual([]);
  });

  it('raises no language gate when the profile lists no languages', () => {
    expect(gatesFor({ description: 'You are fluent in German.' }, { ...cfg, preferences: {} }, null)).toEqual([]);
  });

  it('flags an excluded term in the title, with the reason', () => {
    expect(gatesFor({ title: 'Staffing Engineer', description: '' }, cfg, null)).toEqual([{ gate: 'deal-breaker', reason: 'The title or company matches "staffing", which you excluded.' }]);
  });
});

describe('the sent snapshot', () => {
  it('keeps the CV, letter and posting as they were when the role was marked applied', () => {
    const id = addManualJob('https://example.test/jobs/snap', 'The posting as it was.', 'Example Co', 'Engineer');
    const dir = jobDir(id);
    mkdirSync(join(ENGINE_DATA, 'output'), { recursive: true });
    writeFileSync(join(ENGINE_DATA, 'output/cv-1.pdf'), 'first CV');
    writeFileSync(join(dir, 'cover-letter.md'), 'first letter');
    addQueue('application', id, 'Engineer', { pdf: 'engine/output/cv-1.pdf' });
    expect(existsSync(join(dir, 'sent'))).toBe(false);

    setJobStatus(id, 'applied');
    const read = (f: string) => readFileSync(join(dir, 'sent', f), 'utf8');
    expect(read('cv.pdf')).toBe('first CV');
    expect(read('cover-letter.md')).toBe('first letter');
    expect(read('posting.md')).toContain('The posting as it was.');

    // A re-tailor and a second "applied" change nothing.
    writeFileSync(join(ENGINE_DATA, 'output/cv-1.pdf'), 'second CV');
    writeFileSync(join(dir, 'cover-letter.md'), 'second letter');
    setJobStatus(id, 'interviewing');
    setJobStatus(id, 'applied');
    expect(read('cv.pdf')).toBe('first CV');
    expect(read('cover-letter.md')).toBe('first letter');
  });

  it('does not copy a file from outside the data folders', () => {
    const id = addManualJob('https://example.test/jobs/escape', 'x', 'Example Co', 'Engineer II');
    addQueue('application', id, 'Engineer II', { pdf: 'engine/../../../../../../etc/hosts' });
    setJobStatus(id, 'applied');
    expect(existsSync(join(jobDir(id), 'sent', 'cv.pdf'))).toBe(false);
  });
});
