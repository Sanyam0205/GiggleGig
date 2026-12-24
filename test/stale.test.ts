// Stale open roles: retired by age or by no longer being listed, never touched once evaluated or shortlisted, and revived when listed again.
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest, prefilter, retireStale, UNSEEN_NOTE } from '../os/pipeline/ingest.ts';
import { addManualJob } from '../os/store.ts';
import type { RawJob } from '../os/sources/types.ts';

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [], maxAgeDays: 21 };
const job = (n: string, p: Partial<RawJob> = {}): RawJob =>
  ({ source: 'remoteok', company: `Co ${n}`, title: 'Software Engineer', url: `https://example.test/jobs/${n}`, ...p });
const id = (n: string) => (db.prepare('SELECT id FROM jobs WHERE company = ?').get(`Co ${n}`) as any).id as string;
const status = (n: string) => (db.prepare('SELECT status FROM jobs WHERE company = ?').get(`Co ${n}`) as any).status as string;
const set = (n: string, sql: string) => db.prepare(`UPDATE jobs SET ${sql} WHERE company = ?`).run(`Co ${n}`);
const note = (n: string) => (db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(id(n)) as any)?.note as string;
const now = () => (db.prepare(`SELECT datetime('now') t`).get() as any).t as string;

describe('retireStale', () => {
  beforeEach(() => {
    db.exec('DELETE FROM job_history; DELETE FROM jobs;');
    ingest(['fresh', 'old', 'undated', 'unseen', 'recent', 'listed', 'evaluated'].map((n) => job(n, { postedAt: new Date().toISOString() })), cfg);
    set('old', `posted_at = '${new Date(Date.now() - 30 * 86_400_000).toISOString()}'`);
    set('undated', `posted_at = NULL, first_seen = datetime('now', '-30 days')`);
    set('unseen', `last_seen = datetime('now', '-10 days')`);
    set('recent', `last_seen = datetime('now', '-3 days')`);
    set('listed', `status = 'shortlisted', posted_at = '2020-01-01T00:00:00.000Z', last_seen = datetime('now', '-30 days')`);
    set('evaluated', `report_num = 7, posted_at = '2020-01-01T00:00:00.000Z'`);
  });

  it('retires by age without a scout, and by absence only after a full scout', () => {
    expect(retireStale(cfg)).toEqual({ aged: 2, unseen: 0 });
    expect(status('old')).toBe('skipped');
    expect(note('old')).toMatch(/^posting stale: posted \d{4}-\d\d-\d\d, over 21 days ago$/);
    expect(status('undated')).toBe('skipped');
    expect(note('undated')).toMatch(/no posting date, first seen/);
    expect(status('unseen')).toBe('sourced');

    expect(retireStale(cfg, now())).toEqual({ aged: 0, unseen: 1 });
    expect(status('unseen')).toBe('skipped');
    expect(note('unseen').startsWith(UNSEEN_NOTE)).toBe(true);
    for (const n of ['fresh', 'recent']) expect(status(n)).toBe('sourced');
    expect(status('listed')).toBe('shortlisted');
    expect(status('evaluated')).toBe('sourced');
  });

  it('a role seen during the scout is not "no longer listed"', () => {
    const start = (db.prepare(`SELECT datetime('now', '-1 minute') t`).get() as any).t;
    set('unseen', `last_seen = datetime('now')`);
    expect(retireStale(cfg, start).unseen).toBe(0);
  });

  it('a role retired as no longer listed comes back when a source lists it again; an aged one does not', () => {
    retireStale(cfg, now());
    const stats = ingest([job('unseen', { postedAt: new Date().toISOString() }), job('old')], cfg);
    expect(status('unseen')).toBe('sourced');
    expect(note('unseen')).toBe('listed again: back on the list');
    expect(status('old')).toBe('skipped');
    expect(stats).toMatchObject({ merged: 2, inserted: 1 });
  });

  it('a zero maxAgeDays never retires everything', () => {
    expect(retireStale({ ...cfg, maxAgeDays: 0 }).aged).toBe(0);
  });
});

describe('what ingest treats as already known or in date', () => {
  beforeEach(() => db.exec('DELETE FROM job_history; DELETE FROM jobs;'));

  it('a pasted role is not re-added when a scout finds the same link', () => {
    addManualJob('https://example.test/jobs/pasted', 'JD');
    expect(ingest([job('pasted', { url: 'https://example.test/jobs/pasted?utm_source=feed' })], cfg)).toMatchObject({ inserted: 0, merged: 1 });
  });

  it('maxAgeDays 0 means no age limit, as it does in retireStale', () => {
    expect(prefilter(job('ancient', { postedAt: '2020-01-01T00:00:00.000Z' }), { ...cfg, maxAgeDays: 0 })).toBeNull();
  });
});
