// New job sources: what they may fetch, what they may send, and that one source failing never breaks a scan.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => ({ runId: 1, ok: false, text: '', error: 'no agents in tests' })),
}));
vi.mock('../os/engine/scan.ts', () => ({ engineScan: vi.fn(async () => { throw new Error('board scan exploded'); }) }));
vi.mock('../os/sources/feeds.ts', () => ({
  fetchRemoteOk: vi.fn(async () => [{ source: 'remoteok', company: 'Example Co', title: 'Nurse', url: 'https://example.test/jobs/1', location: 'Remote' }]),
  fetchRemotive: vi.fn(async () => { throw new Error('feed is down'); }),
  fetchHackerNews: vi.fn(async () => []),
}));

import { defaultSearch, loadSearch, saveSearch, type SearchConfig } from '../os/config.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { db } from '../os/db.ts';
import { scout } from '../os/pipeline/scout.ts';
import { sourcesReport } from '../os/server.ts';
import { atsQueries, fetchAtsSearch, fetchFirecrawlApi, firecrawlQueries, parseResult } from '../os/sources/firecrawl-api.ts';
import { allowedByRobots, HostPacer, isPublicUrl, parseRobots, robotsAllows } from '../os/sources/polite.ts';
import { extractJobs, fetchRendered } from '../os/sources/rendered.ts';
import { fetchJSearch } from '../os/sources/apis.ts';
import { fetchInstahyre, fetchRemoteRocketship } from '../os/sources/startups.ts';

const cfg = (patch: Partial<SearchConfig> = {}): SearchConfig => ({ ...defaultSearch(), queries: ['staff nurse', 'icu nurse'], titleInclude: ['nurse'], locations: ['Toronto', 'Canada'], ...patch });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('public URLs only', () => {
  it('accepts ordinary web addresses', () => {
    for (const u of ['https://careers.example.com/jobs', 'http://example.org/a?b=1']) expect(isPublicUrl(u)).toBe(true);
  });
  it('refuses this machine, private networks, credentials and other schemes', () => {
    for (const u of ['http://localhost:4321/api/today', 'http://127.0.0.1/x', 'http://192.168.1.10/x', 'http://10.0.0.5/x', 'http://172.20.1.1/x',
      'http://169.254.169.254/latest/meta-data', 'http://[::1]/x', 'http://printer.local/x', 'http://intranet/x', 'https://user:pass@example.com/x',
      'file:///etc/passwd', 'ftp://example.com/x', 'not a url', '', null]) expect(isPublicUrl(u)).toBe(false);
  });
});

describe('robots.txt', () => {
  const rules = parseRobots(['User-agent: *', 'Disallow: /private/', 'Disallow: /*.pdf$', 'Allow: /private/jobs/', 'Crawl-delay: 5', '', 'User-agent: BadBot', 'Disallow: /'].join('\n'));
  it('uses the * group, longest rule wins, Allow wins a tie', () => {
    expect(robotsAllows(rules, '/careers')).toBe(true);
    expect(robotsAllows(rules, '/private/reports')).toBe(false);
    expect(robotsAllows(rules, '/private/jobs/42')).toBe(true);
    expect(robotsAllows(rules, '/files/cv.pdf')).toBe(false);
    expect(rules.crawlDelay).toBe(5);
  });
  it('obeys a group that names this app', () => {
    expect(robotsAllows(parseRobots('User-agent: GiggleGig\nDisallow: /\n\nUser-agent: *\nAllow: /'), '/careers')).toBe(false);
  });
  it('allows when there is no robots.txt and refuses when it cannot be read', async () => {
    expect((await allowedByRobots('https://a.example.com/careers', async () => new Response('', { status: 404 }))).allowed).toBe(true);
    expect((await allowedByRobots('https://b.example.com/careers', async () => new Response('', { status: 503 }))).allowed).toBe(false);
    expect((await allowedByRobots('https://c.example.com/careers', async () => { throw new Error('timeout'); })).allowed).toBe(false);
    expect((await allowedByRobots('https://d.example.com/careers', async () => new Response('User-agent: *\nDisallow: /careers'))).allowed).toBe(false);
  });
  it('spaces requests to one host', async () => {
    const pacer = new HostPacer();
    let t = 1000; const slept: number[] = [];
    const sleep = async (ms: number) => { slept.push(ms); t += ms; };
    await pacer.wait('a.example.com', 2000, () => t, sleep);
    await pacer.wait('a.example.com', 2000, () => t, sleep);
    await pacer.wait('b.example.com', 2000, () => t, sleep);
    expect(slept).toEqual([2000]);
  });
});

