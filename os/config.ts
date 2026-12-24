import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { money } from './locale.ts';
import { CONFIG_DIR, CONTEXT_DIR, LIVE_CONFIG_DIR } from './paths.ts';

export type Ats = 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters';

export interface TargetCompany {
  name: string;
  tier?: 1 | 2 | 3;
  ats?: Ats;
  slug?: string;
  careersUrl?: string;
  /** The careers page lists its jobs only after JavaScript runs: read it with the headless-browser source. */
  render?: boolean;
  visaSponsor?: boolean;
  notes?: string;
}

/** Which Claude model runs an agent role. Claude Code is the only agent CLI (older provider/effort/fallback keys are removed by migrateCodexEra in db.ts). */
export interface AgentRoute {
  model: string;
}

/** What one fast-lane run does, in this order. Defaults: find and quick-review new roles, nothing more. */
export interface FastlaneSteps {
  search: boolean;          // scan the fresh-posting sources
  triage: boolean;          // quick review of what came in
  evaluate: boolean;        // full evaluation of roles that passed (up to engine.evaluateFastlane)
  tailor: boolean;          // tailor CVs for fresh shortlisted roles at or above automation.autoTailorMin
  applicationKit: boolean;  // draft form answers for roles whose CV is ready
  emailApplication: boolean; // prepare the email (not a Gmail draft) for ready roles that ask for applications by email
  rescreen: boolean;        // review again roles first reviewed on a partial job description
}
export const FASTLANE_STEPS: FastlaneSteps = { search: true, triage: true, evaluate: false, tailor: false, applicationKit: false, emailApplication: false, rescreen: false };

/** A board the user reads through the browser tier: its own search result URLs, at most `maxPages` of them a run. */
export interface BrowserBoard { key: string; name: string; enabled: boolean; urls: string[]; maxPages?: number; minPauseSec?: number; maxPauseSec?: number; runsPerDay?: number }

