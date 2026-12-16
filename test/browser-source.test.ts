// The browser tier (plan 4.8, D31): human pace, a page cap, a stop at any wall, read-only, and pipeline-shaped output.
import { describe, expect, it } from 'vitest';
import type { BrowserBoard, SearchConfig } from '../os/config.ts';
import { boardState, type BoardTab, type Card, cardsToJobs, changeBoards, fetchBrowser, readBoard, readOnly, resumeBoard, wallOf } from '../os/sources/browser.ts';

const RESULTS: Card[] = [
  { href: 'https://board.example/jobs/view/101?ref=x', title: 'Backend Engineer', text: 'Backend Engineer\nExample Co\nRemote\n3 days ago', time: '2026-12-14' },
  { href: 'https://board.example/jobs/view/102', title: 'Platform Engineer\nPlatform Engineer', text: 'Platform Engineer\nOther Co\nSome City\nApply' },
  { href: 'https://board.example/jobs/view/103', title: 'Apply', text: 'Apply' },
  { href: 'https://www.linkedin.com/in/someone', title: 'A person', text: 'A person\nExample Co' },
  { href: 'https://board.example/jobs/view/104', title: 'Data Engineer', text: 'Data Engineer\n2 days ago' },
  { href: 'http://localhost:8080/jobs/1', title: 'Local Engineer', text: 'Local Engineer\nExample Co' },
];

function fakeTab(pages: Record<string, { text: string; status?: number; landed?: string }>) {
  const calls: string[] = [];
  let at = '';
  const tab: BoardTab = {
    goto: async (u) => { calls.push(`goto ${u}`); at = pages[u]?.landed ?? u; return pages[u]?.status ?? 200; },
    url: () => at,
    text: async () => pages[Object.keys(pages).find((k) => (pages[k].landed ?? k) === at)!]?.text ?? '',
    scroll: async () => { calls.push('scroll'); },
    cards: async () => { calls.push('cards'); return RESULTS; },
  };
  return { tab, calls };
}
const board = (key: string, urls: string[], extra: Partial<BrowserBoard> = {}): BrowserBoard => ({ key, name: key, enabled: true, urls, minPauseSec: 8, maxPauseSec: 20, ...extra });
const cfgWith = (boards: BrowserBoard[]) => ({ sources: { browser: { boards } } }) as unknown as SearchConfig;

describe('wallOf', () => {
  it('stops at sign-in, CAPTCHA and rate limits, and passes a result page', () => {
    expect(wallOf('https://b.example/authwall?x=1', 200, '')).toMatch(/sign-in/);
    expect(wallOf('https://b.example/jobs', 200, 'Please verify you are a human')).toMatch(/CAPTCHA/);
    expect(wallOf('https://b.example/jobs', 200, 'Sign in to see more jobs')).toMatch(/sign in/);
    expect(wallOf('https://b.example/jobs', 999, '')).toMatch(/999/);
    expect(wallOf('https://b.example/jobs', 429, '')).toMatch(/429/);
    expect(wallOf('https://b.example/jobs', 200, '25 Backend Engineer jobs')).toBeNull();
  });
});

describe('cardsToJobs', () => {
  it('returns pipeline postings and drops profiles, buttons, private hosts and cards with no company', () => {
    const jobs = cardsToJobs(RESULTS, board('b1', []));
    expect(jobs).toEqual([
      { source: 'browser:b1', company: 'Example Co', title: 'Backend Engineer', location: 'Remote', remote: true, url: 'https://board.example/jobs/view/101?ref=x', applyUrl: 'https://board.example/jobs/view/101?ref=x', postedAt: '2026-12-14T00:00:00.000Z' },
      { source: 'browser:b1', company: 'Other Co', title: 'Platform Engineer', location: 'Some City', remote: false, url: 'https://board.example/jobs/view/102', applyUrl: 'https://board.example/jobs/view/102', postedAt: undefined },
    ]);
  });
});

