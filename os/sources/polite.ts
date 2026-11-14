// Good manners for sources that fetch pages themselves: only public URLs, robots.txt honoured, one request per host at a time.
export const USER_AGENT = 'GiggleGig/1.0 (personal job search; honours robots.txt)';
const AGENT_TOKEN = 'gigglegig';

/** http(s) only, no credentials in the URL, and never this machine or a private network. */
export function isPublicUrl(u?: string | null): boolean {
  let x: URL;
  try { x = new URL(String(u)); } catch { return false; }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password) return false;
  const h = x.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':')) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
  if (h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return false;
  return true;
}

export interface RobotsRules { allow: string[]; disallow: string[]; crawlDelay?: number }

/** The rules that apply to us: the group naming our agent if there is one, otherwise the `*` group. */
export function parseRobots(text: string): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let current: { agents: string[]; rules: RobotsRules } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2].trim()];
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: { allow: [], disallow: [] } }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' && value) current.rules.allow.push(value);
    else if (key === 'disallow' && value) current.rules.disallow.push(value);
    else if (key === 'crawl-delay' && Number(value) > 0) current.rules.crawlDelay = Number(value);
  }
  const mine = groups.find((g) => g.agents.some((a) => a !== '*' && AGENT_TOKEN.includes(a))) ?? groups.find((g) => g.agents.includes('*'));
  return mine?.rules ?? { allow: [], disallow: [] };
}

const pattern = (rule: string) => new RegExp('^' + rule.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));

/** The longest matching rule decides; Allow wins a tie. No matching rule means allowed. */
export function robotsAllows(rules: RobotsRules, path: string): boolean {
  const best = (list: string[]) => Math.max(-1, ...list.filter((r) => pattern(r).test(path)).map((r) => r.length));
  return best(rules.allow) >= best(rules.disallow);
}

const cache = new Map<string, RobotsRules | 'blocked'>();

/** May we fetch this URL? A missing robots.txt allows; one we cannot read (server error, timeout) does not. */
export async function allowedByRobots(url: string, fetchImpl: typeof fetch = fetch): Promise<{ allowed: boolean; crawlDelay?: number }> {
  const u = new URL(url);
  let rules = cache.get(u.origin);
  if (!rules) {
    try {
      const res = await fetchImpl(`${u.origin}/robots.txt`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) });
      rules = res.ok ? parseRobots(await res.text()) : res.status >= 500 ? 'blocked' : { allow: [], disallow: [] };
    } catch { rules = 'blocked'; }
    cache.set(u.origin, rules);
  }
  if (rules === 'blocked') return { allowed: false };
  return { allowed: robotsAllows(rules, u.pathname + u.search), crawlDelay: rules.crawlDelay };
}

/** At most one request per host every `minMs`. */
export class HostPacer {
  private last = new Map<string, number>();
  async wait(host: string, minMs: number, now: () => number = Date.now, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
    const due = (this.last.get(host) ?? -Infinity) + minMs;
    if (due > now()) await sleep(due - now());
    this.last.set(host, now());
  }
}
