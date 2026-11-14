// Career pages that only list their jobs after JavaScript runs. A target company marked `render: true` in
// context/target-companies.json is opened in a headless browser (Playwright, from the engine's dependencies) and its
// job links are read. No agent is involved: the page is only ever data, and nothing is typed or clicked.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { SearchConfig, TargetCompany } from '../config.ts';
import { ENGINE_DIR } from '../engine/paths.ts';
import { allowedByRobots, HostPacer, isPublicUrl, USER_AGENT } from './polite.ts';
import { isJobLink, type Log, type RawJob } from './types.ts';

export interface PageLink { href: string; text: string }

// Words that say "this link is a job", for pages whose links are not all postings.
const JOB_PATH = /\/(jobs?|careers?|positions?|openings?|vacanc|roles?|opportunit|apply|requisition|posting)/i;
const NOT_A_JOB = /^(apply|apply now|learn more|read more|view all|see all|all jobs|careers?|jobs?|home|about|privacy|terms|login|sign in|next|previous|back)$/i;

/** Turn a rendered page's links into postings: real job links, one per URL, titled by the link's own text. */
export function extractJobs(links: PageLink[], target: TargetCompany, cfg: SearchConfig, pageUrl: string): RawJob[] {
  const page = new URL(pageUrl);
  const wanted = (title: string) => !cfg.titleInclude.length || cfg.titleInclude.some((w) => title.toLowerCase().includes(w.trim().toLowerCase()));
  const seen = new Set<string>();
  const jobs: RawJob[] = [];
  for (const l of links) {
    const title = l.text.split('\n')[0].replace(/\s+/g, ' ').trim();
    if (!isJobLink(l.href) || !isPublicUrl(l.href) || title.length < 4 || title.length > 140 || NOT_A_JOB.test(title)) continue;
    const u = new URL(l.href);
    u.hash = '';
    if (u.href === page.href || seen.has(u.href)) continue;
    // A link counts when its address looks like a posting, or when its text is one of the candidate's target titles.
    if (!JOB_PATH.test(u.pathname) && !(cfg.titleInclude.length && wanted(title))) continue;
    if (!wanted(title)) continue;
    seen.add(u.href);
    jobs.push({ source: `rendered:${page.hostname.replace(/^www\./, '')}`, company: target.name, title, url: u.href, applyUrl: u.href, remote: /remote/i.test(l.text) });
  }
  return jobs;
}

/** Open a page headlessly and return its links. Kept separate so tests can supply their own. */
export type Render = (url: string) => Promise<PageLink[]>;

async function withBrowser<T>(fn: (render: Render) => Promise<T>): Promise<T> {
  const { chromium } = createRequire(join(ENGINE_DIR, 'package.json'))('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    // A fresh context per run: no cookies, no saved logins, downloads refused.
    const context = await browser.newContext({ userAgent: USER_AGENT, acceptDownloads: false });
    return await fn(async (url) => {
      const page = await context.newPage();
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => { /* a busy page is still readable */ });
        return await page.$$eval('a[href]', (as: any[]) => as.map((a) => ({ href: a.href as string, text: String(a.innerText ?? '').slice(0, 300) })));
      } finally { await page.close(); }
    });
  } finally { await browser.close(); }
}

export async function fetchRendered(cfg: SearchConfig, targets: TargetCompany[], log: Log, run: typeof withBrowser = withBrowser, robots = allowedByRobots): Promise<RawJob[]> {
  const r = cfg.sources.rendered ?? { enabled: false, maxPages: 15, perHostDelayMs: 2000 };
  const pages = targets.filter((t) => t.render && isPublicUrl(t.careersUrl)).slice(0, r.maxPages);
  if (!pages.length) { log('Rendered pages skipped: no target company is marked for rendering.'); return []; }
  const pacer = new HostPacer();
  const jobs: RawJob[] = [];
  let failed = 0;
  await run(async (render) => {
    for (const t of pages) {
      // One company's page failing (blocked by robots, timeout, changed layout) never stops the others.
      try {
        const rule = await robots(t.careersUrl!);
        if (!rule.allowed) { log(`${t.name}: skipped, its robots.txt does not allow this page.`); continue; }
        await pacer.wait(new URL(t.careersUrl!).host, Math.max(r.perHostDelayMs, (rule.crawlDelay ?? 0) * 1000));
        jobs.push(...extractJobs(await render(t.careersUrl!), t, cfg, t.careersUrl!));
      } catch (e: any) { failed++; log(`${t.name}: could not read the page (${String(e.message ?? e).split('\n')[0].slice(0, 120)})`); }
    }
  });
  log(`Rendered pages → ${jobs.length} postings from ${pages.length} companies${failed ? ` (${failed} failed)` : ''}`);
  return jobs;
}