describe('readBoard', () => {
  it('opens at most maxPages, pauses between pages within the range, and only goes, scrolls and reads', async () => {
    const urls = ['https://b.example/s?p=1', 'https://b.example/s?p=2', 'https://b.example/s?p=3'];
    const { tab, calls } = fakeTab(Object.fromEntries(urls.map((u) => [u, { text: 'results' }])));
    const sleeps: number[] = [];
    const r = await readBoard(board('pace', urls, { maxPages: 2 }), tab, async (ms) => { sleeps.push(ms); }, () => {});
    expect(calls.filter((c) => c.startsWith('goto'))).toEqual(['goto https://b.example/s?p=1', 'goto https://b.example/s?p=2']);
    expect(calls.every((c) => /^(goto|scroll|cards)/.test(c))).toBe(true);
    const between = sleeps.filter((ms) => ms >= 8000);
    expect(between).toHaveLength(1);
    expect(between[0]).toBeLessThanOrEqual(20000);
    expect(sleeps.filter((ms) => ms < 8000).every((ms) => ms >= 1500 && ms <= 4000)).toBe(true);
    expect(r.jobs).toHaveLength(4);
    expect(r.stopped).toBeUndefined();
  });

  it('stops at a CAPTCHA page, keeps what it read, and pauses the board until resumed', async () => {
    const urls = ['https://b.example/s?p=1', 'https://b.example/s?p=2'];
    const { tab, calls } = fakeTab({ [urls[0]]: { text: 'results' }, [urls[1]]: { text: 'Our systems have detected unusual traffic. Complete the CAPTCHA.' } });
    const r = await readBoard(board('walled', urls), tab, async () => {}, () => {});
    expect(r.stopped).toMatch(/CAPTCHA/);
    expect(r.jobs).toHaveLength(2);
    expect(calls.filter((c) => c === 'cards')).toHaveLength(1);
    expect(boardState('walled').paused).toMatch(/CAPTCHA/);

    const logs: string[] = [];
    const open = async () => { throw new Error('the window must not open for a paused board'); };
    expect(await fetchBrowser(cfgWith([board('walled', urls)]), (l) => logs.push(l), open as any)).toEqual([]);
    expect(logs.join()).toMatch(/paused/);
    resumeBoard('walled');
    expect(boardState('walled').paused).toBeUndefined();
  });

  it('stops when the board redirects to a sign-in page', async () => {
    const u = 'https://b.example/s?p=1';
    const { tab } = fakeTab({ [u]: { text: 'Welcome back', landed: 'https://b.example/login?next=1' } });
    expect((await readBoard(board('login', [u]), tab, async () => {}, () => {})).stopped).toMatch(/sign-in/);
  });
});

describe('fetchBrowser', () => {
  it('reads each board once a day, one tab at a time, and closes the window', async () => {
    const u = 'https://b.example/s?p=1';
    const events: string[] = [];
    const open = async () => ({
      close: async () => { events.push('close window'); },
      tab: async () => { events.push('tab'); const { tab } = fakeTab({ [u]: { text: 'results' } }); return { ...tab, close: async () => { events.push('close tab'); } }; },
    });
    const cfg = cfgWith([board('daily', [u]), board('off', [u], { enabled: false })]);
    expect(await fetchBrowser(cfg, () => {}, open, async () => {})).toHaveLength(2);
    expect(events).toEqual(['tab', 'close tab', 'close window']);
    const logs: string[] = [];
    expect(await fetchBrowser(cfg, (l) => logs.push(l), open, async () => {})).toEqual([]);
    expect(logs.join()).toMatch(/already read today/);
  });
});

describe('read-only window and board changes', () => {
  it('lets only reading requests out', () => {
    expect(['GET', 'head', 'OPTIONS'].every(readOnly)).toBe(true);
    expect(['POST', 'PUT', 'PATCH', 'DELETE'].some(readOnly)).toBe(false);
  });

  it('adds a board switched off, refuses private addresses, toggles and removes', () => {
    let b = changeBoards([], { action: 'save', name: 'Some Board', urls: 'https://board.example/jobs?q=engineer\nhttps://board.example/jobs?q=engineer&page=2' });
    expect(b).toMatchObject([{ key: 'some-board', enabled: false, maxPages: 2, runsPerDay: 1 }]);
    expect(b[0].urls).toHaveLength(2);
    expect(() => changeBoards(b, { action: 'save', name: 'Local', urls: 'http://127.0.0.1/jobs' })).toThrow(/public/);
    b = changeBoards(b, { action: 'toggle', key: 'some-board', enabled: true });
    expect(b[0].enabled).toBe(true);
    expect(changeBoards(b, { action: 'save', name: 'Some Board', urls: 'https://board.example/other' })[0]).toMatchObject({ enabled: true, urls: ['https://board.example/other'] });
    expect(changeBoards(b, { action: 'remove', key: 'some-board' })).toEqual([]);
  });
});
