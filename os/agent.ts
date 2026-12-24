// Headless agent runner on the Claude Code CLI. Each role in config/search.json `agents.routes` picks a model;
// everything above this file only names a role and the tools it may use.
import { postingFlag } from './pipeline/posting-guard.ts';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { defaultSearch, loadSearch, type AgentRoute } from './config.ts';
import { db, kvGet, kvSet } from './db.ts';
import { findClaude, ROOT } from './paths.ts';
import { launcher } from './platform.ts';

export interface AgentOptions {
  agent: string;                 // label shown on the desk
  role?: string;                 // key in agents.routes; defaults to the label
  prompt: string;
  model?: string;                // explicit override (a CLI --model); wins over the route
  jobId?: string;
  schema?: object;               // JSON Schema → structured output
  tools?: string[];              // allowlist; defaults to read-only file tools
  disallow?: string[];
  maxTurns?: number;
  appendSystem?: string;
  appendSystemFile?: string;     // e.g. the engine's batch/batch-prompt.md (kept byte-identical so it prompt-caches)
  cwd?: string;                  // run inside another project (the engine) so its AGENTS.md applies
  env?: Record<string, string>;
  strictMcp?: boolean;           // start with no MCP servers (engine workers need none; saves tokens)
  timeoutMs?: number;
  /** Nothing from this run is written anywhere: no tool arguments, no text, no summary (one-time codes). */
  quiet?: boolean;
}

export interface AgentResult<T = unknown> {
  runId: number;
  ok: boolean;
  text: string;
  data?: T;
  costUsd?: number;
  error?: string;
}

const GMAIL = 'mcp__claude_ai_Gmail__';
const GCAL = 'mcp__claude_ai_Google_Calendar__';

/** Read only. Grant these instead of a whole connector so new connector tools are never allowed by default. */
export const GMAIL_READ = ['search_threads', 'get_thread', 'get_message', 'list_labels', 'list_drafts', 'get_draft'].map((t) => GMAIL + t);
export const CALENDAR_READ = ['list_events', 'search_events', 'get_event', 'list_calendars'].map((t) => GCAL + t);

// Agents never send, draft, delete or change anything in your mail or calendar: the app prepares text on the desk,
// and you copy it into Gmail yourself (decided 2026-11-12).
// Credential files are never readable either, whatever a prompt-injected page asks for. `//` marks an absolute path.
export const slashes = (p: string) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1');
const SECRET_PATHS = [join(ROOT, '.env'), join(ROOT, '.env.*'), join(homedir(), '.ssh/**'), join(homedir(), '.aws/**'), join(homedir(), '.config/gcloud/**')];
export const ALWAYS_DENY = [
  'Bash(git push:*)',
  ...SECRET_PATHS.map((p) => `Read(/${slashes(p)})`),
  ...['send_message', 'reply', 'forward', 'create_draft', 'update_draft', 'delete_draft', 'trash_message', 'trash_thread', 'mark_message_spam', 'mark_thread_spam',
    'label_message', 'label_thread', 'unlabel_message', 'unlabel_thread', 'update_message_labels', 'create_label', 'update_label',
    'delete_label', 'apply_sensitive_message_label', 'apply_sensitive_thread_label'].map((t) => GMAIL + t),
  ...['create_event', 'update_event', 'delete_event', 'respond_to_event'].map((t) => GCAL + t),
];

const DEFAULT_TOOLS = ['Read', 'Glob', 'Grep'];

function logEvent(runId: number, type: string, text: string) {
  const clipped = text.length > 4000 ? text.slice(0, 4000) + '…' : text;
  db.prepare('INSERT INTO events (run_id, type, text) VALUES (?, ?, ?)').run(runId, type, clipped);
}

function describeTool(name: string, input: Record<string, unknown>): string {
  const short = name.replace(/^mcp__claude_ai_/, '').replace(/__/g, '.');
  const arg = input.file_path ?? input.pattern ?? input.query ?? input.url ?? input.prompt ?? input.description ?? input.q;
  return arg ? `${short} · ${String(arg).slice(0, 160)}` : short;
}

/** The model for a run: an explicit --model, the role's route, the built-in default for that role, then the default route. */
export function routeFor(opts: Pick<AgentOptions, 'agent' | 'role' | 'model'>): AgentRoute {
  if (opts.model) return { model: opts.model };
  const key = opts.role ?? opts.agent;
  const routes = loadSearch().agents?.routes ?? ({} as Record<string, AgentRoute>);
  const builtIn = defaultSearch().agents.routes;
  return routes[key] ?? builtIn[key] ?? routes.default ?? builtIn.default;
}