describe('rendered career pages', () => {
  const target = { name: 'Example Health', careersUrl: 'https://careers.example.com/open-roles', render: true };
  const links = [
    { href: 'https://careers.example.com/jobs/123-staff-nurse', text: 'Staff Nurse\nToronto' },
    { href: 'https://careers.example.com/jobs/123-staff-nurse#apply', text: 'Staff Nurse' },
    { href: 'https://careers.example.com/jobs/124-accountant', text: 'Accountant' },
    { href: 'https://careers.example.com/about', text: 'About' },
    { href: 'https://careers.example.com/jobs', text: 'All jobs' },
    { href: 'http://localhost/jobs/1', text: 'ICU Nurse' },
    { href: 'https://twitter.com/example', text: 'Nurse stories' },
  ];
  it('keeps real postings that match the target titles, once each', () => {
    const jobs = extractJobs(links, target, cfg(), target.careersUrl);
    expect(jobs).toEqual([{ source: 'rendered:careers.example.com', company: 'Example Health', title: 'Staff Nurse', url: 'https://careers.example.com/jobs/123-staff-nurse', applyUrl: 'https://careers.example.com/jobs/123-staff-nurse', remote: false }]);
  });
  it('reads only companies marked for rendering, honours robots.txt, and survives one page failing', async () => {
    const targets = [target, { name: 'Blocked Co', careersUrl: 'https://blocked.example.com/careers', render: true },
      { name: 'Broken Co', careersUrl: 'https://broken.example.com/careers', render: true }, { name: 'Not Marked', careersUrl: 'https://plain.example.com/careers' },
      { name: 'Local', careersUrl: 'http://127.0.0.1:9/careers', render: true }];
    const opened: string[] = []; const log: string[] = [];
    const run = async (fn: any) => fn(async (url: string) => { opened.push(url); if (url.includes('broken')) throw new Error('timeout'); return links; });
    const robots = async (url: string) => ({ allowed: !url.includes('blocked') });
    const jobs = await fetchRendered(cfg({ sources: { ...defaultSearch().sources, rendered: { enabled: true, maxPages: 15, perHostDelayMs: 0 } } }), targets as any, (l) => log.push(l), run as any, robots as any);
    expect(opened).toEqual(['https://careers.example.com/open-roles', 'https://broken.example.com/careers']);
    expect(jobs).toHaveLength(1);
    expect(log.join('\n')).toMatch(/Blocked Co: skipped, its robots\.txt/);
    expect(log.join('\n')).toMatch(/Broken Co: could not read the page/);
  });
});