export interface SearchConfig {
  queries: string[];
  titleInclude: string[];
  titleExclude: string[];
  locations: string[];
  /** only: drop every role that is not remote and open to `locations`. */
  remote: { accept: boolean; only?: boolean };
  maxAgeDays: number;
  /** Hard rules checked on the posting itself, before any AI: the most years it may ask, and cities where office work is fine even when `remote.only`. */
  fit?: { maxYears?: number; officeLocations?: string[] };
  /** Sites whose links are never kept, whatever source they came through (for example linkedin.com). */
  blockedSites?: string[];
  /** The hands-off loop (os/pipeline/auto.ts): how often it runs while the desk is open, how many roles a day it shows, how many CVs it prepares. */
  auto?: { enabled: boolean; everyHours: number; perDay: number; tailorPerDay: number };
  thresholds: { skip: number; apply: number };
  /** auto: the briefing tailors every shortlisted role ≥ autoTailorMin. manual: you press Tailor on the desk. */
  /** reviseAfterReview: one automatic revision when the reviewer agents flag problems (default on). */
  automation: { tailor: 'auto' | 'manual'; autoTailorMin: number; reviseAfterReview?: boolean };
  alerts: { enabled: boolean; minFit: number; server: string };
  /**
   * The fast lane can do on a schedule everything the desk does by hand inside the app, step by step; each step is a
   * switch. It never touches an outside account: no Gmail, no browser, no login (those start only from a click).
   */
  fastlane: { enabled: boolean; everyMinutes: number; tier: number; hoursOld: number; queries: number; jsearchCalls: number; steps?: Partial<FastlaneSteps>; maxPerStep?: number };
  inbox: { enabled: boolean; lookbackHours: number };
  /** Reads Google Calendar for interviews and prepares for the next 48 hours. Off by default. */
  calendar?: { enabled: boolean };
  /** lan: let other devices on the network reach the desk (with the token). Off by default; takes effect on the next start. */
  desk?: { lan?: boolean };
  /** Times of day ("HH:MM") the system scheduler runs a full search. Set from Settings → All sources and alerts. */
  searchTimes?: string[];
  /** autoEvaluate: false keeps the costly full evaluation for the roles you pick. */
  engine: { enabled: boolean; triageBatch: number; evaluatePerRun: number; evaluateFastlane: number; autoEvaluate?: boolean };
  /** The candidate's own rules. Kept in settings, so a resume upload never loses them; triage and evaluation read them every run. */
  /**
   * country/locale/currency/seniority come from the resume at intake and stay blank when it does not say; the rest are the
   * candidate's own rules. Nothing downstream assumes a country, currency or level when these are blank.
   */
  preferences?: { country?: string; locale?: string; currency?: string; seniority?: string; remotePreferred?: boolean; minAnnualSalary?: number; experience?: string; languages?: string[]; exclude?: string[]; notes?: string[] };
  sources: {
    ats: boolean;
    jobspy: { enabled: boolean; sites: string[]; locations: string[]; country: string; resultsPerQuery: number; hoursOld: number };
    /** Engine board-wide feeds to scan: a provider id (`jobicy`), or `startup-jobs:<role-slug>` for one Startup Jobs role (remote). */
    engineBoards?: string[];
    remoteok: boolean;
    remotive: boolean;
    hackernews: boolean;
    /** senders: extra job-alert senders for this candidate's country, added at intake. */
    gmailAlerts: { enabled: boolean; lookbackDays: number; senders?: string[] };
    webSearch: { enabled: boolean; maxQueries: number };
    /** Agent that crawls with the Firecrawl MCP server: career pages no adapter reads, and job platforms by search. */
    firecrawl?: { enabled: boolean; maxCalls: number; maxCompanies: number; platforms: string[] };
    /** Career pages that need a browser to render (target companies marked `render: true`). Honours robots.txt. */
    rendered?: { enabled: boolean; maxPages: number; perHostDelayMs: number };
    /** Boards read in a visible browser window at a human pace (D31). Each board is off until the user switches it on. */
    browser?: { boards: BrowserBoard[] };
    /** Firecrawl's search API with the user's own key (FIRECRAWL_API_KEY in .env). Sends role titles and locations only. */
    firecrawlApi?: { enabled: boolean; maxCalls: number };
    /** `site:` searches of ATS pages (Ashby, Greenhouse, Lever, Workday…) through the same key. On unless switched off. */
    atsSearch?: { enabled: boolean };
    /** Startup and remote-first boards. `boards` picks which run; the rest say what to ask each one for. */
    startups: { enabled: boolean; boards: string[]; remoteCountry: string; wellfoundLocation: string; wellfoundRoles: string[]; rocketshipRoles: string[]; skills: string[] };
    apis: { jsearch: boolean; adzuna: boolean; jooble: boolean; places: string[]; jsearchPerRun: number; adzunaPerRun: number; jooblePerRun: number };
    /** Boards of an investor's portfolio companies: Getro (numeric collection) or Consider (board id). */
    investors?: { name: string; key: string; kind: 'getro' | 'consider'; id: string; url: string }[];
    /** Hirist keyword pages to read (the part of its address before "-jobs"). */
    hiristSkills?: string[];
    /** Instahyre pages to read (the part of its address before "-jobs"). */
    instahyrePages?: string[];
  };
  /** Which model runs each agent role; `default` covers any role not named. */
  agents: { routes: Record<string, AgentRoute> & { default: AgentRoute } };
  limits: { scoreBatchSize: number; maxScoredPerRun: number; maxTailoredPerRun: number; jsearchMonthly?: number };
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

const DEFAULTS = join(CONFIG_DIR, 'search.default.json');

/** The tracked neutral defaults: what a fresh install starts from, and the fallback for agent routes a settings file lacks. */
export function defaultSearch(): SearchConfig {
  return readJson<SearchConfig>(DEFAULTS, null as never);
}

/** The working copy lives outside git (it holds one candidate's search); a fresh install starts from the neutral defaults. */
export function loadSearch(): SearchConfig {
  const live = join(LIVE_CONFIG_DIR, 'search.json');
  if (!existsSync(live)) {
    mkdirSync(LIVE_CONFIG_DIR, { recursive: true });
    copyFileSync(DEFAULTS, live);
  }
  return readJson<SearchConfig>(live, null as never);
}

/** Shallow-merge a patch into config/search.json (used by the desk's settings toggles). */
export function saveSearch(patch: (cfg: SearchConfig) => void) {
  const cfg = loadSearch();
  patch(cfg);
  writeFileSync(join(LIVE_CONFIG_DIR, 'search.json'), JSON.stringify(cfg, null, 2) + '\n');
  return cfg;
}

/** The preferences as rules for triage and evaluation prompts. Empty when none are set. Only what the profile states. */
export function preferenceRules(cfg: SearchConfig): string {
  const p = cfg.preferences ?? {};
  const rules: string[] = [];
  const home = p.country || cfg.locations[0] || "the candidate's country";
  if (cfg.remote.only) rules.push(`Remote only, open to someone living in ${home}${cfg.fit?.officeLocations?.length ? `, or office and hybrid roles in ${cfg.fit.officeLocations.join(', ')}` : ''}. Office or hybrid anywhere else, or remote restricted to other countries = Hard DQ.`);
  else if (p.remotePreferred) rules.push(`Remote roles open to someone living in ${home} score highest. Office or hybrid roles in ${home} are fine (no penalty beyond that preference). Office roles abroad, or remote restricted to other countries = Hard DQ.`);
  if (p.minAnnualSalary && p.currency) rules.push(`Pay floor: ${money(p.minAnnualSalary, p.currency, p.locale)} a year. A posted range in ${p.currency.toUpperCase()} whose top is below it = Hard DQ. Pay in another currency, or unknown pay, is neutral: do not convert or estimate.`);
  if (cfg.fit?.maxYears != null) rules.push(`Roles that require more than ${cfg.fit.maxYears} years of experience = Hard DQ.`);
  if (p.experience) rules.push(`Experience: roles asking ${p.experience} years fit best; roles that require clearly more score lower.`);
  if (p.seniority) rules.push(`Level: the candidate is ${p.seniority}. Roles clearly above or below that level score lower.`);
  if (p.exclude?.length) rules.push(`Hard DQ: ${p.exclude.join(', ')}.`);
  for (const n of p.notes ?? []) rules.push(n);
  return rules.length ? `## Candidate preferences (from GiggleGig settings; they override the brief where they differ)\n\n${rules.map((r) => `- ${r}`).join('\n')}\n` : '';
}

/** Profile facts the app needs but must never guess. The desk asks the user for each one that is blank. */
export function profileGaps(cfg: SearchConfig): { key: string; question: string }[] {
  const p = cfg.preferences ?? {};
  const gaps: { key: string; question: string }[] = [];
  if (!p.country) gaps.push({ key: 'country', question: 'Which country do you live in? It decides which job boards are searched and what "local" means.' });
  if (!p.currency) gaps.push({ key: 'currency', question: 'Which currency should pay be compared in (a three-letter code such as USD, EUR or GBP)? Without it, a pay floor cannot be applied.' });
  if (!p.seniority) gaps.push({ key: 'seniority', question: 'What level are you aiming at (for example entry level, mid-level, senior)? Without it, roles are not ranked by level.' });
  if (!cfg.queries.length) gaps.push({ key: 'queries', question: 'No search queries were derived from the resume. Upload the resume again, or add queries.' });
  return gaps;
}

export function loadTargets(): TargetCompany[] {
  return readJson<{ companies: TargetCompany[] }>(join(CONTEXT_DIR, 'target-companies.json'), { companies: [] }).companies;
}

export function readContext(name: string): string {
  const p = join(CONTEXT_DIR, name);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