interface RunState { text: string; data?: unknown; cost?: number; turns?: number; error?: string }

function claudeCommand(opts: AgentOptions, route: AgentRoute) {
  const tools = opts.tools ?? DEFAULT_TOOLS;
  // Prompt goes over stdin: briefing prompts carry whole JDs and context files.
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', 'acceptEdits',
    '--no-session-persistence',
    `--disallowedTools=${[...ALWAYS_DENY, ...(opts.disallow ?? [])].join(',')}`,
  ];
  args.push(tools.length ? `--allowedTools=${tools.join(',')}` : '--tools=');
  args.push('--model', route.model);
  if (opts.schema) args.push('--json-schema', JSON.stringify(opts.schema));
  if (opts.maxTurns) args.push('--max-turns', String(opts.maxTurns));
  if (opts.appendSystem) args.push('--append-system-prompt', opts.appendSystem);
  if (opts.appendSystemFile) args.push('--append-system-prompt-file', opts.appendSystemFile);
  if (opts.strictMcp) args.push('--strict-mcp-config');
  return { bin: findClaude(), args, input: opts.prompt };
}

/** Claude reports its plan windows (five-hour session, seven-day) on every run; the desk shows the latest. */
export function providerLimits() {
  const v = kvGet('limits:claude');
  return { claude: v ? JSON.parse(v) : null };
}