describe('ATS search', () => {
  it('builds one site: query per system from titles and locations only', () => {
    const q = atsQueries(cfg({ queries: ['frontend engineer', 'react "lead"'], locations: ['London'], remote: { accept: true } }));
    expect(q).toHaveLength(7);
    expect(q[0]).toBe('site:jobs.ashbyhq.com ("frontend engineer" OR "react lead") (remote OR "London")');
    expect(atsQueries(cfg({ queries: ['nurse'], remote: { accept: true, only: true } }))[2]).toBe('site:jobs.lever.co ("nurse") remote');
    expect(atsQueries(cfg({ queries: [] }))).toEqual([]);
  });
  it('asks for the past week and tags what it finds', async () => {
    const bodies: any[] = [];
    const fetchImpl = async (_url: any, init: any) => { bodies.push(JSON.parse(init.body)); return json({ data: { web: [{ url: 'https://jobs.lever.co/acme/1', title: 'Acme - Staff Nurse' }] } }); };
    const jobs = await fetchAtsSearch(cfg(), () => {}, fetchImpl as any, 'k');
    expect(bodies.map((b) => b.tbs)).toEqual(Array(7).fill('qdr:w'));
    expect(jobs).toEqual([expect.objectContaining({ source: 'ats-search', company: 'Acme', title: 'Staff Nurse' })]);
  });
  it('reads company and role from Workday and Greenhouse results', () => {
    expect(parseResult('Staff Nurse', 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/R-1')).toEqual({ title: 'Staff Nurse', company: 'Acme' });
    expect(parseResult('Job Application for Staff Nurse at Acme', 'https://job-boards.greenhouse.io/acme/jobs/1')).toEqual({ title: 'Staff Nurse', company: 'Acme' });
  });
});

describe('Firecrawl API', () => {
  it('sends only role titles and locations', () => {
    const c = cfg({ preferences: { country: 'Canada', currency: 'CAD', seniority: 'senior', notes: ['SECRET-NOTE call me on 555-0100'], exclude: ['SECRET-EXCLUDE'] } });
    const queries = firecrawlQueries(c);
    expect(queries).toEqual(['staff nurse jobs Toronto', 'staff nurse jobs Canada', 'icu nurse jobs Toronto', 'icu nurse jobs Canada']);
    const allowedWords = new Set([...c.queries, ...c.locations, 'jobs', 'remote'].join(' ').toLowerCase().split(/\s+/));
    for (const q of queries) for (const w of q.toLowerCase().split(/\s+/)) expect(allowedWords.has(w)).toBe(true);
    expect(firecrawlQueries(cfg({ remote: { accept: true, only: true } }))[0]).toBe('remote staff nurse jobs Toronto');
    expect(firecrawlQueries(cfg({ sources: { ...defaultSearch().sources, firecrawlApi: { enabled: true, maxCalls: 1 } } }))).toHaveLength(1);
  });
  it('is skipped without a key and never calls out', async () => {
    const fetchImpl = vi.fn();
    expect(await fetchFirecrawlApi(cfg(), () => {}, fetchImpl as any, '')).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('posts the query with the key in the header, and keeps only public job links', async () => {
    const calls: any[] = [];
    const fetchImpl = async (url: any, init: any) => {
      calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
      return json({ data: { web: [
        { url: 'https://boards.greenhouse.io/examplehealth/jobs/1', title: 'Staff Nurse - Toronto', description: 'Full time' },
        { url: 'https://boards.greenhouse.io/examplehealth/jobs/1', title: 'Staff Nurse - Toronto' },
        { url: 'http://192.168.0.2/jobs/1', title: 'ICU Nurse at Inside Co' },
        { url: 'https://www.youtube.com/watch?v=1', title: 'A day as a nurse' },
      ] } });
    };
    const jobs = await fetchFirecrawlApi(cfg({ queries: ['staff nurse'], locations: ['Toronto'] }), () => {}, fetchImpl as any, 'test-key');
    expect(calls).toEqual([{ url: 'https://api.firecrawl.dev/v2/search', body: { query: 'staff nurse jobs Toronto', limit: 10 }, auth: 'Bearer test-key' }]);
    expect(jobs).toEqual([expect.objectContaining({ source: 'firecrawl-api', company: 'Examplehealth', title: 'Staff Nurse', url: 'https://boards.greenhouse.io/examplehealth/jobs/1' })]);
  });
  it('stops when out of credits and survives a failing search', async () => {
    const log: string[] = []; let n = 0;
    const fetchImpl = async () => (++n === 1 ? json({}, 500) : n === 2 ? json({}, 402) : json({ data: [] }));
    await fetchFirecrawlApi(cfg(), (l) => log.push(l), fetchImpl as any, 'k');
    expect(n).toBe(2);
    expect(log.join('\n')).toMatch(/failed: 500/);
    expect(log.join('\n')).toMatch(/out of credits/);
  });
  it('reads company and role from common result titles', () => {
    expect(parseResult('Staff Nurse at Example Health | Careers', 'https://example.com/jobs/1')).toEqual({ title: 'Staff Nurse', company: 'Example Health' });
    expect(parseResult('Example Health is hiring a Staff Nurse', 'https://example.com/jobs/1')).toEqual({ company: 'Example Health', title: 'Staff Nurse' });
    expect(parseResult('Staff Nurse', 'https://jobs.lever.co/example-health/abc')).toEqual({ title: 'Staff Nurse', company: 'Example Health' });
  });
});

describe('a scan survives failing sources', () => {
  it('saves what the working sources found and logs the rest', async () => {
    saveSearch((c) => {
      c.titleInclude = ['nurse']; c.queries = ['nurse'];
      c.sources.jobspy.enabled = false; c.sources.startups.enabled = false; c.sources.webSearch.enabled = false;
      c.sources.remoteok = true; c.sources.remotive = true; c.sources.hackernews = true;
      if (c.sources.firecrawl) c.sources.firecrawl.enabled = false;
      c.sources.apis = { ...c.sources.apis, jsearch: false, adzuna: false, jooble: false };
    });
    const stats = await scout();
    expect(process.env.FIRECRAWL_API_KEY).toBeUndefined();
    expect(stats).toMatchObject({ seen: 1, inserted: 1 });
    expect((db.prepare(`SELECT COUNT(*) n FROM jobs WHERE company = 'Example Co'`).get() as any).n).toBe(1);
    const log = (db.prepare(`SELECT text FROM events ORDER BY id`).all() as any[]).map((e) => e.text).join('\n');
    expect(log).toMatch(/ats failed: board scan exploded/);
    expect(log).toMatch(/remotive failed: feed is down/);
    const last = sourcesReport().lastScout!;
    expect(last.health).toMatchObject({ ats: { found: 0, error: 'board scan exploded' }, remotive: { error: 'feed is down' } });
    expect(Object.values(last.health as Record<string, { found: number }>).reduce((n, h) => n + h.found, 0)).toBe(1);
    expect(last.filtered).toEqual([]);
    ingest([{ source: 'remoteok', company: 'Other Co', title: 'Chef', url: 'https://example.test/jobs/chef', remote: true }], loadSearch());
    expect(sourcesReport().lastScout!.filtered).toEqual([{ reason: 'title: no target keyword', n: 1 }]);
    // Run again: the same posting is recognised, not stored twice.
    expect(await scout()).toMatchObject({ inserted: 0, merged: 1 });
  });
});

describe('broken sources (sourcing plan step 6)', () => {
  const startups = (patch: Partial<SearchConfig['sources']['startups']>) => cfg({ sources: { ...defaultSearch().sources, startups: { ...defaultSearch().sources.startups, ...patch } } });

  it('JSearch asks for the profile\'s country, and for none when the profile names none', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: any) => (urls.push(String(u)), json({ data: { jobs: [] } })));
    process.env.JSEARCH_API_KEY = 'test-key';
    try {
      const c = cfg({ sources: { ...defaultSearch().sources, apis: { ...defaultSearch().sources.apis, jsearchPerRun: 1, places: ['Toronto'] } } });
      await fetchJSearch({ ...c, preferences: { country: 'Canada' } }, () => {});
      await fetchJSearch({ ...c, preferences: {} }, () => {});
    } finally { delete process.env.JSEARCH_API_KEY; vi.unstubAllGlobals(); }
    expect(urls[0]).toMatch(/&country=ca&/);
    expect(urls[1]).not.toMatch(/country=/);
  });

  it('stops a board at its first 429, after every page has been tried once', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: any) => (urls.push(String(u)), urls.length < 3 ? new Response('<li><a href="https://www.instahyre.com/job-1-dev-at-acme-pune/">Acme - Developer</a>, Pune </li>') : new Response('', { status: 429 })));
    const log: string[] = [];
    try { await fetchInstahyre({ ...cfg(), sources: { ...cfg().sources, instahyrePages: ['python', 'react'] } }, (l) => log.push(l)); } finally { vi.unstubAllGlobals(); }
    expect(urls.map((u) => new URL(u).pathname + new URL(u).search)).toEqual(['/python-jobs/?page=1', '/react-jobs/?page=1', '/python-jobs/?page=2']);
    expect(log.join('\n')).toMatch(/rate-limited \(429\), 1 pages left/);
  }, 15_000);

  it('RemoteRocketship names a role slug the site does not know, once', async () => {
    const page = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { initialJobOpenings: [
      { roleTitle: 'Nurse', company: { name: 'Acme' }, locationType: 'remote', url: 'https://example.test/j/1', created_at: '2026-12-01' }] } } })}</script>`;
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: any) => (urls.push(String(u)), /dead-role|page=2/.test(String(u)) ? new Response('', { status: 404 }) : new Response(page)));
    const log: string[] = [];
    let jobs: any[] = [];
    try { jobs = await fetchRemoteRocketship(startups({ remoteCountry: 'Canada', rocketshipRoles: ['dead-role', 'nurse'] }), (l) => log.push(l)); } finally { vi.unstubAllGlobals(); }
    expect(urls.filter((u) => u.includes('dead-role'))).toHaveLength(1); // no page 2 or 3 for a dead slug
    expect(jobs).toHaveLength(1); // the live role keeps page 1 when page 2 fails
    expect(log.join('\n')).toMatch(/1 of 2 pages failed: dead-role: 404/);
  }, 15_000);
});
