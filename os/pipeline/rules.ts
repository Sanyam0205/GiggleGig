// Hard rules read from the posting itself, before any AI looks at it: years asked, where the work happens, which countries may apply.
// Pure functions. Each returns the reason a role is dropped, or null.
import type { SearchConfig } from '../config.ts';

export type WorkMode = 'remote' | 'hybrid' | 'onsite';
export interface Posting { title: string; location?: string | null; remote?: boolean | number | null; workMode?: string | null; expMin?: number | null; description?: string | null }

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const N = '(\\d{1,2}(?:\\.\\d)?|one|two|three|four|five|six|seven|eight|nine|ten)';
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s);
const YEARS = new RegExp(`${N}\\s*(?:\\+|plus)?\\s*(?:(?:-|–|—|to)\\s*${N}\\s*\\+?)?\\s*(?:years?|yrs?)\\b(?=(.{0,60}))`, 'gi');
// "20 years of history", "founded 12 years ago", "a 4-year degree": years that are not asked of the candidate.
const NOT_ASKED = /^\W*(?:ago|old\b|in business|in the (?:industry|market)|history|degree|program|bond|contract|warranty|runway|of (?:history|trust|excellence|innovation|service|growth|operations))|^\W*(?:vesting|cliff)/i;
const ABOUT_US = /\b(?:we have|we've|our (?:team|company|founders?)|company with|with over|over the (?:past|last)|in the last|for the (?:past|last)|founded|vesting|every)\s*(?:\w+\s+){0,3}$/i;
const OPTIONAL = /\b(?:nice to have|preferred|bonus|plus|ideally|good to have)\b[^.\n]{0,40}$/i;

/** The years of experience a posting requires: the highest minimum it states. "2-5 years" asks 2, "3+ years" asks 3. Null when it states none. */
export function yearsRequired(text?: string | null): number | null {
  if (!text) return null;
  let asked: number | null = null;
  for (const m of text.matchAll(YEARS)) {
    const min = num(m[1]);
    if (!(min >= 0 && min <= 15)) continue;
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    if (NOT_ASKED.test(m[3] ?? '') || ABOUT_US.test(before) || OPTIONAL.test(before)) continue;
    if (/^[^.\n;]{0,50}\b(?:preferred|a plus|nice to have|a bonus)\b/i.test(m[3] ?? '')) continue;
    if (/degree/i.test(before.slice(-15)) || /^-?\s*(?:year)?\s*(?:bachelor|degree)/i.test(m[3] ?? '')) continue;
    // A bare duration ("6 months to 2 years") counts only near the word experience, or where a list item starts with it.
    const near = /experience|exp\b|hands[- ]on|building|developing|working|programming|coding|professional|industry|engineering|software|backend|python|node|java/i.test(`${before} ${m[3]}`);
    if (!near) continue;
    asked = Math.max(asked ?? 0, min);
  }
  return asked;
}

const SPEC_HYBRID = /\bhybrid(?!\s*(?:cloud|search|retrieval|model|app|mobile|infrastructure|architecture|deployment|environment|approach|system|rag|data|quantum|encryption|ai))\b/i;
const OFFICE = /\b(?:work(?:ing)? from (?:our |the )?office|in[- ]office|on[- ]?site (?:role|position|work|only|job|in|at|presence)|(?:is|fully|100%) on[- ]?site|\d\s*(?:-\s*\d\s*)?days?\s*(?:a|per|\/)?\s*week\s*(?:in|from|at)\s*(?:the |our )?office|office[- ]based|wfo\b|(?:must|willing to|need to) relocate|relocation (?:is )?required)/i;
const REMOTE = /\b(?:fully remote|100% remote|remote[- ]?(?:first|only|friendly)|(?:is|are) (?:a )?(?:fully )?remote|remote (?:role|position|job|work|opportunity|within|in|anywhere)|work from home|work from anywhere|wfh\b|(?:location|workplace|work mode|job type|mode)\s*[:\-–]\s*(?:fully )?remote)(?![a-z])/i;
const LOC_REMOTE = /\b(?:remote|anywhere|worldwide|global|work from home|wfh|distributed)\b/i;

/** Where the work happens, from what the board states and then from the text. Null when the posting does not say. */
export function workMode(p: Posting): WorkMode | null {
  const text = p.description ?? '';
  const hybrid = SPEC_HYBRID.test(text) || SPEC_HYBRID.test(p.title) || SPEC_HYBRID.test(p.location ?? '');
  const office = OFFICE.test(text);
  if (p.workMode === 'hybrid' || p.workMode === 'onsite') return p.workMode;
  const saysRemote = p.workMode === 'remote' || LOC_REMOTE.test(p.location ?? '') || LOC_REMOTE.test(p.title) || REMOTE.test(text);
  // "Remote or hybrid" is remote; a posting tagged remote whose text only describes an office is not.
  if (saysRemote && !(office && !REMOTE.test(text))) return hybrid && !REMOTE.test(text) && p.workMode !== 'remote' ? 'hybrid' : 'remote';
  if (hybrid) return 'hybrid';
  if (office) return 'onsite';
  return null;
}

const COUNTRY = '(?:the\\s+)?(?:US|U\\.S\\.?|USA|United States|UK|United Kingdom|EU|European Union|Europe|Canada|Australia|Germany|North America|LATAM|Latin America|Brazil|Mexico|Philippines|Poland|Israel|Singapore)';
const ELSEWHERE = [
  new RegExp(`\\b(?:must|need to|required to|should)\\s+(?:be\\s+)?(?:currently\\s+)?(?:located|based|reside|residing|live|living)\\s+(?:in|within)\\s+${COUNTRY}\\b`, 'i'),
  new RegExp(`\\b(?:legally\\s+)?(?:authori[sz]ed|eligible|right)\\s+to\\s+work\\s+in\\s+${COUNTRY}\\b`, 'i'),
  new RegExp(`\\b(?:only|exclusively)\\s+(?:open to|considering|hiring|accepting)[^.]{0,40}\\b${COUNTRY}\\b`, 'i'),
  new RegExp(`\\b${COUNTRY}[- ](?:only|based (?:candidates|applicants)|residents only|citizens? only)\\b`, 'i'),
  /\b(?:US|U\.S\.) (?:citizen|citizenship|person)s?\b/i,
];

/** Why this role does not fit the candidate's hard rules, or null. `full` is false while only a listing snippet is known. */
export function unfit(p: Posting, cfg: SearchConfig, full = true): string | null {
  const max = cfg.fit?.maxYears;
  const asked = Math.max(p.expMin ?? -1, yearsRequired(p.description) ?? -1);
  if (max != null && asked > max) return `experience: asks ${asked}+ years`;
  const offices = cfg.fit?.officeLocations ?? [];
  const near = offices.some((o) => new RegExp(`(?<![a-z])${o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'i').test(p.location ?? ''));
  if (cfg.remote.only && !near) {
    const mode = workMode(p);
    if (mode === 'hybrid' || mode === 'onsite') return `not remote: the posting says ${mode === 'hybrid' ? 'hybrid' : 'office'}`;
    if (!mode && full) return 'not remote: the posting never says remote';
  }
  if (full && !near) for (const re of ELSEWHERE) {
    const m = re.exec(p.description ?? '');
    const home = cfg.preferences?.country?.toLowerCase();
    if (m && !(home && m[0].toLowerCase().includes(home))) return `country: "${m[0].replace(/\s+/g, ' ').trim().slice(0, 80)}"`;
  }
  return null;
}

/** The site a link belongs to when the user has excluded it ("linkedin.com"), or null. Subdomains and country sites count. */
export function blockedSite(urls: (string | null | undefined)[], blocked: string[] = []): string | null {
  for (const u of urls) {
    let host: string;
    try { host = new URL(u ?? '').hostname.toLowerCase(); } catch { continue; }
    const hit = blocked.find((b) => host === b || host.endsWith(`.${b}`) || (b.endsWith('.com') && new RegExp(`(^|\\.)${b.slice(0, -4).replace(/\./g, '\\.')}\\.`).test(host)));
    if (hit) return hit;
  }
  return null;
}