/** A limit that is already hit, with when it lifts, or null. */
export function blockedBy(): string | null {
  const l = providerLimits().claude;
  if (!l || l.status !== 'rejected') return null;
  const until = l.resetsAt ? l.resetsAt * 1000 : 0;
  if (until && until < Date.now()) return null;
  return `Claude usage limit reached${until ? `; resets ${new Date(until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`;
}

const AUTH = /failed to authenticate|oauth|session expired|please run \/login|invalid api key|not logged in/i;
/** When a run last failed because Claude Code is signed out, or null. Cleared by the next run that works, or by the user. */
export const signedOut = (): string | null => kvGet('claude:signedout') || null;
export const clearSignedOut = () => kvSet('claude:signedout', '');

function onClaudeLine(msg: any, runId: number, route: AgentRoute, s: RunState, quiet = false) {
  if (msg.type === 'rate_limit_event' && msg.rate_limit_info) {
    const i = msg.rate_limit_info;
    kvSet('limits:claude', JSON.stringify({ at: new Date().toISOString(), status: i.status, type: i.rateLimitType, resetsAt: i.resetsAt, windows: i.unifiedWindows ?? null }));
  } else if (msg.type === 'system' && msg.subtype === 'init') {
    db.prepare('UPDATE runs SET model = ?, session_id = ? WHERE id = ?').run(msg.model ?? route.model, msg.session_id ?? null, runId);
  } else if (msg.type === 'assistant') {
    for (const block of msg.message?.content ?? []) {
      if (quiet) { if (block.type === 'tool_use') logEvent(runId, 'tool', block.name.replace(/^mcp__claude_ai_/, '').replace(/__/g, '.')); continue; }
      if (block.type === 'tool_use') logEvent(runId, 'tool', describeTool(block.name, block.input ?? {}));
      else if (block.type === 'text' && block.text?.trim()) logEvent(runId, 'text', block.text.trim());
    }
  } else if (msg.type === 'result') {
    s.text = msg.result ?? '';
    s.data = msg.structured_output;
    s.cost = msg.total_cost_usd;
    s.turns = msg.num_turns;
    if (msg.is_error || (msg.subtype && msg.subtype !== 'success')) {
      // An expired sign-in arrives as subtype "success" with the reason in the text.
      const auth = AUTH.test(s.text);
      s.error = s.error ?? (auth ? 'Claude Code is signed out: open a terminal, run `claude`, then /login' : msg.subtype && msg.subtype !== 'success' ? msg.subtype : s.text.slice(0, 200) || 'agent error');
      if (auth) kvSet('claude:signedout', new Date().toISOString());
    } else if (signedOut()) clearSignedOut();
  }
}

function runOnce<T>(opts: AgentOptions, route: AgentRoute): Promise<AgentResult<T>> {
  const { lastInsertRowid } = db
    .prepare('INSERT INTO runs (agent, job_id, model, owner_pid) VALUES (?, ?, ?, ?)')
    .run(opts.agent, opts.jobId ?? null, route.model, process.pid);
  const runId = Number(lastInsertRowid);
  const s: RunState = { text: '' };

  return new Promise((resolve) => {
    let finished = false;
    const finish = (code: number | null, stderr: string) => {
      if (finished) return;
      finished = true;
      if (code !== 0 && !s.error) s.error = stderr.trim().split('\n').slice(-3).join(' ') || `exit ${code}`;
      if (opts.schema && s.data === undefined && !s.error) {
        // Some runs answer in the final text instead of the structured field.
        try { s.data = JSON.parse(s.text.replace(/^```(json)?|```$/gm, '').trim()); } catch { s.error = 'no structured output'; }
      }
      const stopped = (db.prepare('SELECT status FROM runs WHERE id = ?').get(runId) as any)?.status === 'stopped';
      if (stopped) s.error = 'stopped from the desk';
      const ok = !s.error;
      if (s.error && !stopped) logEvent(runId, 'error', s.error);
      db.prepare(`UPDATE runs SET status = ?, ended_at = COALESCE(ended_at, datetime('now')),
          duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER),
          turns = ?, cost_usd = ?, summary = ?, error = ? WHERE id = ?`)
        .run(stopped ? 'stopped' : ok ? 'done' : 'failed', s.turns ?? null, s.cost ?? null, opts.quiet ? null : s.text.slice(0, 500) || null, s.error ?? null, runId);
      resolve({ runId, ok, text: s.text, data: s.data as T | undefined, costUsd: s.cost, error: s.error });
    };

    const flagged = opts.jobId ? postingFlag(opts.jobId) : null;
    if (flagged) { s.error = `not run: this posting ${flagged}. Open the role on the desk to read it and clear the flag.`; return finish(1, ''); }
    const blocked = blockedBy();
    if (blocked) { s.error = blocked; return finish(1, ''); }
    let child;
    try {
      const cmd = claudeCommand(opts, route);
      const env = { ...process.env, ...opts.env };
      const start = launcher(cmd.bin);
      child = spawn(start.file, [...start.prefix, ...cmd.args], { cwd: opts.cwd ?? ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      child.stdin.on('error', () => { /* the child exited before reading; close reports why */ });
      child.stdin.end(cmd.input);
    } catch (e: any) {
      s.error = e.message;
      return finish(1, '');
    }
    const proc = child;
    db.prepare('UPDATE runs SET pid = ? WHERE id = ?').run(proc.pid ?? null, runId);
    let stderr = '';
    const stop = (why: string) => { s.error = s.error ?? why; proc.kill('SIGTERM'); };
    const timer = setTimeout(() => stop(`timed out after ${Math.round((opts.timeoutMs ?? 15 * 60_000) / 1000)}s`), opts.timeoutMs ?? 15 * 60_000);

    createInterface({ input: proc.stdout }).on('line', (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { return; }
      onClaudeLine(msg, runId, route, s, opts.quiet);
    });
    proc.stderr.on('data', (chunk) => { stderr += chunk; });
    proc.on('error', (e) => { clearTimeout(timer); s.error = s.error ?? e.message; finish(1, stderr); });
    proc.on('close', (code) => { clearTimeout(timer); finish(code, stderr); });
  });
}

export function runAgent<T = unknown>(opts: AgentOptions): Promise<AgentResult<T>> {
  return runOnce<T>(opts, routeFor(opts));
}

/** Run tasks with bounded parallelism so a briefing doesn't blow through subscription limits. */
export async function pool<I, O>(items: I[], size: number, fn: (item: I) => Promise<O>): Promise<O[]> {
  const out: O[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

/** Log lines from deterministic (non-LLM) steps so they show up on the desk too. */
export function startRun(agent: string, jobId?: string) {
  const { lastInsertRowid } = db.prepare('INSERT INTO runs (agent, job_id, pid, owner_pid) VALUES (?, ?, ?, ?)').run(agent, jobId ?? null, process.pid, process.pid);
  const runId = Number(lastInsertRowid);
  return {
    runId,
    log: (text: string) => logEvent(runId, 'log', text),
    finish(summary: string, err?: string) {
      if (err) logEvent(runId, 'error', err);
      db.prepare(`UPDATE runs SET status = ?, ended_at = datetime('now'),
          duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER),
          summary = ?, error = ? WHERE id = ? AND status = 'running'`).run(err ? 'failed' : 'done', summary, err ?? null, runId);
    },
    /** Stopped and waiting for the user: shown as "Needs you" on the desk until they act or dismiss it. */
    needs(reason: string) {
      logEvent(runId, 'log', `Needs you: ${reason}`);
      db.prepare(`UPDATE runs SET status = 'needs-user', needs = ?, ended_at = datetime('now'),
          duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER) WHERE id = ?`).run(reason, runId);
    },
  };
}
