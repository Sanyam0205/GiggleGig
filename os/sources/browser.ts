// Boards that block scraping, read the way a person would (merge plan 4.8, D31): the user adds a board and its search URLs
// and switches it on; nothing runs it but their own "Read now" (or `scout browser`). One visible window with a fresh
// profile that is never signed in, one tab per board, pages at a human pace, a small page cap, and at most `runsPerDay`
// runs a day. Only GET requests leave the browser, so nothing can be applied to, saved or sent. A login wall, CAPTCHA or
// rate-limit notice stops that board and pauses it until the user resumes it. No agent reads the pages; ingest and the
// posting guard treat what comes back like any other source.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { BrowserBoard, SearchConfig } from '../config.ts';
import { kvGet, kvSet } from '../db.ts';
import { ENGINE_DIR } from '../engine/paths.ts';
import { isPublicUrl } from './polite.ts';
import { isJobLink, type Log, type RawJob } from './types.ts';

export interface Card { href: string; title: string; text: string; time?: string }
/** What the reader may do with a tab: open a URL, scroll, read. There is no click and no typing. */
export interface BoardTab { goto(url: string): Promise<number | null>; url(): string; text(): Promise<string>; scroll(): Promise<void>; cards(): Promise<Card[]> }
export interface BoardState { paused?: string; pausedAt?: string; runs?: string[] }

export const BOARD_DEFAULTS = { maxPages: 2, minPauseSec: 8, maxPauseSec: 20, runsPerDay: 1 };
const CHALLENGE = /captcha|verify (that )?you('| a)re (a )?human|are you a robot|unusual traffic|security check|checking your browser|access denied|too many requests|rate limit/i;
const LOGIN = /sign ?in to (see|view|continue)|log ?in to (see|view|continue)|join (now )?to (see|view)|you must (sign|log) ?in|create an account to (see|view|continue)/i;
const WALL_URL = /\/(login|signin|sign-in|authwall|checkpoint|captcha|challenge|uas\/login)\b/i;

/** Why the reader must stop on this page, or null. Read before anything on the page is used. */
export function wallOf(url: string, status: number | null, text: string): string | null {
  if (status === 429 || status === 999) return `the board answered ${status} (too many requests)`;
  if (status === 401 || status === 403) return `the board refused the page (${status})`;
  if (WALL_URL.test(new URL(url).pathname)) return 'the board sent the window to a sign-in or check page';
  const head = text.slice(0, 4000);
  if (CHALLENGE.test(head)) return 'the board showed a CAPTCHA or a "too many requests" notice';
  if (LOGIN.test(head)) return 'the board asks you to sign in to see more';
  return null;
}

/** Only requests that read leave the window. */
export const readOnly = (method: string) => ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

const DATEISH = /\b(ago|today|yesterday|just now|posted|reposted|\d+\s*(h|d|w|mo|hr|hrs|hours?|days?|weeks?|months?))\b/i;
const NOT_A_JOB = /^(apply|apply now|easy apply|save|learn more|view all|see all|show more|sign in|join now|next|previous)$/i;

/** A result card becomes a posting when its link is a public job link and the card names a company. */
export function cardsToJobs(cards: Card[], board: BrowserBoard): RawJob[] {
  const seen = new Set<string>();
  const jobs: RawJob[] = [];
  for (const c of cards) {
    const title = c.title.split('\n')[0].replace(/\s+/g, ' ').trim();
    if (!isJobLink(c.href) || !isPublicUrl(c.href) || title.length < 4 || title.length > 140 || NOT_A_JOB.test(title)) continue;
    const u = new URL(c.href);
    u.hash = '';
    if (seen.has(u.href)) continue;
    const lines = [...new Set(c.text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()))].filter((l) => l && l !== title && l.length <= 100 && !DATEISH.test(l));
    const company = lines[0];
    if (!company) continue;
    seen.add(u.href);
    const posted = c.time && !Number.isNaN(Date.parse(c.time)) ? new Date(c.time).toISOString() : undefined;
    jobs.push({ source: `browser:${board.key}`, company, title, location: lines[1], remote: /remote/i.test(c.text), url: u.href, applyUrl: u.href, postedAt: posted });
  }
  return jobs;
}

const state = (key: string): BoardState => JSON.parse(kvGet(`browser_board:${key}`) ?? '{}');
const saveState = (key: string, s: BoardState) => kvSet(`browser_board:${key}`, JSON.stringify(s));
export const boardState = state;
export function resumeBoard(key: string) { const s = state(key); delete s.paused; delete s.pausedAt; saveState(key, s); }

type Sleep = (ms: number) => Promise<void>;
const pause = (b: Required<Pick<BrowserBoard, 'minPauseSec' | 'maxPauseSec'>>) => (b.minPauseSec + Math.random() * (b.maxPauseSec - b.minPauseSec)) * 1000;

