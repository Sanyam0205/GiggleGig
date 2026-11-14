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

const BOARD_SLUG = /^(?:boards|job-boards)\.greenhouse\.io$|^jobs\.lever\.co$|^jobs\.ashbyhq\.com$|^apply\.workable\.com$|^jobs\.smartrecruiters\.com$/;

/** A search result's title and address → company and role. Best effort: anything unclear is left for triage to read. */
export function parseResult(title: string, url: string): { company: string; title: string } {
  const u = new URL(url);
  const clean = title.replace(/\s+/g, ' ').trim();
  const host = u.hostname.replace(/^www\./, '');
  const slug = BOARD_SLUG.test(host) ? u.pathname.split('/').filter(Boolean)[0] : null;
  const at = /^(.+?)\s+(?:at|@)\s+(.+?)(?:\s+[|–-]\s+.*)?$/i.exec(clean);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const hiring = /^(.+?)\s+(?:is )?hiring\s+(?:an?\s+)?(.+?)(?:\s+[|–-]\s+.*)?$/i.exec(clean);
  if (hiring) return { company: hiring[1].trim(), title: hiring[2].trim() };
  const parts = clean.split(/\s+[|–-]\s+/).map((p) => p.trim()).filter(Boolean);
  const company = slug ? slug.replace(/[-_]+/g, ' ') : parts.length > 1 ? parts[1] : host.split('.').slice(-2, -1)[0];
  return { title: parts[0] ?? clean, company: company.replace(/\b\w/g, (c) => c.toUpperCase()) };
}

export async function fetchFirecrawlApi(cfg: SearchConfig, log: Log, fetchImpl: typeof fetch = fetch, key = process.env.FIRECRAWL_API_KEY): Promise<RawJob[]> {
  if (!key) { log('Firecrawl API skipped: add FIRECRAWL_API_KEY to .env (it stays on this machine).'); return []; }
  const jobs: RawJob[] = [];
  const seen = new Set<string>();
  let failed = 0;
  for (const query of firecrawlQueries(cfg)) {
    try {
      const res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, limit: 10 }),
        signal: AbortSignal.timeout(30_000),
      });
      // 402/429 mean out of credits or too fast: stop, don't hammer the remaining queries.
      if (res.status === 402 || res.status === 429) { log(`Firecrawl API stopped: ${res.status === 402 ? 'out of credits' : 'rate limited'}.`); break; }
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const body: any = await res.json();
      const rows: any[] = Array.isArray(body?.data) ? body.data : body?.data?.web ?? [];
      for (const r of rows) {
        if (!r?.url || !r?.title || !isJobLink(r.url) || !isPublicUrl(r.url) || seen.has(r.url)) continue;
        seen.add(r.url);
        const { company, title } = parseResult(String(r.title), r.url);
        jobs.push({ source: 'firecrawl-api', company, title, url: r.url, applyUrl: r.url, description: r.description ? String(r.description) : undefined, remote: /remote/i.test(`${r.title} ${r.description ?? ''}`) });
      }
    } catch (e: any) { failed++; log(`Firecrawl API "${query}" failed: ${String(e.message ?? e).slice(0, 120)}`); }
  }
  log(`Firecrawl API → ${jobs.length} postings${failed ? ` (${failed} searches failed)` : ''}`);
  return jobs;
}
