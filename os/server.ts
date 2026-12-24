// The desk's API: JSON endpoints, a live SSE stream tailed from SQLite, and the built React app.
import { modeArgs, readMode } from './modes.ts';
import { claudeSignIn } from './doctor.ts';
import { boardState, changeBoards, resumeBoard } from './sources/browser.ts';
import { readStyle, saveStyle } from './style.ts';
import { postingFlag, trustPosting } from './pipeline/posting-guard.ts';
import { jobGates } from './pipeline/gates.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import { candidateState, db, kvGet, kvSet, setCandidateState, setJobStatus } from './db.ts';
import { blockedBy, providerLimits } from './agent.ts';
import { fillPlan } from './fill/fill.ts';
import { applyEmails, attachable, downloadUrl, draftPreview, emailApplication, gmailComposeUrl } from './drafts.ts';
import { hostAllowed, insideDir, lanAddresses } from './guard.ts';
import { detached, isWindows, killTree, pidAlive, urlPath } from './platform.ts';
import { jsearchUsage } from './sources/apis.ts';
import { searchSchedule, setSearchTimes } from './schedule.ts';
import { FASTLANE_STEPS, loadSearch, loadTargets, profileGaps, saveSearch } from './config.ts';
import { fastlaneSteps } from './pipeline/fastlane.ts';
import { countryCode, countryName } from './locale.ts';
import { CONTEXT_DIR, DESK_DIR, OUTPUT_DIR, ROOT, findClaude, findPython } from './paths.ts';
import { acknowledgeGmail, addQueue, getJob, gmailAcknowledged, jobDir, pipelineCounts, STAGES, weakSpots, followupsLeft } from './store.ts';
import { importConnections, warmCounts, warmPaths } from './contacts.ts';
import { logReferralAsk, referralKit } from './referral.ts';
import { normCompany } from './pipeline/ingest.ts';
import { stillOpen } from './pipeline/jd.ts';
import { ntfyTopic, push } from './notify.ts';
import './engine/sync.ts';
import { syncFromTracker } from './engine/sync.ts';
import { ENGINE_DATA, ENGINE_DIR } from './engine/paths.ts';
import { pdfFor } from './engine/tailor.ts';
import { bucketFor } from './engine/reports.ts';
import { engineScript } from './engine/run.ts';
import { purgeQuarantine, quarantined, resetCandidateWorkspace, resetProfile } from './reset.ts';
import { backup, exportApplications, listBackups } from './backup.ts';
import { autoDue, autoSettings, autoStatus, declineNote, feedIds, signedInAgain, signInProblem } from './pipeline/auto.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8',
};

// LAN access (your phone) needs a token once; localhost never does.
function token() {
  let t = kvGet('desk_token');
  if (!t) { t = randomBytes(12).toString('base64url'); kvSet('desk_token', t); }
  return t;
}

