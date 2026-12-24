// Curated boards that state what the big boards leave out: years asked, remote or office, which countries may apply.
// Public endpoints, no sign-in, read gently. Everything candidate-specific comes from settings.
import { countryCode } from '../locale.ts';
import type { SearchConfig } from '../config.ts';
import { toIso, type Log, type RawJob } from './types.ts';

const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const home = (cfg: SearchConfig) => cfg.preferences?.country || cfg.sources.startups.remoteCountry;

async function get(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { ...UA, ...init.headers }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} ← ${url}`);
  return res;
}

const HIRIST = 'https://gladiator.hirist.com/job';
/** The site's robots.txt asks for ten seconds between requests. */
export const HIRIST_PAUSE_MS = 10_000;

/** Hirist: `hiristSkills` entries are "python:9" (its keyword page and that keyword's id). Asks only for the years the candidate has. */
export async function fetchHirist(cfg: SearchConfig, log: Log, gap = HIRIST_PAUSE_MS): Promise<RawJob[]> {
  const jobs: RawJob[] = [];
  const failed: string[] = [];
  for (const [i, skill] of (cfg.sources.hiristSkills ?? []).entries()) {
    if (i) await pause(gap);
    const id = skill.split(':')[1];
    try {
      const d = await (await get(`${HIRIST}/keyword/?query=${id}&page=0&industry=&keywordId=${id}&size=50&minexp=0&maxexp=${cfg.fit?.maxYears ?? 5}`)).json() as { data?: any[] };
      jobs.push(...(d.data ?? []).map(hiristJob).filter(Boolean) as RawJob[]);
    } catch (e: any) {
      failed.push(`${skill}: ${e.message}`);
      if (/^(403|429)\b/.test(e.message)) break;
    }
  }
  log(`Hirist → ${jobs.length} postings${failed.length ? ` (failed: ${failed[0]})` : ''}`);
  return jobs;
}

export function hiristJob(j: any): RawJob | null {
  if (!j?.id || j.status !== 1) return null;
  const places = (j.locations ?? j.location ?? []).map((l: any) => l.name).join(', ');
  const remote = Boolean(j.workFromHome) || /\bremote\b|work from home/i.test(places);
  const slug = String(j.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const url = `https://www.hirist.com/j/${slug}-${j.id}`;
  return {
    source: 'hirist', company: j.companyData?.companyName ?? String(j.title).split(' - ')[0], title: j.jobdesignation || String(j.title).split(' - ').slice(1).join(' - ') || j.title,
    location: places || undefined, remote, workMode: remote ? 'remote' : undefined, url, applyUrl: url, expMin: j.min ?? undefined,
    description: [`Experience: ${j.min}-${j.max} years`, j.tags?.length && `Skills: ${j.tags.map((t: any) => t.name).join(', ')}`].filter(Boolean).join('\n\n'),
    postedAt: toIso(j.createdTimeMs),
  };
}

/** Hirist's own record of one posting: its text, or closed. */
export async function hiristDetail(url: string): Promise<{ html: string } | { closed: true } | null> {
  const id = /-(\d{5,})\/?(?:\?|$)/.exec(url)?.[1];
  if (!id) return null;
  const res = await fetch(`${HIRIST}/detail?jobcode=${id}`, { headers: UA, signal: AbortSignal.timeout(25_000) });
  if (res.status === 404 || res.status === 410) return { closed: true };
  if (!res.ok) return null;
  const d = (await res.json() as { data?: any }).data;
  if (!d?.id) return { closed: true };
  if (d.status !== undefined && d.status !== 1) return { closed: true };
  return d.introText ? { html: d.introText } : null;
}

const nextProps = (html: string): any => {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('page has no embedded listing data (blocked or changed)');
  return JSON.parse(m[1]).props?.pageProps ?? {};
};

/** Arc.dev: remote jobs with the countries each accepts. Pages: newest first. */
export async function fetchArc(cfg: SearchConfig, log: Log, gap = 1500): Promise<RawJob[]> {
  const code = countryCode(home(cfg)) ?? '';
  const jobs: RawJob[] = [];
  try {
    for (const n of [1, 2, 3]) {
      if (n > 1) await pause(gap);
      const pp = nextProps(await (await get(`https://arc.dev/remote-jobs?page=${n}`)).text());
      jobs.push(...[...(pp.arcJobs ?? []).map((j: any) => arcJob(j, true, code, home(cfg))), ...(pp.externalJobs ?? []).map((j: any) => arcJob(j, false, code, home(cfg)))].filter(Boolean) as RawJob[]);
    }
  } catch (e: any) { log(`Arc failed: ${e.message}`); if (!jobs.length) throw e; }
  log(`Arc → ${jobs.length} open to ${home(cfg) || 'you'}`);
  return jobs;
}

