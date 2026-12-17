// The last items of the merge plan: deadlines (G-63), applied-company mark (G-64), description retries (G-65), follow-up cap
// (G-66), quiet applications (G-67), calendar scope (G-60) and the red-flags button (G-53).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('fetch', async () => { throw new Error('no network in tests'); });

let atsText = '';
vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async (script: string) => ({ code: 0, stdout: script === 'fetch-jd.mjs' ? atsText : '', stderr: '' })),
}));
let events: any[] = [];
vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => ({ ok: true, data: { interviews: events } })),
}));

import { defaultSearch, saveSearch, type SearchConfig } from '../os/config.ts';
import { db, setJobStatus } from '../os/db.ts';
import { modeArgs } from '../os/modes.ts';
import { syncInterviews } from '../os/pipeline/calendar.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { retireOldPages, retryUnread, statedDeadline } from '../os/pipeline/jd.ts';
import { appliedHere, decide, today } from '../os/server.ts';
import { acknowledgeGmail, addQueue } from '../os/store.ts';

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] };
const add = (company: string, title = 'Backend Engineer', status?: string) => {
  ingest([{ source: 'remoteok', company, title, url: `https://example.test/${encodeURIComponent(company + title)}`, remote: true }], cfg);
  const { id } = db.prepare('SELECT id FROM jobs WHERE company = ? AND title = ?').get(company, title) as { id: string };
  if (status) setJobStatus(id, status);
  return id;
};
const row = (id: string) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any;

beforeEach(() => {
  db.exec('DELETE FROM interviews; DELETE FROM queue; DELETE FROM job_history; DELETE FROM jobs;');
});

describe('application deadline', () => {
  const NOW = Date.UTC(2026, 11, 17);
  it.each([
    ['<script type="application/ld+json">{"validThrough":"2026-12-21T00:00"}</script>', '2026-12-21'],
    ['<p>Apply by December 20, 2026.</p>', '2026-12-20'],
    ['<p>Applications close on 22 Dec</p>', '2026-12-22'],
    ['<p>Application deadline: Monday, Jan 4</p>', '2027-01-04'],
    ['<p>Last date to apply: 2026-12-19</p>', '2026-12-19'],
    ['<p>Closing date: 12/01/2027</p>', '2027-01-12'],
    ['<p>We work to tight deadlines. Apply by sending us your CV.</p>', null],
    ['<p>Posted on 10/28/2025</p>', null],
  ])('%s → %s', (html, expected) => {
    expect(statedDeadline(html, NOW)).toBe(expected);
  });

  it('is stored from the description or the page when the role is checked', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const a = add('Desc Co'); const b = add('Page Co'); const c = add('Quiet Co');
    const pages: Record<string, string> = { [row(b).url]: `<p>Apply by ${soon}</p>` };
    await retireOldPages(
      [{ ...row(a), description: `Great role. Application deadline: ${soon}` }, row(b), row(c)],
      () => {},
      async (url: string) => ({ status: 200, text: pages[url] ?? '<p>About us</p>' }),
    );
    expect([row(a).deadline, row(b).deadline, row(c).deadline]).toEqual([soon, soon, null]);
  });
});

describe('applied-company mark', () => {
  it('lists other roles at the same company that were applied to, and nothing else', () => {
    const open = add('Acme Inc', 'Platform Engineer');
    add('Acme', 'Backend Engineer', 'applied');
    add('Acme', 'Data Engineer', 'rejected');
    add('Acme', 'QA Engineer', 'skipped');
    add('Other Co', 'Backend Engineer', 'applied');
    expect(appliedHere(row(open)).map((o) => o.title).sort()).toEqual(['Backend Engineer', 'Data Engineer']);
    const self = add('Solo Co', 'Backend Engineer', 'applied');
    expect(appliedHere(row(self))).toEqual([]);
  });
});

describe('quiet applications', () => {
  it('lists applied roles with no movement for 60 days, and "still waiting" takes one off the list', () => {
    const old = add('Silent Co', 'Backend Engineer', 'applied');
    const recent = add('Recent Co', 'Backend Engineer', 'applied');
    const moved = add('Moved Co', 'Backend Engineer', 'interviewing');
    db.prepare(`UPDATE job_history SET ts = datetime('now', '-61 days') WHERE job_id IN (?, ?)`).run(old, moved);
    db.prepare(`UPDATE job_history SET ts = datetime('now', '-59 days') WHERE job_id = ?`).run(recent);
    expect((today().quiet as any[]).map((q) => q.company)).toEqual(['Silent Co']);
    setJobStatus(old, 'applied', 'still waiting');
    expect(today().quiet).toEqual([]);
  });
});