function authorized(req: IncomingMessage, url: URL) {
  const addr = req.socket.remoteAddress ?? '';
  if (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1') return true;
  const cookie = /(?:^|;\s*)desk=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  return cookie === token() || url.searchParams.get('t') === token();
}

/** A malformed escape in a file path becomes '', which names no file. */
const decodePath = (s: string) => { try { return decodeURIComponent(s); } catch { return ''; } };

const json = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += b.length;
    if (size > 7 * 1024 * 1024) throw new Error('request body exceeds 7 MB');
    chunks.push(b);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const parseQueue = (r: any) => (r ? { ...r, body: JSON.parse(r.body) } : r);

function readIf(path: string) {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

// ── pipelines started from the desk run as child processes, like the scheduler does ──
const running = new Map<string, number>();
function startPipeline(cmd: string, args: string[] = [], key = args.length ? `${cmd}:${args.join(',')}` : cmd) {
  if (running.has(key)) return { already: true };
  const blocked = blockedBy();
  if (blocked && cmd !== 'restore-profile' && cmd !== 'auto') throw new Error(`${blocked}. Nothing was started.`);
  // Own process group, so Stop can end the pipeline and every agent it spawned in one signal.
  const child = spawn(process.execPath, [join(ROOT, 'os/cli.ts'), cmd, ...args], { cwd: ROOT, stdio: 'ignore', env: process.env, ...detached });
  running.set(key, child.pid ?? 0);
  child.on('close', () => running.delete(key));
  return { started: key };
}

// Platforms the scouts pull from. `prefix` matches the source tags stored on each job.
const PLATFORMS: { key: string; group: string; name: string; prefix: string; how: string }[] = [
  { key: 'ats-search', group: 'atsSearch', name: 'Company job pages', prefix: 'ats-search', how: 'site: search of Ashby, Greenhouse, Lever, Workday, Workable, SmartRecruiters, Wellfound' },
  { key: 'jobspy:linkedin', group: 'jobspy', name: 'LinkedIn', prefix: 'jobspy:linkedin', how: 'Public guest listings via JobSpy' },
  { key: 'jobspy:naukri', group: 'jobspy', name: 'Naukri', prefix: 'jobspy:naukri', how: 'Public listings via JobSpy' },
  { key: 'jobspy:indeed', group: 'jobspy', name: 'Indeed', prefix: 'jobspy:indeed', how: 'Public listings via JobSpy' },
  { key: 'jobspy:glassdoor', group: 'jobspy', name: 'Glassdoor', prefix: 'jobspy:glassdoor', how: 'Public listings via JobSpy' },
  { key: 'jobspy:google', group: 'jobspy', name: 'Google Jobs', prefix: 'jobspy:google', how: 'Google for Jobs via JobSpy' },
  { key: 'jsearch:linkedin', group: 'apis', name: 'LinkedIn (via JSearch)', prefix: 'jsearch:linkedin', how: 'Google for Jobs aggregator, RapidAPI key' },
  { key: 'jsearch:naukri', group: 'apis', name: 'Naukri (via JSearch)', prefix: 'jsearch:naukri', how: 'Google for Jobs aggregator, RapidAPI key' },
  { key: 'jsearch:wellfound', group: 'apis', name: 'Wellfound (via JSearch)', prefix: 'jsearch:wellfound', how: 'Google for Jobs aggregator, RapidAPI key' },
  { key: 'jsearch:', group: 'apis', name: 'Other boards (via JSearch)', prefix: 'jsearch:', how: 'Instahyre, Cutshort, Foundit, company sites…' },
  { key: 'adzuna', group: 'apis', name: 'Adzuna', prefix: 'adzuna', how: 'Aggregator API, free key; your country only' },
  { key: 'jooble', group: 'apis', name: 'Jooble', prefix: 'jooble', how: 'Aggregator API, free key' },
  { key: 'boards', group: 'ats', name: 'Company boards', prefix: 'boards', how: 'Scan of every target company board and career page' },
  { key: 'greenhouse', group: 'ats', name: 'Greenhouse boards', prefix: 'greenhouse', how: 'Public board API, per target company' },
  { key: 'lever', group: 'ats', name: 'Lever boards', prefix: 'lever', how: 'Public board API, per target company' },
  { key: 'ashby', group: 'ats', name: 'Ashby boards', prefix: 'ashby', how: 'Public board API, per target company' },
  { key: 'workable', group: 'ats', name: 'Workable boards', prefix: 'workable', how: 'Public board API, per target company' },
  { key: 'smartrecruiters', group: 'ats', name: 'SmartRecruiters boards', prefix: 'smartrecruiters', how: 'Public board API, per target company' },
  { key: 'gmail:wellfound', group: 'gmail', name: 'Wellfound', prefix: 'gmail:wellfound', how: 'Job-alert emails, read by the Gmail scout' },
  { key: 'gmail:weekday', group: 'gmail', name: 'Weekday', prefix: 'gmail:weekday', how: 'Job-alert emails, read by the Gmail scout' },
  { key: 'gmail:linkedin', group: 'gmail', name: 'LinkedIn alerts', prefix: 'gmail:linkedin', how: 'Job-alert emails, read by the Gmail scout' },
  { key: 'gmail:naukri', group: 'gmail', name: 'Naukri alerts', prefix: 'gmail:naukri', how: 'Job-alert emails, read by the Gmail scout' },
  { key: 'gmail:recruiter', group: 'gmail', name: 'Recruiter emails', prefix: 'gmail:recruiter', how: 'Recruiters writing about a specific role' },
  { key: 'gmail:', group: 'gmail', name: 'Other alert emails', prefix: 'gmail:', how: 'Instahyre, Cutshort, Hirist, Otta, YC and others' },
  { key: 'wellfound', group: 'startups', name: 'Wellfound', prefix: 'wellfound', how: 'Startup jobs, public listing pages' },
  { key: 'ycombinator', group: 'startups', name: 'Y Combinator', prefix: 'ycombinator', how: 'YC startup jobs, public listing pages' },
  { key: 'cutshort', group: 'startups', name: 'Cutshort', prefix: 'cutshort', how: 'Startup jobs (India), public listing pages' },
  { key: 'instahyre', group: 'startups', name: 'Instahyre', prefix: 'instahyre', how: 'Startup and product jobs (India), public listing pages' },
  { key: 'hirist', group: 'startups', name: 'Hirist', prefix: 'hirist', how: 'Tech jobs (India), asked only for your years of experience' },
  { key: 'arc', group: 'startups', name: 'Arc.dev', prefix: 'arc', how: 'Remote jobs, only those open to your country' },
  { key: 'accel', group: 'startups', name: 'Accel startups', prefix: 'accel', how: 'Jobs at companies Accel invested in' },
  { key: 'antler', group: 'startups', name: 'Antler startups', prefix: 'antler', how: 'Jobs at companies Antler invested in' },
  { key: 'peakxv', group: 'startups', name: 'Peak XV startups', prefix: 'peakxv', how: 'Jobs at companies Peak XV invested in' },
  { key: 'lightspeed', group: 'startups', name: 'Lightspeed startups', prefix: 'lightspeed', how: 'Jobs at companies Lightspeed invested in' },
  { key: 'himalayas', group: 'startups', name: 'Himalayas', prefix: 'himalayas', how: 'Remote jobs by country, public API' },
  { key: 'remoterocketship', group: 'startups', name: 'RemoteRocketship', prefix: 'remoterocketship', how: 'Remote jobs by country, public listing pages' },
  { key: 'weworkremotely', group: 'startups', name: 'We Work Remotely', prefix: 'weworkremotely', how: 'Remote jobs, public RSS feeds' },
  { key: 'remoteok', group: 'remoteok', name: 'RemoteOK', prefix: 'remoteok', how: 'Public JSON feed' },
  { key: 'remotive', group: 'remotive', name: 'Remotive', prefix: 'remotive', how: 'Public JSON feed' },
  { key: 'hackernews', group: 'hackernews', name: 'HN “Who is hiring”', prefix: 'hackernews', how: 'Monthly thread via the Algolia API' },
  { key: 'firecrawl:', group: 'firecrawl', name: 'Firecrawl crawl', prefix: 'firecrawl:', how: 'Career pages and job platforms crawled with Firecrawl' },
  { key: 'firecrawl-api', group: 'firecrawlApi', name: 'Firecrawl search', prefix: 'firecrawl-api', how: 'Search API with your own key; sends role titles and locations only' },
  { key: 'rendered:', group: 'rendered', name: 'Rendered career pages', prefix: 'rendered:', how: 'Target companies whose careers page needs a browser; honours robots.txt' },
  { key: 'browser:', group: 'browser', name: 'Boards in a browser window', prefix: 'browser:', how: 'Boards you added, read at a human pace in a visible window; never signed in' },
  { key: 'web:', group: 'web', name: 'Open web search', prefix: 'web:', how: 'Search agent: ATS pages, Wellfound, career sites' },
  { key: 'manual', group: 'manual', name: 'Added by you', prefix: 'manual', how: '/quick-start or node os/cli.ts add' },
];

const GROUP_ENABLED = (cfg: ReturnType<typeof loadSearch>, group: string) => ({
  ats: cfg.sources.ats, jobspy: cfg.sources.jobspy.enabled, remoteok: cfg.sources.remoteok, remotive: cfg.sources.remotive,
  hackernews: cfg.sources.hackernews, startups: cfg.sources.startups?.enabled, firecrawl: cfg.sources.firecrawl?.enabled, firecrawlApi: cfg.sources.firecrawlApi?.enabled, atsSearch: cfg.sources.atsSearch?.enabled ?? true, rendered: cfg.sources.rendered?.enabled, browser: (cfg.sources.browser?.boards ?? []).some((b) => b.enabled), gmail: cfg.sources.gmailAlerts.enabled, web: cfg.sources.webSearch.enabled, manual: true,
  apis: cfg.sources.apis.jsearch || cfg.sources.apis.adzuna || cfg.sources.apis.jooble,
} as Record<string, boolean>)[group];

// Spawning Claude Code to ask about its sign-in takes a second, so the answer is kept for five minutes.
let signIn: { at: number; ok: boolean; detail: string } | null = null;
/** The first-run list on Jobs: what must be true before the first search. */
export function setupSteps(fresh = false) {
  if (fresh || !signIn || Date.now() - signIn.at > 5 * 60_000) {
    let bin: string | null = null;
    try { bin = findClaude(); } catch { /* reported below */ }
    const c = bin ? claudeSignIn(bin) : { ok: false, detail: 'Claude Code is not installed: install it from claude.com/claude-code, then run `claude` and sign in' };
    signIn = { at: Date.now(), ok: c.ok, detail: c.detail };
  }
  const cand = candidateState();
  const gaps = profileGaps(loadSearch()).filter((g) => g.key !== 'queries');
  const steps = [
    { key: 'claude', done: signIn.ok, detail: signIn.detail },
    { key: 'resume', done: cand.state === 'ready', detail: cand.state === 'intake' ? 'building your profile' : cand.state === 'failed' ? `the last upload failed: ${cand.error ?? ''}` : cand.state === 'ready' ? 'profile ready' : 'no resume yet' },
    { key: 'facts', done: cand.state === 'ready' && gaps.length === 0, detail: gaps.map((g) => g.key).join(', ') },
    { key: 'search', done: Boolean(db.prepare('SELECT 1 FROM jobs LIMIT 1').get()), detail: '' },
  ];
  return { steps, done: steps.every((s) => s.done) };
}

export function sourcesReport() {
  const cfg = loadSearch();
  const rows = db.prepare('SELECT sources, status, fit_score, last_seen, COALESCE(posted_at, first_seen) AS born FROM jobs').all() as any[];
  const stats = new Map<string, { found: number; passed: number; scored: number; matched: number; lastSeen: string | null; newest: string | null; fresh7: number }>();
  const specific = PLATFORMS.filter((p) => !p.prefix.endsWith(':'));
  for (const r of rows) {
    for (const src of new Set<string>(JSON.parse(r.sources))) {
      // Exact platform first; "gmail:otta" etc. fall through to the catch-all for its group.
      const p = specific.find((x) => src.startsWith(x.prefix)) ?? PLATFORMS.find((x) => src.startsWith(x.prefix));
      if (!p) continue;
      const s = stats.get(p.key) ?? { found: 0, passed: 0, scored: 0, matched: 0, lastSeen: null, newest: null, fresh7: 0 };
      s.found++;
      if (r.status !== 'filtered') s.passed++;
      if (r.fit_score != null) s.scored++;
      if (r.fit_score != null && r.fit_score >= cfg.thresholds.skip) s.matched++;
      if (!s.lastSeen || r.last_seen > s.lastSeen) s.lastSeen = r.last_seen;
      // How new the postings themselves are: a source can answer every run and still list only old roles.
      if (r.status !== 'filtered' && r.born) {
        const born = String(r.born).replace('T', ' ').slice(0, 19);
        if (!s.newest || born > s.newest) s.newest = born;
        if (Date.now() - Date.parse(born.replace(' ', 'T') + 'Z') <= 7 * 86_400_000) s.fresh7++;
      }
      stats.set(p.key, s);
    }
  }
  const lastScout = db.prepare(`SELECT id, started_at, ended_at, status FROM runs WHERE agent = 'scout' ORDER BY id DESC LIMIT 1`).get() as any;
  const lines = lastScout ? (db.prepare('SELECT text FROM events WHERE run_id = ? ORDER BY id').all(lastScout.id) as any[]).map((e) => e.text) : [];
  const health = JSON.parse(kvGet('scout_health') ?? 'null');
  // Why roles first seen in that scout were dropped. Title rules are kept apart; the rest group by rule name.
  const filtered = new Map<string, number>();
  for (const r of lastScout ? db.prepare(`SELECT filter_reason reason FROM jobs WHERE status = 'filtered' AND first_seen >= ?`).all(lastScout.started_at) as any[] : []) {
    const reason = String(r.reason ?? 'no reason recorded');
    const key = reason.startsWith('title:') ? reason : reason.split(':')[0];
    filtered.set(key, (filtered.get(key) ?? 0) + 1);
  }
  const agentRuns = db.prepare(`SELECT agent, status, started_at, error FROM runs WHERE id IN
    (SELECT MAX(id) FROM runs WHERE agent IN ('scout:gmail', 'scout:web', 'scout:firecrawl') GROUP BY agent)`).all() as any[];
  return {
    platforms: PLATFORMS.map((p) => ({
      ...p,
      enabled: GROUP_ENABLED(cfg, p.group) && (p.group !== 'jobspy' || cfg.sources.jobspy.sites.includes(p.key.split(':')[1])),
      ...(stats.get(p.key) ?? { found: 0, passed: 0, scored: 0, matched: 0, lastSeen: null, newest: null, fresh7: 0 }),
    })),
    groups: {
      ats: { enabled: cfg.sources.ats, boards: loadTargets().filter((t) => t.ats && t.slug).length, careerSitesOnly: loadTargets().filter((t) => !t.slug).length },
      jobspy: { enabled: cfg.sources.jobspy.enabled, sites: cfg.sources.jobspy.sites, locations: cfg.sources.jobspy.locations, python: Boolean(findPython()) },
      gmail: { enabled: cfg.sources.gmailAlerts.enabled, lookbackDays: cfg.sources.gmailAlerts.lookbackDays },
      web: { enabled: cfg.sources.webSearch.enabled },
      firecrawl: { enabled: Boolean(cfg.sources.firecrawl?.enabled), maxCalls: cfg.sources.firecrawl?.maxCalls ?? 0 },
      firecrawlApi: { enabled: Boolean(cfg.sources.firecrawlApi?.enabled), maxCalls: cfg.sources.firecrawlApi?.maxCalls ?? 0, key: Boolean(process.env.FIRECRAWL_API_KEY) },
      atsSearch: { enabled: cfg.sources.atsSearch?.enabled ?? true, key: Boolean(process.env.FIRECRAWL_API_KEY) },
      browser: { boards: (cfg.sources.browser?.boards ?? []).map((b) => ({ ...b, ...boardState(b.key) })) },
      rendered: { enabled: Boolean(cfg.sources.rendered?.enabled), maxPages: cfg.sources.rendered?.maxPages ?? 0, companies: loadTargets().filter((t) => t.render && t.careersUrl).length },
      startups: { enabled: Boolean(cfg.sources.startups?.enabled), remoteOnly: Boolean(cfg.remote.only), country: cfg.sources.startups?.remoteCountry },
      apis: {
        enabled: cfg.sources.apis.jsearch || cfg.sources.apis.adzuna || cfg.sources.apis.jooble,
        keys: { jsearch: Boolean(process.env.JSEARCH_API_KEY), adzuna: Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY), jooble: Boolean(process.env.JOOBLE_API_KEY) },
      },
      remoteok: { enabled: cfg.sources.remoteok }, remotive: { enabled: cfg.sources.remotive }, hackernews: { enabled: cfg.sources.hackernews },
    },
    lastScout: lastScout ? {
      ...lastScout, log: lines,
      health: health?.runId === lastScout.id ? health.sources as Record<string, { found: number; error?: string }> : null,
      filtered: [...filtered].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n).slice(0, 12),
    } : null,
    agentRuns,
    automation: cfg.automation,
    thresholds: cfg.thresholds,
    blockedSites: cfg.blockedSites ?? [],
    running: [...running.keys()],
  };
}