/** Null when the posting does not accept the candidate's country, or is part-time or freelance. */
export function arcJob(j: any, own: boolean, code: string, country: string): RawJob | null {
  const countries: string[] = j?.requiredCountries ?? [];
  if (!j?.title || (countries.length && !countries.includes(code)) || (j.jobType && j.jobType !== 'permanent') || /\bPT\b|part[- ]time/i.test(j.title)) return null;
  const levels: string[] = [].concat(j.experienceLevels ?? j.experienceLevel ?? []);
  const url = `https://arc.dev/remote-jobs/${own ? 'details' : 'j'}/${j.urlString}-${j.randomKey}`;
  return {
    source: 'arc', company: j.company?.name ?? 'Arc client', title: j.title, location: countries.length ? `Remote, ${country}` : 'Worldwide', remote: true, workMode: 'remote', url, applyUrl: url,
    // Arc's "senior" starts at five years; its other levels overlap, so the posting's text decides.
    expMin: levels.length && levels.every((l) => l === 'senior') ? 5 : undefined,
    description: [levels.length && `Level: ${levels.join(', ')}`, j.categories?.length && `Skills: ${j.categories.map((c: any) => c.name).join(', ')}`].filter(Boolean).join('\n\n'),
    salaryMin: j.minAnnualSalary ?? undefined, salaryMax: j.maxAnnualSalary ?? undefined, currency: j.minAnnualSalary ? 'USD' : undefined, postedAt: toIso(j.postedAt),
  };
}

/** The longest description inside a page's embedded data (Arc shows its job text this way). */
export function nextDataJd(html: string): string | null {
  let best = '';
  const walk = (o: any, d = 0) => {
    if (!o || typeof o !== 'object' || d > 8) return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') { if (/description|introText/i.test(k) && v.length > best.length) best = v; } else walk(v, d + 1);
    }
  };
  try { walk(nextProps(html)); } catch { return null; }
  return best || null;
}

type Investor = NonNullable<SearchConfig['sources']['investors']>[number];
const MODE: Record<string, RawJob['workMode']> = { remote: 'remote', hybrid: 'hybrid', on_site: 'onsite' };

export function getroJob(key: string, j: any): RawJob | null {
  if (!j?.title || !j.url || !j.organization?.name) return null;
  const yearly = j.compensation_period === 'year' || j.compensation_period === 'yearly';
  const pay = (c: unknown) => (yearly && typeof c === 'number' ? c / 100 : undefined);
  return {
    source: key, company: j.organization.name, title: j.title, location: (j.locations ?? []).join('; ') || undefined,
    remote: j.work_mode === 'remote', workMode: MODE[j.work_mode], url: j.url, applyUrl: j.url,
    description: j.skills?.length ? `Skills: ${j.skills.join(', ')}` : undefined,
    salaryMin: pay(j.compensation_amount_min_cents), salaryMax: pay(j.compensation_amount_max_cents), currency: j.compensation_currency ?? undefined, postedAt: toIso(j.created_at),
  };
}

async function getro(b: Investor, cfg: SearchConfig): Promise<RawJob[]> {
  const jobs: RawJob[] = [];
  const cutoff = Date.now() - (cfg.maxAgeDays || 30) * 86_400_000;
  for (const query of ['engineer', 'developer']) for (let page = 0; page < 6; page++) {
    const d = await (await get(`https://api.getro.com/api/v2/collections/${b.id}/search/jobs`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', origin: new URL(b.url).origin, referer: b.url },
      body: JSON.stringify({ hitsPerPage: 50, page, filters: { page, searchable_locations: [home(cfg)] }, query }),
    })).json() as any;
    const rows: any[] = d.results?.jobs ?? [];
    jobs.push(...rows.map((j) => getroJob(b.key, j)).filter(Boolean) as RawJob[]);
    await pause(1200);
    if (rows.length < 20 || Date.parse(toIso(rows.at(-1)?.created_at) ?? '') < cutoff) break;
  }
  return jobs;
}

export function considerJob(key: string, j: any): RawJob | null {
  const url = j?.applyUrl || j?.url;
  if (!j?.title || !url || !j.companyName || (j.applicationWindow?.status && j.applicationWindow.status !== 'accepting')) return null;
  return {
    source: key, company: j.companyName, title: j.title, location: (j.locations ?? []).join('; ') || undefined,
    remote: Boolean(j.remote), workMode: j.remote ? 'remote' : j.hybrid ? 'hybrid' : undefined, url, applyUrl: url,
    // The board works these years out itself; only a clear mismatch is trusted, the posting's own text settles the rest.
    expMin: j.minYearsExp >= 4 ? j.minYearsExp : undefined,
    description: j.requiredSkills?.length ? `Skills: ${j.requiredSkills.map((s: any) => s.label).join(', ')}` : undefined, postedAt: toIso(j.timeStamp),
  };
}

async function consider(b: Investor, cfg: SearchConfig): Promise<RawJob[]> {
  // The board gives every visitor a session on its page, and its own search wants it back.
  const page = await get(b.url, { headers: { accept: 'text/html' } });
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const token = /"csrfToken"\s*:\s*"([^"]{8,})"/.exec(await page.text())?.[1];
  const d = await (await get(`${new URL(b.url).origin}/api-boards/search-jobs`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', referer: b.url, ...(cookie ? { cookie } : {}), ...(token ? { 'x-csrf-token': token } : {}) },
    body: JSON.stringify({ meta: { size: 1000 }, board: { id: b.id, isParent: true }, query: { locations: [home(cfg)], promoteFeatured: false } }),
  })).json() as any;
  if (d.error) throw new Error(String(d.error));
  return (d.jobs ?? []).map((j: any) => considerJob(b.key, j)).filter(Boolean);
}

/** One investor's portfolio board. */
export async function fetchInvestor(b: Investor, cfg: SearchConfig, log: Log): Promise<RawJob[]> {
  const jobs = await (b.kind === 'getro' ? getro(b, cfg) : consider(b, cfg));
  log(`${b.name} → ${jobs.length} postings`);
  return jobs;
}
