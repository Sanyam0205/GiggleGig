// Firecrawl's search API, with the user's own key from .env (FIRECRAWL_API_KEY). What leaves this machine is a search
// phrase built from role titles and locations only. No name, contact detail, resume text or file is ever sent.
import type { SearchConfig } from '../config.ts';
import { isPublicUrl } from './polite.ts';
import { isJobLink, type Log, type RawJob } from './types.ts';

const ENDPOINT = 'https://api.firecrawl.dev/v2/search';

/** The only text sent to Firecrawl: `<role> jobs <place>`, from the candidate's search queries and locations. */
export function firecrawlQueries(cfg: SearchConfig): string[] {
  const max = cfg.sources.firecrawlApi?.maxCalls ?? 10;
  const places = (cfg.sources.apis.places.length ? cfg.sources.apis.places : cfg.locations).slice(0, 2);
  const out: string[] = [];
  for (const q of cfg.queries) {
    for (const where of places.length ? places : ['']) out.push([cfg.remote.only ? 'remote' : '', q, 'jobs', where].filter(Boolean).join(' '));
  }
  return out.slice(0, max);
}

/** Applicant tracking systems most companies post on first, searched directly. One query per entry. */
const ATS_SITES = [
  'site:jobs.ashbyhq.com', '(site:boards.greenhouse.io OR site:job-boards.greenhouse.io)', 'site:jobs.lever.co',
  'site:myworkdayjobs.com', 'site:apply.workable.com', 'site:jobs.smartrecruiters.com', 'site:wellfound.com/jobs',
];

/** `site:<ats> ("title" OR "title") remote` — like firecrawlQueries, only role titles and locations leave the machine. */
export function atsQueries(cfg: SearchConfig): string[] {
  // shortcut: the first 6 titles and 2 places keep each query inside Google's 32-word limit; split into more calls if more are needed
  const quote = (s: string) => `"${s.replace(/"/g, '')}"`;
  const titles = cfg.queries.slice(0, 6).map(quote);
  if (!titles.length) return [];
  const places = cfg.remote.only ? ['remote'] : [...(cfg.remote.accept ? ['remote'] : []), ...cfg.locations.slice(0, 2).map(quote)];
  const where = places.length > 1 ? ` (${places.join(' OR ')})` : places.length ? ` ${places[0]}` : '';
  return ATS_SITES.map((site) => `${site} (${titles.join(' OR ')})${where}`);
}

const BOARD_SLUG = /^(?:boards|job-boards)\.greenhouse\.io$|^jobs\.lever\.co$|^jobs\.ashbyhq\.com$|^apply\.workable\.com$|^jobs\.smartrecruiters\.com$/;

/** A search result's title and address → company and role. Best effort: anything unclear is left for triage to read. */
export function parseResult(title: string, url: string): { company: string; title: string } {
  const u = new URL(url);
  const clean = title.replace(/\s+/g, ' ').trim().replace(/^Job Application for\s+/i, '');
  const host = u.hostname.replace(/^www\./, '');
  const slug = BOARD_SLUG.test(host) ? u.pathname.split('/').filter(Boolean)[0] : null;
  const at = /^(.+?)\s+(?:at|@)\s+(.+?)(?:\s+[|–-]\s+.*)?$/i.exec(clean);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const hiring = /^(.+?)\s+(?:is )?hiring\s+(?:an?\s+)?(.+?)(?:\s+[|–-]\s+.*)?$/i.exec(clean);
  if (hiring) return { company: hiring[1].trim(), title: hiring[2].trim() };
  const parts = clean.split(/\s+[|–-]\s+/).map((p) => p.trim()).filter(Boolean);
  // Lever titles read "Company - Role"; a Workday tenant is the first label of its host.
  if (host === 'jobs.lever.co' && parts.length > 1) return { company: parts[0], title: parts.slice(1).join(' - ') };
  if (host.endsWith('.myworkdayjobs.com')) return { title: parts[0] ?? clean, company: host.split('.')[0].replace(/\b\w/g, (c) => c.toUpperCase()) };
  const company = slug ? slug.replace(/[-_]+/g, ' ') : parts.length > 1 ? parts[1] : host.split('.').slice(-2, -1)[0];
  return { title: parts[0] ?? clean, company: company.replace(/\b\w/g, (c) => c.toUpperCase()) };
}

export const fetchFirecrawlApi = (cfg: SearchConfig, log: Log, fetchImpl: typeof fetch = fetch, key = process.env.FIRECRAWL_API_KEY) =>
  runSearches('Firecrawl API', 'firecrawl-api', firecrawlQueries(cfg), {}, log, fetchImpl, key);

/** The same API pointed at ATS pages, limited to what Google indexed in the past week. */
export const fetchAtsSearch = (cfg: SearchConfig, log: Log, fetchImpl: typeof fetch = fetch, key = process.env.FIRECRAWL_API_KEY) =>
  runSearches('ATS search', 'ats-search', atsQueries(cfg), { tbs: 'qdr:w' }, log, fetchImpl, key);

async function runSearches(label: string, source: string, queries: string[], extra: { tbs?: string }, log: Log, fetchImpl: typeof fetch, key?: string): Promise<RawJob[]> {
  if (!key) { log(`${label} skipped: add FIRECRAWL_API_KEY to .env (it stays on this machine).`); return []; }
  const jobs: RawJob[] = [];
  const seen = new Set<string>();
  let failed = 0;
  for (const query of queries) {
    try {
      const res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, limit: 10, ...extra }),
        signal: AbortSignal.timeout(30_000),
      });
      // 402/429 mean out of credits or too fast: stop, don't hammer the remaining queries.
      if (res.status === 402 || res.status === 429) { log(`${label} stopped: ${res.status === 402 ? 'out of credits' : 'rate limited'}.`); break; }
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const body: any = await res.json();
      const rows: any[] = Array.isArray(body?.data) ? body.data : body?.data?.web ?? [];
      for (const r of rows) {
        if (!r?.url || !r?.title || !isJobLink(r.url) || !isPublicUrl(r.url) || seen.has(r.url)) continue;
        seen.add(r.url);
        const { company, title } = parseResult(String(r.title), r.url);
        jobs.push({ source, company, title, url: r.url, applyUrl: r.url, description: r.description ? String(r.description) : undefined, remote: /remote/i.test(`${r.title} ${r.description ?? ''}`) });
      }
    } catch (e: any) { failed++; log(`${label} "${query}" failed: ${String(e.message ?? e).slice(0, 120)}`); }
  }
  log(`${label} → ${jobs.length} postings${failed ? ` (${failed} searches failed)` : ''}`);
  return jobs;
}