/**
 * Stop one run. An agent run (pid = its agent process) ends alone and its pipeline moves on.
 * A pipeline run (pid = the cli process, e.g. scout / scorer / tailor) ends with every agent it owns.
 */
function stopRun(id: number) {
  const run = db.prepare(`SELECT id, pid, owner_pid FROM runs WHERE id = ? AND status = 'running'`).get(id) as any;
  if (!run) return { stopped: 0 };
  const isPipeline = run.pid != null && run.pid === run.owner_pid;
  const victims = isPipeline
    ? (db.prepare(`SELECT id FROM runs WHERE status = 'running' AND owner_pid = ?`).all(run.pid) as any[]).map((r) => r.id)
    : [id];
  const mark = db.prepare(`UPDATE runs SET status = 'stopped', error = 'stopped from the desk', ended_at = datetime('now'),
    duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER) WHERE id = ? AND status = 'running'`);
  for (const v of victims) {
    mark.run(v);
    db.prepare(`INSERT INTO events (run_id, type, text) VALUES (?, 'error', 'Stopped from the desk')`).run(v);
  }
  // The desk server's own process never gets signalled.
  if (run.pid && run.pid !== process.pid) killTree(run.pid);
  const stuck = db.prepare(`SELECT DISTINCT j.id FROM jobs j JOIN runs r ON r.job_id = j.id
    WHERE r.id IN (${victims.map(() => '?').join(',')}) AND j.status = 'tailoring'`).all(...victims) as any[];
  for (const j of stuck) setJobStatus(j.id, 'shortlisted', 'tailoring stopped from the desk');
  return { stopped: victims.length };
}

function stopAll() {
  const ids = (db.prepare(`SELECT id FROM runs WHERE status = 'running' ORDER BY id`).all() as any[]).map((r) => r.id);
  for (const id of ids) stopRun(id);
  for (const [key, pid] of running) { if (pid) killTree(pid); running.delete(key); }
  return { stopped: ids.length };
}

/** Runs whose process vanished (crash, reboot, launchd kill) would otherwise show "running" forever,
 *  and their jobs would sit in "Being worked on" forever. Both are put back. */
export function reap() {
  const stranded = db.prepare(`SELECT id, status, report_num, score5, decision FROM jobs j WHERE status IN ('evaluating','tailoring')
    AND updated_at <= datetime('now', '-2 minutes')
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.job_id = j.id AND r.status = 'running')`).all() as any[];
  for (const j of stranded) {
    const back = j.status === 'evaluating' && !j.report_num ? 'sourced' : bucketFor(j.decision, j.score5 ?? undefined);
    db.prepare('UPDATE jobs SET pending_report = NULL WHERE id = ?').run(j.id);
    setJobStatus(j.id, back, `${j.status} stopped before finishing; moved back`);
  }
  const rows = db.prepare(`SELECT id, pid FROM runs WHERE status = 'running' AND pid IS NOT NULL
    AND started_at <= datetime('now', '-15 seconds')`).all() as any[];
  for (const r of rows) {
    if (!pidAlive(r.pid)) db.prepare(`UPDATE runs SET status = 'failed', error = 'process exited without finishing', ended_at = datetime('now')
      WHERE id = ? AND status = 'running'`).run(r.id);
  }
}

/** Which slip statuses each action may start from (G-38). A repeat or a stale click fails instead of acting twice. */
const DECIDE_FROM: Record<string, string[]> = { approve: ['pending'], reject: ['pending', 'approved'], done: ['approved'] };
// Slips the user sends themselves may be marked done without approving first: follow-ups, referral asks, and any email
// slip (the desk's "I sent it: mark sent" acts on a pending email slip, D10). An application must be approved first.
const DONE_FROM_PENDING = new Set(['followup', 'referral']);
const doneFromPending = (item: any) => item.kind !== 'application' && (DONE_FROM_PENDING.has(item.kind) || item.body?.channel === 'email');

/** The desk edits only a slip's message text, and only while the slip is open (G-40). */
function applyEdits(item: any, edits: unknown) {
  if (edits === undefined || edits === null) return;
  const keys = typeof edits === 'object' ? Object.keys(edits) : [];
  if (!keys.length || keys.some((k) => k !== 'body') || typeof (edits as any).body !== 'string') throw new Error('only the message text (body) can be edited');
  if (!['pending', 'approved'].includes(item.status)) throw new Error(`slip is already ${item.status}; it can no longer be edited`);
  item.body = { ...item.body, body: (edits as any).body };
  db.prepare('UPDATE queue SET body = ? WHERE id = ?').run(JSON.stringify(item.body), item.id);
}

