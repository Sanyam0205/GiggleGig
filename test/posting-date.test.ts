// Reposted roles: boards re-date them, but the posting page keeps the first date. That page date retires a role older than maxAgeDays.
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { retireOldPages, statedPosted } from '../os/pipeline/jd.ts';

const NOW = Date.UTC(2026, 11, 17);

describe('statedPosted', () => {
  it('reads the date a page states', () => {
    expect(statedPosted('<div>Remote Job | Posted on 10/28/2025</div>', NOW)).toBe('2025-10-28');
    expect(statedPosted('<p>Date posted: 2025-10-28</p>', NOW)).toBe('2025-10-28');
    expect(statedPosted('<span>Posted: Oct 28, 2025</span>', NOW)).toBe('2025-10-28');
    expect(statedPosted('<span>Posted 28 October 2025</span>', NOW)).toBe('2025-10-28');
    expect(statedPosted('<span>Posted 3 months ago</span>', NOW)).toBe('2026-09-18');
  });

  it('prefers schema.org datePosted, skips non-dates and scripts, and takes the newer reading of an ambiguous date', () => {
    expect(statedPosted('<script type="application/ld+json">{"@type":"JobPosting","datePosted":"2025-09-01"}</script><p>Posted on 12/01/2026</p>', NOW)).toBe('2025-09-01');
    expect(statedPosted('<p>First posted on Himalayas.</p><p>Posted on 10/28/2025</p>', NOW)).toBe('2025-10-28');
    expect(statedPosted('<script>var t = "Posted on 01/01/2020";</script><p>About the role</p>', NOW)).toBeNull();
    expect(statedPosted('<p>Posted on 03/04/2026</p>', NOW)).toBe('2026-04-03');
    expect(statedPosted('<p>Posted on 01/05/2027</p>', NOW)).toBeNull(); // future: not trusted
    expect(statedPosted('<p>Posted today</p>', NOW)).toBeNull();
  });
});

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] };
const row = (n: string) => db.prepare('SELECT id, url, apply_url, status, posted_at FROM jobs WHERE company = ?').get(`Co ${n}`) as any;
const note = (n: string) => (db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(row(n).id) as any)?.note as string;

describe('retireOldPages', () => {
  const asked: string[] = [];
  const pages: Record<string, string> = {
    old: '<p>Remote Job | Posted on 10/28/2025</p>',
    fresh: `<p>Posted on ${new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)}</p>`,
    picked: '<p>Posted on 10/28/2025</p>',
    slip: '<p>Posted on 10/28/2025</p>',
    plain: '<p>About the role</p>',
  };
  const fetchPage = async (url: string) => { asked.push(url); return { status: 200, text: pages[url.split('/').pop()!] ?? '' }; };

  beforeEach(() => {
    asked.length = 0;
    db.exec('DELETE FROM queue; DELETE FROM job_history; DELETE FROM jobs;');
    ingest([...Object.keys(pages).map((n) => ({ source: 'himalayas', company: `Co ${n}`, title: 'Software Engineer', url: `https://example.test/${n}`, postedAt: new Date().toISOString() })),
      { source: 'jobspy:linkedin', company: 'Co linked', title: 'Software Engineer', url: 'https://www.linkedin.com/jobs/view/123', postedAt: new Date().toISOString() }], cfg);
    db.prepare(`UPDATE jobs SET status = 'shortlisted' WHERE company = 'Co picked'`).run();
    db.prepare(`UPDATE jobs SET status = 'awaiting-approval' WHERE company = 'Co slip'`).run();
  });

  it('skips open roles whose page is older than maxAgeDays, keeps the rest, and never reads LinkedIn or a slip', async () => {
    const rows = ['old', 'fresh', 'picked', 'slip', 'plain', 'linked'].map(row);
    const shut = await retireOldPages(rows, () => {}, fetchPage);
    expect([...shut].sort()).toEqual([row('old').id, row('picked').id].sort());
    expect(row('old').status).toBe('skipped');
    expect(row('old').posted_at).toBe('2025-10-28');
    expect(note('old')).toMatch(/posting page says posted 2025-10-28/);
    expect(row('picked').status).toBe('skipped');
    expect(row('fresh').status).toBe('sourced');
    expect(row('plain').status).toBe('sourced');
    expect(row('slip').status).toBe('awaiting-approval');
    expect(asked.some((u) => u.includes('linkedin') || u.endsWith('/slip'))).toBe(false);
  });
});