/** Read one board's search pages in one tab. Stops at the first wall and pauses the board. */
export async function readBoard(board: BrowserBoard, tab: BoardTab, sleep: Sleep, log: Log): Promise<{ jobs: RawJob[]; stopped?: string }> {
  const b = { ...BOARD_DEFAULTS, ...board };
  const jobs: RawJob[] = [];
  const urls = b.urls.filter(isPublicUrl).slice(0, b.maxPages);
  for (const [i, url] of urls.entries()) {
    if (i > 0) await sleep(pause(b));
    const status = await tab.goto(url);
    const wall = wallOf(tab.url(), status, await tab.text());
    if (wall) {
      saveState(b.key, { ...state(b.key), paused: wall, pausedAt: new Date().toISOString() });
      log(`${b.name}: stopped, ${wall}. Paused until you resume it on Sources; open the board yourself in your own browser.`);
      return { jobs, stopped: wall };
    }
    // Read down the page as a person would, so lazily loaded results appear.
    for (let s = 0; s < 3; s++) { await sleep(pause({ minPauseSec: 1.5, maxPauseSec: 4 })); await tab.scroll(); }
    const found = cardsToJobs(await tab.cards(), b);
    log(`${b.name}: page ${i + 1} of ${urls.length} → ${found.length} roles`);
    jobs.push(...found);
  }
  return { jobs };
}

/** The real window: Playwright's own Chromium from the engine's dependencies, visible, with a profile that lives for this run only. */
export async function openWindow(opts: { headless?: boolean } = {}) {
  const { chromium } = createRequire(join(ENGINE_DIR, 'package.json'))('playwright');
  const browser = await chromium.launch({ headless: opts.headless ?? false });
  const context = await browser.newContext({ acceptDownloads: false, viewport: { width: 1280, height: 900 } });
  await context.route('**/*', (r: any) => (readOnly(r.request().method()) ? r.continue() : r.abort()));
  return {
    close: () => browser.close(),
    async tab(): Promise<BoardTab & { close(): Promise<void> }> {
      const page = await context.newPage();
      return {
        goto: async (url) => (await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }))?.status() ?? null,
        url: () => page.url(),
        text: () => page.evaluate(() => document.body?.innerText ?? ''),
        scroll: () => page.mouse.wheel(0, 900),
        cards: () => page.$$eval('a[href]', (as: any[]) => as.map((a) => {
          const card = a.closest('li, article, [class*="card"], [class*="job"], [data-job-id]') ?? a.parentElement;
          const text = String(card?.innerText ?? a.innerText ?? '');
          return { href: a.href, title: String(a.innerText || a.getAttribute('aria-label') || ''), text: text.length > 800 ? '' : text, time: card?.querySelector('time[datetime]')?.getAttribute('datetime') ?? undefined };
        })),
        close: () => page.close(),
      };
    },
  };
}

export async function fetchBrowser(cfg: SearchConfig, log: Log, open: typeof openWindow = openWindow, sleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<RawJob[]> {
  const today = new Date().toISOString().slice(0, 10);
  const boards = (cfg.sources.browser?.boards ?? []).filter((b) => {
    if (!b.enabled) return false;
    const s = state(b.key);
    if (s.paused) { log(`${b.name}: paused since ${s.pausedAt?.slice(0, 10)} (${s.paused}). Resume it on Sources.`); return false; }
    if ((s.runs ?? []).filter((d) => d === today).length >= (b.runsPerDay ?? BOARD_DEFAULTS.runsPerDay)) { log(`${b.name}: already read today.`); return false; }
    return true;
  });
  if (!boards.length) { log('Browser boards skipped: none switched on and ready.'); return []; }
  const win = await open();
  const jobs: RawJob[] = [];
  try {
    // One board at a time, one tab each: never two pages of one site at once.
    for (const b of boards) {
      saveState(b.key, { ...state(b.key), runs: [...(state(b.key).runs ?? []).filter((d) => d >= today), today] });
      const tab = await win.tab();
      try { jobs.push(...(await readBoard(b, tab, sleep, log)).jobs); }
      catch (e: any) { log(`${b.name}: could not read the page (${String(e.message ?? e).split('\n')[0].slice(0, 120)})`); }
      finally { await tab.close(); }
    }
  } finally { await win.close(); }
  log(`Browser boards → ${jobs.length} roles from ${boards.length} board${boards.length === 1 ? '' : 's'}`);
  return jobs;
}

/** A board change from the desk. A new board starts off; its URLs must be public http(s) addresses. */
export function changeBoards(boards: BrowserBoard[], b: Record<string, unknown>): BrowserBoard[] {
  const key = typeof b.key === 'string' ? b.key : '';
  if (b.action === 'remove') return boards.filter((x) => x.key !== key);
  if (b.action === 'toggle') return boards.map((x) => (x.key === key ? { ...x, enabled: b.enabled === true } : x));
  if (b.action !== 'save') throw new Error('unknown change');
  const name = String(b.name ?? '').trim().slice(0, 60);
  const urls = (Array.isArray(b.urls) ? b.urls : String(b.urls ?? '').split(/\s+/)).map((u) => String(u).trim()).filter(Boolean);
  if (!name) throw new Error('give the board a name');
  if (!urls.length || urls.some((u) => !isPublicUrl(u))) throw new Error('add one or more public search result addresses (https://…)');
  const k = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board';
  const prev = boards.find((x) => x.key === k);
  return [...boards.filter((x) => x.key !== k), { ...BOARD_DEFAULTS, ...prev, key: k, name, urls: urls.slice(0, 10), enabled: prev?.enabled ?? false }];
}