/** Approving an application slip checks its posting first. A closed posting is skipped and its slip withdrawn, and the approval refused. */
export async function refuseClosed(id: number) {
  const item = db.prepare('SELECT kind, job_id, status FROM queue WHERE id = ?').get(id) as { kind: string; job_id: string | null; status: string } | undefined;
  if (item?.kind !== 'application' || !item.job_id || item.status !== 'pending') return;
  if ((await stillOpen([item.job_id], () => {})).length) return;
  const why = (db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1').get(item.job_id) as { note?: string } | undefined)?.note;
  throw new Error(`Not approved: ${why ?? 'the posting has closed'}. The role is skipped and its slip withdrawn.`);
}

export function decide(id: number, action: string, edits?: unknown) {
  const item = parseQueue(db.prepare('SELECT * FROM queue WHERE id = ?').get(id));
  if (!item) throw new Error('no such queue item');
  const from = DECIDE_FROM[action];
  if (!from) throw new Error(`unknown action ${action}`);
  const allowed = action === 'done' && doneFromPending(item) ? [...from, 'pending'] : from;
  if (!allowed.includes(item.status)) throw new Error(`slip is already ${item.status}; cannot ${action} it`);
  applyEdits(item, edits);
  const set = (status: string) => db.prepare(`UPDATE queue SET status = ?, decided_at = datetime('now') WHERE id = ?`).run(status, id);

  if (action === 'reject') {
    set('rejected');
    if (item.kind === 'application' && item.job_id) setJobStatus(item.job_id, 'skipped', 'rejected on desk');
    return { status: 'rejected' };
  }

  if (action === 'approve') {
    // A status change read from email applies on approval and is then finished (G-39).
    if (item.kind === 'status-change') {
      if (!item.job_id || !['applied', 'interviewing', 'offer', 'rejected'].includes(item.body.jobStatus)) throw new Error('this status change is malformed');
      setJobStatus(item.job_id, item.body.jobStatus, 'confirmed on desk from email');
      set('done');
      return { status: 'done' };
    }
    set('approved');
    if (item.kind === 'application' && item.job_id) setJobStatus(item.job_id, 'approved');
    return { status: 'approved' };
  }

  if (action === 'done') {
    set('done');
    if (item.kind === 'application' && item.job_id) setJobStatus(item.job_id, 'applied', 'applied from desk');
    if (item.contact_id) db.prepare(`UPDATE contacts SET relationship = CASE relationship WHEN 'cold' THEN 'requested' ELSE relationship END,
      last_contact_at = datetime('now') WHERE id = ?`).run(item.contact_id);
    // Referral sequences: schedule the next steps relative to now.
    const steps = item.body.sequence?.next ?? [];
    for (const step of item.job_id ? steps.slice(0, followupsLeft(item.job_id)) : steps) {
      const due = new Date(Date.now() + step.afterDays * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
      addQueue('followup', item.job_id, `Follow-up · ${item.title}`, { ...item.body, body: step.body, sequence: undefined }, { dueAt: due, contactId: item.contact_id ?? undefined });
    }
    if (item.kind === 'referral' && item.job_id) setJobStatus(item.job_id, 'referral-pending', `asked via desk`);
    return { status: 'done' };
  }
  throw new Error(`unknown action ${action}`);
}

/** Companies seen in the pipeline (search box suggestions + list). */
function companies(q: string) {
  const warm = warmCounts();
  const targets = new Map(loadTargets().map((t) => [normCompany(t.name), t]));
  const rows = db.prepare(`SELECT company, COUNT(*) n, SUM(status != 'filtered') feasible, MAX(fit_score) best,
      SUM(fit_score >= 60) matched, MAX(last_seen) seen FROM jobs WHERE company LIKE ? GROUP BY company
      ORDER BY matched DESC, best DESC NULLS LAST, feasible DESC LIMIT 60`).all(`%${q}%`) as any[];
  return rows.filter((r) => r.feasible > 0 || q).map((r) => {
    const t = targets.get(normCompany(r.company));
    return { ...r, warm: warm.get(normCompany(r.company)) ?? 0, tier: t?.tier ?? null, board: t?.slug ? `${t.ats}/${t.slug}` : null };
  });
}

function companyDetail(name: string) {
  const key = normCompany(name);
  const jobs = (db.prepare(`SELECT id, company, title, location, remote, status, fit_score, fit, sources, first_seen, posted_at, deadline, apply_url, salary_min, salary_max, currency, report_num, score5, decision, confidence, legitimacy, archetype, summary, triage, engine_status
    FROM jobs WHERE status != 'filtered' AND company LIKE ? ORDER BY fit_score DESC NULLS LAST, first_seen DESC`).all(`%${name}%`) as any[])
    .filter((j) => normCompany(j.company).includes(key) || key.includes(normCompany(j.company)))
    .map((j) => decorate(j));
  const reasons = db.prepare(`SELECT CASE WHEN filter_reason LIKE 'title: excluded%' THEN 'a title you excluded'
      WHEN filter_reason LIKE 'title: no target%' THEN 'not one of your target titles' WHEN filter_reason LIKE 'stale%' THEN 'older than ${loadSearch().maxAgeDays} days'
      ELSE 'location' END reason, COUNT(*) n FROM jobs WHERE status = 'filtered' AND company LIKE ? GROUP BY reason ORDER BY n DESC`).all(`%${name}%`) as any[];
  const filtered = reasons.reduce((n, r) => n + r.n, 0);
  const target = loadTargets().find((t) => normCompany(t.name) === key) ?? null;
  const slug = key.replace(/[^a-z0-9]+/g, '-');
  const research = readIf(join(OUTPUT_DIR, 'companies', `${slug}.md`));
  const searches = db.prepare(`SELECT id, status, started_at, ended_at, summary FROM runs WHERE agent LIKE ? ORDER BY id DESC LIMIT 1`).get(`company:${name}`) ?? null;
  return { name, jobs, filtered, filteredReasons: reasons, target, research, warmPaths: warmPaths(name), lastSearch: searches };
}

export function today() {
  return {
    queue: (db.prepare(`SELECT q.*, j.company, j.title AS job_title, j.fit_score FROM queue q LEFT JOIN jobs j ON j.id = q.job_id
      WHERE q.status IN ('pending','approved') ORDER BY q.status = 'approved' DESC, j.fit_score DESC NULLS LAST, q.created_at`).all() as any[]).map(parseQueue),
    scheduled: db.prepare(`SELECT id, kind, title, due_at FROM queue WHERE status = 'scheduled' ORDER BY due_at LIMIT 10`).all(),
    interviews: db.prepare(`SELECT i.*, j.company, j.title FROM interviews i LEFT JOIN jobs j ON j.id = i.job_id
      WHERE i.scheduled_at >= datetime('now', '-2 hours') ORDER BY i.scheduled_at LIMIT 5`).all(),
    newMatches: (() => {
      const warm = warmCounts();
      return (db.prepare(`SELECT id, company, title, location, remote, fit_score, fit, status, sources, first_seen, posted_at, apply_url,
        salary_min, salary_max, currency, report_num, score5, decision, confidence, legitimacy, archetype, summary, triage, engine_status, jd_status, jd_source, deadline FROM jobs WHERE status IN ('shortlisted','needs-referral')
        OR (status = 'sourced' AND json_extract(triage, '$.verdict') = 'PASS')
        ORDER BY first_seen DESC, fit_score DESC LIMIT 12`).all() as any[]).map((j) => {
        return { ...decorate(j), warm: warm.get(normCompany(j.company)) ?? 0 };
      });
    })(),
    recent: (() => {
      const warm = warmCounts();
      return (db.prepare(`SELECT id, company, title, location, remote, fit_score, fit, status, sources, first_seen, posted_at, apply_url,
        salary_min, salary_max, currency, updated_at, report_num, score5, decision, confidence, legitimacy, archetype, summary, triage, engine_status, jd_status, jd_source, deadline FROM jobs WHERE status IN ('evaluating','tailoring')
        OR (updated_at >= datetime('now', '-1 day') AND status NOT IN ('sourced','filtered'))
        ORDER BY status IN ('evaluating','tailoring') DESC, updated_at DESC LIMIT 20`).all() as any[]).map((j) => {
        return { ...decorate(j), warm: warm.get(normCompany(j.company)) ?? 0 };
      });
    })(),
    // Applied, and nothing has happened since: offered for closing under Applied. "Still waiting" writes a history row, which restarts the 60 days.
    quiet: db.prepare(`SELECT id, company, title, status, last FROM (
        SELECT j.id, j.company, j.title, j.status, COALESCE((SELECT MAX(ts) FROM job_history h WHERE h.job_id = j.id), j.updated_at) last
        FROM jobs j WHERE j.status IN ('applied', 'referred')) WHERE last < datetime('now', '-60 days') ORDER BY last LIMIT 20`).all(),
    stages: pipelineCounts(),
    running: db.prepare(`SELECT id, agent, job_id, started_at FROM runs WHERE status = 'running' ORDER BY id DESC`).all(),
    needsYou: db.prepare(`SELECT id, agent, job_id, needs, ended_at FROM runs WHERE status = 'needs-user' ORDER BY id DESC LIMIT 10`).all(),
    lastBriefing: db.prepare(`SELECT started_at, ended_at, status, summary FROM runs WHERE agent = 'scout' ORDER BY id DESC LIMIT 1`).get() ?? null,
  };
}

/**
 * One job row as the desk sees it. Engine reports win: 1–5 score, decision, confidence, legitimacy, and an
 * eligibility row built from Block B's requirement table. Roles scored before the engine keep their legacy fields.
 */
/** Roles that were applied to at some point, whatever happened after. */
const APPLIED_EVER = ['applied', 'referred', 'interviewing', 'offer', 'accepted', 'rejected', 'withdrawn'];
/** Other roles at the same company the user already applied to, so the desk can say so before they apply twice. */
export function appliedHere(j: { id: string; company: string }) {
  const key = normCompany(j.company);
  return (db.prepare(`SELECT id, company, title, status FROM jobs WHERE status IN (${APPLIED_EVER.map(() => '?').join(',')})`).all(...APPLIED_EVER) as { id: string; company: string; title: string; status: string }[])
    .filter((o) => o.id !== j.id && normCompany(o.company) === key).map(({ id, title, status }) => ({ id, title, status }));
}

function decorate(j: any) {
  const fit = j.fit ? JSON.parse(j.fit) : null;
  const sum = j.summary ? JSON.parse(j.summary) : null;
  const tri = j.triage ? JSON.parse(j.triage) : null;
  const MATCH: Record<string, string> = { strong: 'met', partial: 'unknown', missing: 'unmet', na: 'unknown' };
  const reqs = (sum?.requirement_importance ?? []) as any[];
  const key = reqs.filter((r) => r.importance === 'critical' || r.importance === 'high');
  const eligibility = sum
    ? (key.length >= 3 ? key : reqs).slice(0, 6).map((r) => ({ criterion: String(r.requirement).replace(/\s+/g, ' ').slice(0, 48), status: MATCH[r.match] ?? 'unknown', importance: r.importance }))
    : fit?.eligibility ?? null;
  return {
    ...j, fit: undefined, summary: undefined, triage: tri, appliedHere: appliedHere(j),
    verdict: sum ? ({ Apply: 'apply', Consider: 'referral-only', 'Research first': 'referral-only', Skip: 'skip' } as Record<string, string>)[sum.final_decision] ?? null : fit?.verdict ?? (tri ? `triage ${String(tri.verdict).toLowerCase()}` : null),
    triageVerdict: tri?.verdict ?? null,
    rationale: sum ? (sum.top_strengths?.[0] ?? sum.next_action ?? null) : fit?.rationale ?? tri?.reason ?? null,
    evidence: sum ? (sum.top_strengths?.length ? `**${sum.top_strengths[0]}**${sum.hard_stops?.length ? ` · blocker: ${sum.hard_stops[0]}` : ''}` : null) : fit?.evidence ?? null,
    salaryEst: fit?.salary ?? null,
    advertisedComp: sum?.advertised_comp ?? null,
    eligibility,
    dimensions: fit?.dimensions ?? null,
    hardStops: sum?.hard_stops ?? [], softGaps: sum?.soft_gaps ?? [], nextAction: sum?.next_action ?? null,
  };
}

function jobDetail(id: string) {
  const job = getJob(id);
  const dir = jobDir(id);
  const files = ['resume.md', 'review.json', 'jd.md', 'cover-letter.md', 'work-product.md', 'outreach.md', 'negotiation.md'];
  return {
    ...job,
    history: db.prepare('SELECT status, note, ts FROM job_history WHERE job_id = ? ORDER BY ts').all(id),
    runs: db.prepare('SELECT id, agent, status, started_at, duration_ms, cost_usd FROM runs WHERE job_id = ? ORDER BY id DESC').all(id),
    queue: (db.prepare('SELECT * FROM queue WHERE job_id = ? ORDER BY id DESC').all(id) as any[]).map(parseQueue),
    files: Object.fromEntries(files.map((f) => [f, readIf(join(dir, f))]).filter(([, v]) => v !== null)),
    pdf: existsSync(join(dir, 'resume.pdf')) ? `/files/jobs/${id}/resume.pdf` : null,
    html: existsSync(join(dir, 'resume.html')) ? `/files/jobs/${id}/resume.html` : null,
    kit: readIf(join(dir, 'application.json')) ? JSON.parse(readIf(join(dir, 'application.json'))!) : null,
    applyEmails: applyEmails(job),
    flagged: postingFlag(id),
    gates: jobGates(job),
    warmPaths: warmPaths(job.company),
    appliedHere: appliedHere(job),
    engine: job.report_num ? {
      report: job.report_num, score: job.score5, decision: job.decision, confidence: job.confidence, legitimacy: job.legitimacy,
      archetype: job.archetype, status: job.engine_status, summary: job.summary ? JSON.parse(job.summary) : null,
      markdown: job.report_path ? readIf(job.report_path) : null,
      cv: (() => { const p = pdfFor(String(job.report_num)); return p ? { pdf: `/files/engine/${urlPath(p.pdf.slice(ENGINE_DATA.length + 1))}`, html: p.html ? `/files/engine/${urlPath(p.html.slice(ENGINE_DATA.length + 1))}` : null } : null; })(),
    } : null,
    triage: job.triage ? JSON.parse(job.triage) : null,
  };
}

// ── SSE: tail the DB so runs started by the scheduler show up live too ──
const clients = new Set<ServerResponse>();
let cursor = { event: 0, queue: '', job: '' };
function initCursor() {
  cursor.event = (db.prepare('SELECT COALESCE(MAX(id), 0) m FROM events').get() as any).m;
}
function tick() {
  if (!clients.size) return;
  const events = db.prepare(`SELECT e.id, e.run_id, e.ts, e.type, e.text, r.agent FROM events e JOIN runs r ON r.id = e.run_id
    WHERE e.id > ? ORDER BY e.id LIMIT 500`).all(cursor.event) as any[];
  if (events.length) cursor.event = events.at(-1).id;
  const qStamp = String((db.prepare(`SELECT COUNT(*) || ':' || COALESCE(MAX(decided_at), '') || ':' || COALESCE(MAX(id), 0) s FROM queue`).get() as any).s);
  const jStamp = String((db.prepare(`SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') s FROM jobs`).get() as any).s);
  const runs = db.prepare(`SELECT id, agent, job_id, status, model, started_at, ended_at, duration_ms, cost_usd, summary, error
    FROM runs WHERE status = 'running' OR ended_at >= datetime('now', '-5 seconds') ORDER BY id DESC LIMIT 20`).all();
  const payload: any = {};
  if (events.length) payload.events = events;
  if ((runs as any[]).length) payload.runs = runs;
  if (qStamp !== cursor.queue) { cursor.queue = qStamp; payload.queueChanged = true; }
  if (jStamp !== cursor.job) { cursor.job = jStamp; payload.jobsChanged = true; }
  if (!Object.keys(payload).length) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const c of clients) c.write(msg);
}

function serveFile(res: ServerResponse, path: string) {
  res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
  createReadStream(path).pipe(res);
}

const FEED_COLS = `id, company, title, location, remote, work_mode, exp_min, status, fit_score, fit, source, sources, first_seen, posted_at, updated_at, apply_url, url,
  salary_min, salary_max, currency, report_num, score5, decision, confidence, legitimacy, archetype, summary, triage, engine_status, jd_status, jd_source, deadline, live_at, live_state`;

// Asking Claude Code about its sign-in takes about a second and blocks: once every five minutes is enough.
let signInSeen: { at: number; problem: string | null } | null = null;
function signInNow() {
  if (!signInSeen || Date.now() - signInSeen.at > 5 * 60_000) signInSeen = { at: Date.now(), problem: signInProblem() };
  return signInSeen.problem;
}

/** The Jobs screen: today's short list, the maybes under it, and one line on what the app is doing. */
export function feed() {
  const { today, maybe, ...counts } = feedIds();
  const rows = (ids: string[]) => {
    const got = new Map((db.prepare(`SELECT ${FEED_COLS} FROM jobs WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as any[]).map((j) => [j.id, j]));
    const slip = db.prepare(`SELECT id, status FROM queue WHERE kind = 'application' AND job_id = ? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1`);
    return ids.map((id) => ({ ...decorate(got.get(id)), slip: slip.get(id) ?? null }));
  };
  const scout = db.prepare(`SELECT status, started_at, ended_at, summary FROM runs WHERE agent = 'scout' ORDER BY id DESC LIMIT 1`).get() ?? null;
  return {
    today: rows(today), maybe: rows(maybe), ...counts, auto: autoStatus(signInNow()), running: running.has('auto') || running.has('scout'),
    working: db.prepare(`SELECT id, agent, job_id, started_at FROM runs WHERE status = 'running' ORDER BY id DESC LIMIT 5`).all(), lastSearch: scout,
  };
}

/** The rules form on Settings. Every field is checked: these values steer what is searched and what is dropped. */
export function applyRules(c: ReturnType<typeof loadSearch>, r: Record<string, unknown>) {
  const amount = (v: unknown, max: number, name: string) => { if (v === null) return undefined; if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`${name} must be a number.`); return v; };
  const words = (v: unknown, name: string) => { if (!Array.isArray(v) || v.length > 200 || !v.every((x) => typeof x === 'string' && x.trim() && x.length <= 80)) throw new Error(`${name} must be a short list.`); return [...new Set(v.map((x: string) => x.trim()))]; };
  if ('maxYears' in r) c.fit = { ...c.fit, maxYears: amount(r.maxYears, 40, 'Years') };
  if ('officeLocations' in r) c.fit = { ...c.fit, officeLocations: words(r.officeLocations, 'Cities') };
  if ('minAnnualSalary' in r) c.preferences = { ...c.preferences, minAnnualSalary: amount(r.minAnnualSalary, 1e10, 'Pay') };
  if ('titleExclude' in r) c.titleExclude = words(r.titleExclude, 'Titles');
  if ('queries' in r) { const q = words(r.queries, 'Search terms'); if (!q.length) throw new Error('Keep at least one search term.'); c.queries = q; }
}

/** "I applied": closes the open slip the normal way when there is one, else moves the role itself. */
export function markApplied(id: string) {
  getJob(id);
  const slip = db.prepare(`SELECT id, status FROM queue WHERE kind = 'application' AND job_id = ? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1`).get(id) as { id: number; status: string } | undefined;
  if (slip) { if (slip.status === 'pending') decide(slip.id, 'approve'); decide(slip.id, 'done'); } else setJobStatus(id, 'applied', 'applied from desk');
  return { ok: true };
}

/** Re-checks one posting right before the user opens it. */
export async function openCheck(id: string) {
  const job = getJob(id);
  const open = (await stillOpen([id], () => {})).length > 0;
  const now = getJob(id);
  return { open, state: open ? now.live_state ?? 'unconfirmed' : 'closed', url: job.apply_url ?? job.url };
}

type Handler = (req: IncomingMessage, res: ServerResponse, m: RegExpMatchArray, url: URL) => unknown;
const routes: [string, RegExp, Handler][] = [
  ['GET', /^\/api\/today$/, () => today()],
  ['GET', /^\/api\/feed$/, () => feed()],
  ['POST', /^\/api\/jobs\/([\w-]+)\/open-check$/, (_q, _r, m) => openCheck(m[1])],
  ['POST', /^\/api\/jobs\/([\w-]+)\/decline$/, async (req, _r, m) => { getJob(m[1]); setJobStatus(m[1], 'skipped', declineNote((await readBody(req)).reason)); return { ok: true }; }],
  ['POST', /^\/api\/jobs\/([\w-]+)\/closed$/, (_q, _r, m) => {
    getJob(m[1]);
    setJobStatus(m[1], 'skipped', 'posting closed: you said so');
    db.prepare(`UPDATE queue SET status = 'rejected', decided_at = datetime('now') WHERE kind = 'application' AND job_id = ? AND status IN ('pending','approved')`).run(m[1]);
    return { ok: true };
  }],
  ['POST', /^\/api\/jobs\/([\w-]+)\/applied$/, (_q, _r, m) => markApplied(m[1])],
  ['POST', /^\/api\/signed-in$/, () => { signInSeen = null; signedInAgain(); return startPipeline('auto'); }],
  ['GET', /^\/api\/jobs$/, (_q, _r, _m, url) => {
    const p = url.searchParams;
    const where: string[] = []; const args: any[] = [];
    const status = p.get('status');
    if (status) { const s = status.split(','); where.push(`status IN (${s.map(() => '?').join(',')})`); args.push(...s); }
    else where.push(`status NOT IN ('filtered')`);
    if (p.get('q')) { where.push('(company LIKE ? OR title LIKE ?)'); args.push(`%${p.get('q')}%`, `%${p.get('q')}%`); }
    // Jobs an agent is working on, or that wait on you, stay visible even before their new score lands.
    if (p.get('minFit')) { where.push(`(fit_score >= ? OR status IN ('evaluating','tailoring','awaiting-approval','approved')) AND status NOT IN ('skipped','withdrawn','rejected')`); args.push(Number(p.get('minFit'))); }
    if (p.get('platform')) { where.push('sources LIKE ?'); args.push(`%"${p.get('platform')}%`); }
    if (p.get('company')) { where.push('company LIKE ?'); args.push(`%${p.get('company')}%`); }
    const warm = warmCounts();
    return db.prepare(`SELECT id, company, title, location, remote, status, fit_score, fit, source, sources, first_seen, posted_at, updated_at, apply_url,
      salary_min, salary_max, currency, report_num, score5, decision, confidence, legitimacy, archetype, summary, triage, engine_status, jd_status, jd_source, deadline FROM jobs WHERE ${where.join(' AND ')} ORDER BY fit_score DESC NULLS LAST, first_seen DESC LIMIT 1000`).all(...args)
      .map((j: any) => {
        return { ...decorate(j), warm: warm.get(normCompany(j.company)) ?? 0 };
      });
  }],
  ['GET', /^\/api\/jobs\/([\w-]+)$/, (_q, _r, m) => jobDetail(m[1])],
  ['POST', /^\/api\/jobs\/([\w-]+)\/status$/, async (req, _r, m) => {
    const { status, note } = await readBody(req);
    if (!STAGES.includes(status)) throw new Error(`unknown status ${status}`);
    setJobStatus(m[1], status, note);
    return { ok: true };
  }],
  ['POST', /^\/api\/jobs\/([\w-]+)\/tailor$/, async (req, _r, m) => {
    const notes = String((await readBody(req)).notes ?? '').trim().slice(0, 600);
    return startPipeline('tailor', notes ? [m[1], '--notes', notes] : [m[1]], `tailor:${m[1]}`);
  }],
  ['POST', /^\/api\/jobs\/([\w-]+)\/evaluate$/, async (req, _r, m) => {
    const answer = String((await readBody(req)).answer ?? '').trim().slice(0, 300);
    return startPipeline('evaluate', answer ? [m[1], '--answer', answer] : [m[1]], `evaluate:${m[1]}`);
  }],
  ['GET', /^\/api\/engine$/, async () => {
    const doctor = await engineScript('doctor.mjs', ['--json'], { timeoutMs: 60_000 });
    return { doctor: doctor.json ?? null, version: readIf(join(ENGINE_DIR, 'VERSION'))?.split(/\s/)[0] ?? null };
  }],
  ['POST', /^\/api\/engine\/verify$/, async () => {
    const r = await engineScript('verify-pipeline.mjs', [], { timeoutMs: 600_000 });
    return { code: r.code, result: r.json ?? (r.stdout.trim().split('\n').slice(-25).join('\n') || r.stderr.trim().slice(-2000)) };
  }],
  ['POST', /^\/api\/jobs\/([\w-]+)\/trust-posting$/, async (_req, _r, m) => { trustPosting(m[1]); return { ok: true }; }],
  ['POST', /^\/api\/modes\/([\w-]+)$/, async (req, _r, m) => {
    const b = await readBody(req);
    const args = modeArgs(m[1], b);
    return startPipeline('mode', args, `mode:${m[1]}:${typeof b.jobId === 'string' ? b.jobId : ''}`);
  }],
  ['GET', /^\/api\/modes\/([\w-]+)(?:\/([\w-]+))?$/, (_q, _r, m) => ({ result: readMode(m[1], m[2]), running: running.has(`mode:${m[1]}:${m[2] ?? ''}`) })],
  ['GET', /^\/api\/profile\/style$/, () => readStyle()],
  ['POST', /^\/api\/profile\/style$/, async (req) => saveStyle(await readBody(req))],
  // A role that asks for applications by email: an email slip built from the tailored material, for the user to preview.
  ['POST', /^\/api\/jobs\/([\w-]+)\/email-application$/, async (req, _r, m) => ({ queued: emailApplication(m[1], String((await readBody(req)).to ?? '')) })],
  // Assisted fill: what it would fill and leave, then the run itself (only from an approved application slip).
  ['GET', /^\/api\/jobs\/([\w-]+)\/fill$/, (_q, _r, m) => ({ plan: fillPlan(m[1]), log: readIf(join(jobDir(m[1]), 'fill-log.json')) ? JSON.parse(readIf(join(jobDir(m[1]), 'fill-log.json'))!) : null })],
  ['POST', /^\/api\/jobs\/([\w-]+)\/fill$/, async (req, _r, m) => {
    const plan = fillPlan(m[1]);
    if (plan.problems.length) throw new Error(plan.problems.join(' '));
    if (Number((await readBody(req)).approval) !== plan.queueId) throw new Error('Confirm the fill from the application slip.');
    return startPipeline('fill', [m[1], '--approval', String(plan.queueId)], `fill:${m[1]}`);
  }],
  ['POST', /^\/api\/runs\/(\d+)\/dismiss$/, (_q, _r, m) => ({ dismissed: Number(db.prepare(`UPDATE runs SET status = 'done', ended_at = datetime('now') WHERE id = ? AND status = 'needs-user'`).run(Number(m[1])).changes) })],
  ['POST', /^\/api\/jobs\/([\w-]+)\/kit$/, (_q, _r, m) => startPipeline('skill', ['application-kit', m[1]], `kit:${m[1]}`)],
  ['GET', /^\/api\/jobs\/([\w-]+)\/referral-kit$/, (_q, _r, m) => referralKit(m[1])],
  ['POST', /^\/api\/jobs\/([\w-]+)\/referral-log$/, async (req, _r, m) => logReferralAsk(m[1], await readBody(req))],
  ['POST', /^\/api\/jobs\/([\w-]+)\/referral$/, async (req, _r, m) => {
    const { contactId } = await readBody(req);
    const c = db.prepare('SELECT name FROM contacts WHERE id = ?').get(Number(contactId)) as any;
    if (!c) throw new Error('no such contact');
    return startPipeline('skill', ['referral-request', m[1], c.name], `referral:${m[1]}:${contactId}`);
  }],
  ['POST', /^\/api\/company-search$/, async (req) => {
    const name = String((await readBody(req)).name ?? '').trim().slice(0, 80);
    if (name.length < 2) throw new Error('type a company name');
    return { ...startPipeline('company', [name], `company:${name.toLowerCase()}`), name };
  }],
  ['POST', /^\/api\/companies\/research$/, async (req) => {
    const name = String((await readBody(req)).name ?? '').trim().slice(0, 80);
    return startPipeline('skill', ['company-research', name], `research:${name.toLowerCase()}`);
  }],
  ['GET', /^\/api\/companies$/, (_q, _r, _m, url) => companies(url.searchParams.get('q') ?? '')],
  ['GET', /^\/api\/companies\/(.+)$/, (_q, _r, m) => companyDetail(decodeURIComponent(m[1]))],
  ['POST', /^\/api\/contacts\/import$/, async (req) => importConnections(String((await readBody(req)).csv ?? ''))],
  ['GET', /^\/api\/alerts$/, () => {
    const cfg = loadSearch();
    return { ...cfg.alerts, topic: ntfyTopic(), fastlane: { ...cfg.fastlane, steps: fastlaneSteps(cfg) }, inbox: cfg.inbox, calendar: cfg.calendar ?? { enabled: false } };
  }],
  ['POST', /^\/api\/alerts\/test$/, async () => ({ ok: await push('GiggleGig', 'Test alert — matches and ready resumes will arrive here.', { tags: ['white_check_mark'] }) })],
  ['POST', /^\/api\/tailor$/, async (req) => {
    const ids: string[] = ((await readBody(req)).ids ?? []).filter((id: unknown) => typeof id === 'string' && /^[\w-]+$/.test(id));
    if (!ids.length) throw new Error('no jobs selected');
    return startPipeline('tailor', ids);
  }],
  ['POST', /^\/api\/evaluate$/, async (req) => {
    const ids: string[] = ((await readBody(req)).ids ?? []).filter((id: unknown) => typeof id === 'string' && /^[\w-]+$/.test(id)).slice(0, 25);
    if (!ids.length) throw new Error('no jobs selected');
    return startPipeline('evaluate', ids);
  }],
  ['POST', /^\/api\/backup$/, () => backup('desk')],
  ['POST', /^\/api\/rescreen$/, () => startPipeline('rescreen', [], 'rescreen')],
  ['POST', /^\/api\/jobs\/([\w-]+)\/rescreen$/, (_q, _r, m) => startPipeline('rescreen', [m[1]], `rescreen:${m[1]}`)],
  ['GET', /^\/api\/backups$/, () => listBackups()],
  ['POST', /^\/api\/export$/, () => exportApplications()],
  ['GET', /^\/api\/limits$/, () => {
    const day = `datetime('now', 'start of day')`;
    const today = db.prepare(`SELECT COUNT(*) n, SUM(status = 'failed') failed, SUM(status = 'running') running, ROUND(SUM(cost_usd), 2) usd FROM runs WHERE started_at >= ${day}`).get() as any;
    return {
      ...providerLimits(),
      jsearch: jsearchUsage(loadSearch()),
      firecrawl: { callsToday: (db.prepare(`SELECT COUNT(*) n FROM events WHERE type = 'tool' AND text LIKE 'mcp.firecrawl%' AND ts >= ${day}`).get() as any).n },
      runsToday: today,
    };
  }],
  ['GET', /^\/api\/stages$/, () => ({ stages: STAGES, counts: pipelineCounts() })],
  ['GET', /^\/api\/queue$/, (_q, _r, _m, url) => (db.prepare(`SELECT q.*, j.company FROM queue q LEFT JOIN jobs j ON j.id = q.job_id
      WHERE q.status = ? ORDER BY q.id DESC LIMIT 200`).all(url.searchParams.get('status') ?? 'pending') as any[]).map(parseQueue)],
  ['GET', /^\/api\/queue\/(\d+)$/, (_q, _r, m) => {
    const item = parseQueue(db.prepare(`SELECT q.*, j.company, j.title AS job_title, j.fit_score, j.status AS job_status
      FROM queue q LEFT JOIN jobs j ON j.id = q.job_id WHERE q.id = ?`).get(Number(m[1])));
    if (!item) throw new Error('no such queue item');
    const contact = item.contact_id ? db.prepare('SELECT * FROM contacts WHERE id = ?').get(item.contact_id) : null;
    return { ...item, contact, job: item.job_id ? jobDetail(item.job_id) : null };
  }],
  ['POST', /^\/api\/queue\/(\d+)\/edit$/, async (req, _r, m) => {
    const item = parseQueue(db.prepare('SELECT * FROM queue WHERE id = ?').get(Number(m[1])));
    if (!item) throw new Error('no such queue item');
    applyEdits(item, (await readBody(req)).edits);
    return { ok: true };
  }],
  // An email slip as the desk shows it for copying into Gmail: text, a compose link, and download links for the files.
  ['GET', /^\/api\/queue\/(\d+)\/email$/, (_q, _r, m, url) => {
    const id = Number(m[1]);
    const p = draftPreview(id, url.searchParams.has('a') || url.searchParams.has('none') ? { attachments: url.searchParams.getAll('a') } : {});
    return { ...p, attachments: p.attachments.map(({ path: _path, ...a }) => a), compose: gmailComposeUrl(p),
      files: attachable(id).map((f) => ({ path: f, name: f.split('/').pop(), url: downloadUrl(f) })) };
  }],
  ['GET', /^\/api\/quarantine$/, () => ({ folders: quarantined() })],
  ['POST', /^\/api\/quarantine\/purge$/, async (req) => {
    if ((await readBody(req)).confirm !== 'PURGE') throw new Error('Type PURGE to delete the previous candidate\'s data for good.');
    return purgeQuarantine();
  }],
  ['POST', /^\/api\/queue\/(\d+)\/(approve|reject|done)$/, async (req, _r, m) => {
    const { edits } = await readBody(req);
    if (m[2] === 'approve') await refuseClosed(Number(m[1]));
    return decide(Number(m[1]), m[2], edits);
  }],
  ['GET', /^\/api\/runs$/, (_q, _r, _m, url) => db.prepare(`SELECT r.*, j.company FROM runs r LEFT JOIN jobs j ON j.id = r.job_id
      ORDER BY r.id DESC LIMIT ?`).all(Number(url.searchParams.get('limit') ?? 100))],
  ['GET', /^\/api\/runs\/(\d+)$/, (_q, _r, m) => ({
    ...(db.prepare('SELECT * FROM runs WHERE id = ?').get(Number(m[1])) as object),
    events: db.prepare('SELECT id, ts, type, text FROM events WHERE run_id = ? ORDER BY id').all(Number(m[1])),
  })],
  ['POST', /^\/api\/run\/(auto|briefing|scout|score|triage|tailor|calendar|fastlane|inbox)$/, (_q, _r, m) => (m[1] === 'scout' ? startPipeline('scout', ['--score'], 'scout') : startPipeline(m[1]))],
  ['POST', /^\/api\/onboarding\/resume$/, async (req) => {
    const body = await readBody(req);
    // An updated resume for the same person keeps the job history; wiping it is a separate, typed decision.
    const mode = body.mode === 'new-candidate' ? 'new-candidate' : 'update';
    if (mode === 'new-candidate' && body.confirm !== 'NEW CANDIDATE') throw new Error('Type NEW CANDIDATE to confirm wiping every job, status and note.');
    if (running.has('setup-context')) throw new Error('Resume intake is already running. Wait for it to finish before starting another.');
    const filename = String(body.filename ?? '').toLowerCase();
    const encoded = String(body.data ?? '');
    const ext = extname(filename);
    if (!['.pdf', '.docx', '.txt', '.md'].includes(ext)) throw new Error('Upload a PDF, DOCX, TXT, or Markdown resume.');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error('Resume upload is malformed.');
    const bytes = Buffer.from(encoded, 'base64');
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('Resume must be between 1 byte and 5 MB.');
    if (ext === '.pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('This file is not a valid PDF.');
    if (ext === '.docx' && !(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new Error('This file is not a valid DOCX archive.');
    const inbox = join(ENGINE_DATA, 'inbox');
    mkdirSync(inbox, { recursive: true });
    const saved = join(inbox, `${randomBytes(16).toString('hex')}${ext}`);
    let resumeText: string | null = null;
    if (ext === '.pdf') {
      // Agents get the resume as text: reading a PDF needs tools an unattended run cannot get approval for.
      const pending = join(inbox, `${randomBytes(16).toString('hex')}.pdf`);
      try {
        writeFileSync(pending, bytes, { mode: 0o600, flag: 'wx' });
        resumeText = execFileSync(findPython() ?? (isWindows ? 'python' : 'python3'), ['-I', join(ROOT, 'os/extract_pdf.py'), pending], { encoding: 'utf8', timeout: 15000, maxBuffer: 2 * 1024 * 1024 });
      } catch (error: any) {
        throw new Error(error.status === 2 ? 'This PDF has no text layer (it is a scanned image). Upload a text PDF or a DOCX.'
          : /pypdf/.test(String(error.stderr ?? error.message)) ? 'Reading PDFs needs pypdf: run npm run setup, then upload again.' : 'Could not read text from this PDF. Try a DOCX.');
      } finally { rmSync(pending, { force: true }); }
    }
    if (ext === '.docx') {
      const pending = join(inbox, `${randomBytes(16).toString('hex')}.zip`);
      try {
        writeFileSync(pending, bytes, { mode: 0o600, flag: 'wx' });
        resumeText = execFileSync(findPython() ?? (isWindows ? 'python' : 'python3'), ['-I', join(ROOT, 'os/extract_docx.py'), pending], { encoding: 'utf8', timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
        if (!resumeText.trim()) throw new Error('No readable text was found in this DOCX.');
      } catch (error: any) {
        const detail = String(error.message ?? '');
        throw new Error(detail.includes('missing its document parts') || detail.includes('No readable text') || detail.includes('too large') || detail.includes('too many')
          ? detail : 'Could not validate or extract text from this DOCX file.');
      } finally { rmSync(pending, { force: true }); }
    }
    // Nothing from the previous candidate may keep running into the new workspace.
    stopAll();
    await new Promise((done) => setTimeout(done, 800));
    backup(mode === 'new-candidate' ? 'before-new-candidate' : 'before-resume-update');
    setCandidateState('intake');
    if (mode === 'new-candidate') resetCandidateWorkspace();
    else resetProfile();
    mkdirSync(inbox, { recursive: true });
    writeFileSync(saved, bytes, { mode: 0o600, flag: 'wx' });
    const upload = resumeText ? saved.replace(/\.(docx|pdf)$/, '.txt') : saved;
    if (resumeText) writeFileSync(upload, resumeText, { mode: 0o600, flag: 'wx' });
    return { ...startPipeline('intake', mode === 'update' ? [upload, '--update'] : [upload], 'setup-context'), filename: ext, mode };
  }],
  ['GET', /^\/api\/running$/, () => [...running.keys()]],
  ['GET', /^\/api\/candidate$/, () => candidateState()],
  ['POST', /^\/api\/runs\/(\d+)\/stop$/, (_q, _r, m) => stopRun(Number(m[1]))],
  ['POST', /^\/api\/stop$/, () => stopAll()],
  ['GET', /^\/api\/contacts$/, () => db.prepare('SELECT * FROM contacts ORDER BY company, relationship').all()],
  ['GET', /^\/api\/interviews$/, () => ({
    upcoming: db.prepare(`SELECT i.*, j.company, j.title FROM interviews i LEFT JOIN jobs j ON j.id = i.job_id
      WHERE scheduled_at IS NOT NULL ORDER BY scheduled_at DESC LIMIT 50`).all(),
    weakSpots: weakSpots(),
  })],
  ['GET', /^\/api\/sources$/, () => sourcesReport()],
  ['GET', /^\/api\/schedule$/, () => searchSchedule()],
  ['POST', /^\/api\/schedule$/, async (req) => ({ supported: true, times: setSearchTimes((await readBody(req)).times) })],
  ['GET', /^\/api\/setup$/, (q) => setupSteps(new URL(q.url ?? '/', 'http://x').searchParams.has('fresh'))],
  ['GET', /^\/api\/guide$/, () => ({ text: readIf(join(ROOT, 'GUIDE.md')) ?? 'The guide (GUIDE.md) is missing from this install.', version: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? null })],
  ['POST', /^\/api\/browser-boards$/, async (req) => {
    const b = await readBody(req);
    if (b.action === 'resume') { resumeBoard(String(b.key)); return { ok: true }; }
    saveSearch((c) => { c.sources.browser = { boards: changeBoards(c.sources.browser?.boards ?? [], b) }; });
    return { ok: true };
  }],
  ['POST', /^\/api\/settings$/, async (req) => {
    const b = await readBody(req);
    const cfg = saveSearch((c) => {
      if (b.auto && typeof b.auto === 'object') {
        const cur = autoSettings(c);
        const whole = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : d);
        c.auto = { enabled: typeof b.auto.enabled === 'boolean' ? b.auto.enabled : cur.enabled, everyHours: whole(b.auto.everyHours, 1, 48, cur.everyHours), perDay: whole(b.auto.perDay, 3, 50, cur.perDay), tailorPerDay: whole(b.auto.tailorPerDay, 0, 10, cur.tailorPerDay) };
      }
      if (b.rules && typeof b.rules === 'object') applyRules(c, b.rules);
      if (b.automation) c.automation = { ...c.automation, ...b.automation };
      if (b.source) {
        const { key, enabled } = b.source;
        if (key === 'firecrawlApi') c.sources.firecrawlApi = { maxCalls: 10, ...c.sources.firecrawlApi, enabled };
        else if (key === 'atsSearch') c.sources.atsSearch = { enabled: Boolean(enabled) };
        else if (key === 'rendered') c.sources.rendered = { maxPages: 15, perHostDelayMs: 2000, ...c.sources.rendered, enabled };
        else if (key === 'jobspy' || key === 'gmailAlerts' || key === 'webSearch' || key === 'startups' || key === 'firecrawl') (c.sources as any)[key].enabled = enabled;
        else if (key === 'apis') { c.sources.apis.jsearch = enabled; c.sources.apis.adzuna = enabled; c.sources.apis.jooble = enabled; }
        else if (key in c.sources) (c.sources as any)[key] = enabled;
      }
      if (b.jobspySites) c.sources.jobspy.sites = b.jobspySites;
      if (b.alerts) c.alerts = { ...c.alerts, ...b.alerts };
      if (b.fastlane) {
        const { steps, ...rest } = b.fastlane;
        c.fastlane = { ...c.fastlane, ...rest };
        // Only known steps, only true/false.
        if (steps && typeof steps === 'object') c.fastlane.steps = Object.fromEntries(Object.keys(FASTLANE_STEPS).map((k) => [k, typeof steps[k] === 'boolean' ? steps[k] : fastlaneSteps(c)[k as keyof typeof FASTLANE_STEPS]])) as any;
      }
      if (b.inbox) c.inbox = { ...c.inbox, ...b.inbox };
      if (b.calendar && typeof b.calendar.enabled === 'boolean') c.calendar = { enabled: b.calendar.enabled };
      if (b.desk && typeof b.desk.lan === 'boolean') c.desk = { ...c.desk, lan: b.desk.lan };
    });
    return { automation: cfg.automation, sources: cfg.sources, alerts: cfg.alerts, fastlane: cfg.fastlane, inbox: cfg.inbox, calendar: cfg.calendar ?? { enabled: false }, desk: cfg.desk ?? { lan: false } };
  }],
  ['POST', /^\/api\/run\/scout\/(ats|jobspy|apis|jsearch|adzuna|jooble|startups|firecrawl|firecrawlApi|atsSearch|rendered|browser|remoteok|remotive|hackernews|gmail|web)$/, (_q, _r, m) => startPipeline('scout', [m[1], '--score'], `scout:${m[1]}`)],
  ['GET', /^\/api\/config$/, () => ({ search: loadSearch(), lanUrl: lanUrl(), lan: { on: lanOn, wanted: Boolean(loadSearch().desk?.lan) }, profile: profile(), candidate: candidateState() })],
];

/** Name + target line for the desk masthead, from the base resume. */
function profile() {
  const base = readIf(join(CONTEXT_DIR, 'base-resume.json'));
  const r = base ? JSON.parse(base) : {};
  return { name: r.name ?? 'Your candidate' };
}

/** LAN access is off unless the user turned it on (`desk.lan` in settings, or `serve --lan`). */
let lanOn = false;

function lanUrl(port = Number(process.env.DESK_PORT ?? 4321)) {
  const ip = lanOn ? lanAddresses()[0] : undefined;
  return ip ? `http://${ip}:${port}/?t=${token()}` : null;
}

export function serve(port = 4321, lan = false) {
  process.env.DESK_PORT = String(port);
  lanOn = lan || Boolean(loadSearch().desk?.lan);
  initCursor();
  setInterval(tick, 1000);
  setInterval(reap, 10_000);
  // Reports and status moves made outside the desk show up here within half a minute.
  try { syncFromTracker(); } catch { /* tracker not created yet */ }
  setInterval(() => { try { syncFromTracker(); } catch { /* ignore */ } }, 30_000);
  // The hands-off loop, for as long as the desk is open. A round that was missed (lid closed, desk off) runs a minute after start.
  const loop = () => { try { if (candidateState().state === 'ready' && !running.size && autoDue()) startPipeline('auto'); } catch (e: any) { console.error(`Automatic search: ${e.message}`); } };
  setTimeout(loop, 60_000);
  setInterval(loop, 10 * 60_000);
  const dist = join(DESK_DIR, 'dist');

  return createServer(async (req, res) => {
    // A throw here, outside the route handlers, would end the process: check before parsing.
    if (!URL.canParse(req.url ?? '/', 'http://desk')) { res.writeHead(400); return res.end(); }
    const url = new URL(req.url ?? '/', 'http://desk');
    // The Host header must name this server: a page that points its own domain at 127.0.0.1 is turned away here.
    if (!hostAllowed(req.headers.host, port, lanOn ? lanAddresses() : [])) {
      res.writeHead(421, { 'content-type': 'text/plain' });
      return res.end('Unknown host. Open the desk at the address printed by `npm run desk`.');
    }
    if (!authorized(req, url)) {
      res.writeHead(401, { 'content-type': 'text/plain' });
      return res.end('Open the LAN link printed by `npm run desk` once on this device.');
    }
    // Localhost needs no token, so any web page could otherwise POST here from the browser (and wipe the workspace).
    if (req.method === 'POST' && req.headers.origin) {
      const from = URL.canParse(req.headers.origin) ? new URL(req.headers.origin).host : null; // "null" for sandboxed pages
      if (from !== req.headers.host && from !== 'localhost:5173') {
        res.writeHead(403, { 'content-type': 'text/plain' });
        return res.end('Cross-site request refused.');
      }
    }
    if (url.searchParams.get('t') === token()) {
      res.setHeader('set-cookie', `desk=${token()}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`);
    }

    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    // Read-only access to the engine's CVs, reports and JD captures.
    if (url.pathname.startsWith('/files/engine/')) {
      const rel = decodePath(url.pathname.slice('/files/engine/'.length));
      const path = resolve(ENGINE_DATA, rel);
      const okDir = ['output', 'reports', 'jds', 'interview-prep'].some((d) => insideDir(path, join(ENGINE_DATA, d)));
      if (!okDir || !existsSync(path) || statSync(path).isDirectory()) return json(res, { error: 'not found' }, 404);
      return serveFile(res, path);
    }

    // Read-only access to generated artifacts (resume PDFs, prep docs).
    if (url.pathname.startsWith('/files/')) {
      const path = resolve(OUTPUT_DIR, decodePath(url.pathname.slice('/files/'.length)));
      if (!insideDir(path, OUTPUT_DIR) || !existsSync(path) || statSync(path).isDirectory()) return json(res, { error: 'not found' }, 404);
      return serveFile(res, path);
    }

    for (const [method, re, handler] of routes) {
      const m = url.pathname.match(re);
      if (m && req.method === method) {
        try { return json(res, await handler(req, res, m, url)); }
        catch (e: any) { return json(res, { error: e.message ?? String(e) }, 400); }
      }
    }
    if (url.pathname.startsWith('/api/')) return json(res, { error: 'not found' }, 404);

    // The built desk (SPA fallback to index.html).
    if (!existsSync(dist)) {
      res.writeHead(503, { 'content-type': 'text/plain' });
      return res.end('Desk not built yet: cd desk && npm install && npm run build');
    }
    const file = resolve(dist, '.' + url.pathname);
    if (insideDir(file, dist) && existsSync(file) && statSync(file).isFile()) return serveFile(res, file);
    return serveFile(res, join(dist, 'index.html'));
  // Local-only unless LAN access was turned on: then, and only then, other devices on the network can reach the desk.
  }).listen(port, lanOn ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Desk:  http://localhost:${port}`);
    const url = lanUrl(port);
    if (url) console.log(`Phone: ${url}   (open once on your phone; same Wi-Fi)`);
    else console.log('LAN access is off. Turn it on under Settings → Usage, backups and phone, or start with: node os/cli.ts serve --lan');
  });
}