describe('follow-up cap', () => {
  const count = (id: string) => (db.prepare(`SELECT COUNT(*) n FROM queue WHERE kind = 'followup' AND job_id = ?`).get(id) as any).n;
  const ask = (id: string) => addQueue('referral', id, 'Referral ask', { body: 'hi', sequence: { next: [{ afterDays: 4, body: 'one' }, { afterDays: 9, body: 'two' }] } });

  it('a second referral ask for the same application adds no more nudges', () => {
    const id = add('Capped Co');
    decide(ask(id), 'done');
    expect(count(id)).toBe(2);
    decide(ask(id), 'done');
    expect(count(id)).toBe(2);
  });

  it('a third follow-up is refused however it is queued; a rejected one frees its place', () => {
    const id = add('Cli Co');
    const first = addQueue('followup', id, 'one', {});
    addQueue('followup', id, 'two', {});
    expect(() => addQueue('followup', id, 'three', {})).toThrow(/already has 2 follow-ups/);
    decide(first, 'reject');
    expect(() => addQueue('followup', id, 'three', {})).not.toThrow();
  });
});

describe('calendar invites', () => {
  it.each(['awaiting-approval', 'approved', 'referral-pending', 'shortlisted'])('do not move a role that is %s', async (status) => {
    saveSearch((c) => { c.calendar = { enabled: true }; });
    acknowledgeGmail();
    const id = add('Invite Co', 'Backend Engineer', status);
    events = [{ calendarId: `e-${status}`, company: 'Invite Co', round: 'hr', start: new Date(Date.now() + 100 * 3600_000).toISOString() }];
    await syncInterviews();
    expect(row(id).status).toBe(status);
  });

  it('link and move once the role is marked applied', async () => {
    const id = add('Invite Co', 'Backend Engineer', 'approved');
    events = [{ calendarId: 'same', company: 'Invite Co', round: 'hr', start: new Date(Date.now() + 100 * 3600_000).toISOString() }];
    await syncInterviews();
    setJobStatus(id, 'applied');
    await syncInterviews();
    expect(row(id).status).toBe('interviewing');
    expect(db.prepare(`SELECT job_id FROM interviews WHERE calendar_id = 'same'`).get()).toEqual({ job_id: id });
  });
});

describe('unreadable descriptions', () => {
  const thin = (id: string, tries: number, hoursAgo: number) => db.prepare(`UPDATE jobs SET description = 'short', jd_status = 'missing',
    triage = '{"verdict":"SKIP"}', jd_tries = ?, jd_tried_at = datetime('now', ?) WHERE id = ?`).run(tries, `-${hoursAgo} hours`, id);

  beforeEach(() => { atsText = ''; saveSearch((c) => { c.sources.firecrawl = { ...c.sources.firecrawl, enabled: false }; }); });

  it('a description that loads on a retry sends the role back for review, even one the thin review skipped', async () => {
    const id = add('Retry Co');
    thin(id, 1, 49);
    setJobStatus(id, 'skipped', 'triage SKIP 1.0/5: JD incomplete');
    atsText = 'Responsibilities and requirements. '.repeat(60);
    expect(await retryUnread(() => {})).toBe(1);
    expect(row(id)).toMatchObject({ status: 'sourced', triage: null, jd_status: 'full' });
  });

  it('a failed retry is counted and waits another 48 hours; after three tries it stops', async () => {
    const id = add('Still Thin Co');
    thin(id, 1, 49);
    expect(await retryUnread(() => {})).toBe(0);
    expect(row(id).jd_tries).toBe(2);
    expect(row(id).triage).not.toBeNull();
    await retryUnread(() => {});
    expect(row(id).jd_tries).toBe(2);
    thin(id, 3, 500);
    await retryUnread(() => {});
    expect(row(id).jd_tries).toBe(3);
  });

  it('leaves a role the user skipped alone', async () => {
    const id = add('Mine Co');
    thin(id, 1, 49);
    setJobStatus(id, 'skipped', 'skipped on review');
    atsText = 'Responsibilities and requirements. '.repeat(60);
    expect(await retryUnread(() => {})).toBe(0);
    expect(row(id).status).toBe('skipped');
  });
});

describe('interview red flags', () => {
  it('is a desk mode that needs a role', () => {
    const id = add('Flag Co');
    expect(modeArgs('interview-redflag', { jobId: id, input: 'They could not say who I would report to.' }))
      .toEqual(['interview-redflag', '--job', id, '--input', 'They could not say who I would report to.']);
    expect(() => modeArgs('interview-redflag', {})).toThrow(/needs a role/);
  });
});
