import { describe, expect, it, vi } from 'vitest';
import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { arcJob, considerJob, fetchHirist, fetchInvestor, getroJob, hiristJob, nextDataJd } from '../os/sources/curated.ts';
import { instahyreRows } from '../os/sources/startups.ts';

const cfg = { ...defaultSearch(), fit: { maxYears: 2 }, preferences: { country: 'Canada' } } as SearchConfig;
const json = (b: unknown, init?: ResponseInit) => new Response(JSON.stringify(b), init);

describe('Hirist', () => {
  const row = { id: 77001, title: 'Acme - Backend Developer', jobdesignation: 'Backend Developer', status: 1, min: 0, max: 2, workFromHome: 0, createdTimeMs: 1798050600000, tags: [{ name: 'Python' }], locations: [{ name: 'Remote' }], companyData: { companyName: 'Acme' } };
  it('reads years, place and link', () => {
    expect(hiristJob(row)).toMatchObject({ company: 'Acme', title: 'Backend Developer', expMin: 0, remote: true, workMode: 'remote', url: 'https://www.hirist.com/j/acme-backend-developer-77001' });
    expect(hiristJob({ ...row, status: 0 })).toBeNull();
  });
  it('asks only for the candidate\'s years and stops when refused', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: any) => (urls.push(String(u)), urls.length === 1 ? json({ data: [row] }) : new Response('', { status: 429 })));
    try { expect(await fetchHirist({ ...cfg, sources: { ...cfg.sources, hiristSkills: ['python:9', 'llm:5', 'rag:6'] } }, () => {}, 0)).toHaveLength(1); } finally { vi.unstubAllGlobals(); }
    expect(urls[0]).toContain('maxexp=2');
    expect(urls).toHaveLength(2);
  });
});

it('Arc keeps permanent roles open to the candidate\'s country', () => {
  const j = { title: 'Developer', jobType: 'permanent', requiredCountries: [], urlString: 'dev', randomKey: 'k1', experienceLevel: 'mid', postedAt: 1798025555, company: { randomKey: null } };
  expect(arcJob(j, true, 'CA', 'Canada')).toMatchObject({ location: 'Worldwide', url: 'https://arc.dev/remote-jobs/details/dev-k1' });
  expect(arcJob({ ...j, requiredCountries: ['US'] }, true, 'CA', 'Canada')).toBeNull();
  expect(arcJob({ ...j, title: 'Developer - PT - Worldwide' }, true, 'CA', 'Canada')).toBeNull();
  expect(arcJob({ ...j, experienceLevel: 'senior' }, true, 'CA', 'Canada')!.expMin).toBe(5);
});

it('Instahyre listing rows give company, title, cities and work from home', () => {
  const rows = instahyreRows(`<li><a href="https://www.instahyre.com/job-1-dev-at-acme-pune/">Acme - Python Developer</a>, Pune,Delhi </li>
    <li> <a href="https://www.instahyre.com/job-2-dev-at-b/">B &amp; Co - Developer - Node</a>, Work From Home </li>`);
  expect(rows).toMatchObject([{ company: 'Acme', title: 'Python Developer', location: 'Pune, Delhi', remote: false }, { company: 'B & Co', title: 'Developer - Node', workMode: 'remote' }]);
});

describe('investor boards', () => {
  it('keep the stated work mode and drop closed applications', () => {
    expect(getroJob('accel', { title: 'Engineer', url: 'https://a.test/1', work_mode: 'on_site', organization: { name: 'Acme' }, locations: ['Toronto'], created_at: 1798035234 })).toMatchObject({ workMode: 'onsite', location: 'Toronto' });
    const c = { title: 'Engineer', applyUrl: 'https://a.test/2', companyName: 'Acme', remote: false, hybrid: true, minYearsExp: 5, applicationWindow: { status: 'accepting' } };
    expect(considerJob('peakxv', c)).toMatchObject({ workMode: 'hybrid', expMin: 5 });
    expect(considerJob('peakxv', { ...c, applicationWindow: { status: 'closed' } })).toBeNull();
  });
  it('a Consider board gets back the session its page gave', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_u: any, i: RequestInit) => { seen.push(i); return seen.length === 1 ? new Response('"csrfToken":"abcdefgh12"', { headers: { 'set-cookie': 's=1; Path=/' } }) : json({ jobs: [] }); });
    try { await fetchInvestor({ name: 'X', key: 'x', kind: 'consider', id: 'x', url: 'https://jobs.x.test/jobs' }, cfg, () => {}); } finally { vi.unstubAllGlobals(); }
    expect(seen[1].headers).toMatchObject({ cookie: 's=1', 'x-csrf-token': 'abcdefgh12' });
    expect(JSON.parse(String(seen[1].body)).query.locations).toEqual(['Canada']);
  });
});

it('finds the longest description in a page\'s embedded data', () => {
  expect(nextDataJd(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { a: { description: 'short' }, job: { description: 'the long one here' } } } })}</script>`)).toBe('the long one here');
});
