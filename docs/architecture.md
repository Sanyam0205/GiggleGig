# Architecture

See [overview.md](overview.md) for terms. Data shapes are in [data-model.md](data-model.md); config keys in [config.md](config.md).

## Components

| Component | Path | Role |
|---|---|---|
| Desk | `desk/src/` (React 19, Vite 7) | Single-page UI with hash routes ([desk/src/App.tsx](../desk/src/App.tsx)). Built to `desk/dist/`. |
| API server | [os/server.ts](../os/server.ts) | Node `http` server: JSON routes, an SSE stream, read-only file serving, and the built desk |
| CLI | [os/cli.ts](../os/cli.ts) | Every pipeline and data command. The server and launchd both run work through it |
| Agent runner | [os/agent.ts](../os/agent.ts) | Spawns `claude -p`, streams events into SQLite, enforces tool lists |
| Request guards | [os/guard.ts](../os/guard.ts) | Host-header allowlist, inside-folder check, job-id check |
| Assisted fill | [os/fill/](../os/fill/) | Field classification (`fields.ts`) and the Playwright driver (`fill.ts`) for the desk's "Prepare application" |
| Email slips | [os/drafts.ts](../os/drafts.ts) | Prepares an email slip's text, a Gmail compose link and download links; finds apply-by-email addresses. Never talks to Gmail |
| Tests | `test/`, [vitest.config.ts](../vitest.config.ts) | Vitest; every file runs on a temporary data root |
| Pipelines | `os/pipeline/` | scout, search, triage/score, tailor, intake, inbox, calendar, fastlane, company, rescreen, dedupe |
| Sources | `os/sources/` | Job-board adapters (ATS APIs, JobSpy via Python, keyed APIs, feeds, startup boards, agent scouts, rendered career pages, Firecrawl search API). `polite.ts` holds the public-URL, robots.txt and pacing rules. Each source runs in its own `guard()` in [os/pipeline/scout.ts](../os/pipeline/scout.ts), so one failing never stops a scan |
| Engine bridge | `os/engine/` | Runs the engine's scripts and modes, parses its reports, mirrors its tracker |
| Store | [os/db.ts](../os/db.ts), [os/store.ts](../os/store.ts) | SQLite schema, migrations, status changes, queue helpers |
| Scheduler | [os/schedule.ts](../os/schedule.ts) | Optional jobs through launchd (macOS) or Task Scheduler (Windows) |
| Platform | [os/platform.ts](../os/platform.ts), [os/doctor.ts](../os/doctor.ts) | OS differences in one place; readiness checks |
| Helpers | `os/extract_pdf.py`, `os/extract_docx.py`, `os/html_to_docx.py`, [os/render.ts](../os/render.ts) | Resume text extraction and rendering |

## Process model

- **One long-lived server process**: `npm run desk` → `node os/cli.ts serve` ([os/cli.ts](../os/cli.ts)).
  It listens on `127.0.0.1:4321`, or on all interfaces when LAN access is on (`desk.lan` / `serve --lan`), and runs three timers: SSE tick every 1 s,
  `reap()` every 10 s, `syncFromTracker()` every 30 s ([os/server.ts](../os/server.ts)).
- **Pipelines run as detached child processes** of the CLI (`startPipeline`, [os/server.ts](../os/server.ts)),
  each in its own process group so Stop can kill the pipeline and every agent it started.
- **Each agent run is another child process** (`claude`), recorded as a `runs` row with `pid` and `owner_pid`
  ([os/agent.ts](../os/agent.ts)).
- **Cross-process locks** use a `kv` row `lock:<name>` holding the owner PID, under `BEGIN IMMEDIATE`
  ([os/db.ts](../os/db.ts)).
- **Live updates**: the server tails `events`, `runs`, `queue` and `jobs` every second and pushes changes over
  `/api/stream` ([os/server.ts](../os/server.ts)), so runs started by launchd also appear live.
- **Crash recovery**: `reap()` puts jobs stuck in `evaluating`/`tailoring` for more than 2 minutes with no live run back to
  a resting status, and marks runs whose PID is gone as failed ([os/server.ts](../os/server.ts)).

## Data flow

```
sources (os/sources/*) ──► ingest + prefilter (os/pipeline/ingest.ts) ──► jobs: sourced | filtered
            │
            ▼
triage (os/engine/triage.ts) ──► PASS stays sourced · FAIL/SKIP → skipped
            │  user picks roles on Review (or engine.autoEvaluate)
            ▼
evaluate (os/engine/evaluate.ts) ──► engine report → shortlisted | needs-referral | skipped
            │  user presses Tailor
            ▼
tailor (os/engine/tailor.ts) ──► CV PDF + 3 reviewer agents ──► queue 'application' slip, job → awaiting-approval
            │  user approves / marks done on the desk
            ▼
approved → applied ──► tracker mirror (os/engine/sync.ts) ──► inbox/calendar move to interviewing/offer/rejected
```

`search()` runs scouting and triage together, triaging every 90 s while scouts are still running
([os/pipeline/search.ts](../os/pipeline/search.ts)). With `engine.enabled: false` the older 0–100 scorer
([os/pipeline/score.ts](../os/pipeline/score.ts)) and the `resume-tailor` skill path are used instead
([os/engine/index.ts](../os/engine/index.ts), [os/pipeline/tailor.ts](../os/pipeline/tailor.ts)).

## Agent routing

Claude Code is the only agent CLI ([D6](decisions.md)). Codex support was removed on 2026-11-12.

- `routeFor()` returns the model for a run: an explicit `--model`, then `agents.routes[role ?? agent]` from
  `config/search.json`, then the built-in default for that role from `config/search.default.json`, then `routes.default`
  ([os/agent.ts](../os/agent.ts) `routeFor`). A settings file written before a role existed therefore still gets that role's cheap default.
- Before spawning, a run is refused if Claude's last recorded rate-limit status is `rejected` and has not reset
  (`blockedBy()`). The server also refuses to start a pipeline in that state (`startPipeline` in [os/server.ts](../os/server.ts)).
- Every run uses `--permission-mode acceptEdits`, `--no-session-persistence`, an explicit `--allowedTools` list and
  the deny list (`claudeCommand` in [os/agent.ts](../os/agent.ts)).
- Engine agents run inside `engine/<submodule>/` with `--strict-mcp-config` (no MCP servers) and `ENGINE_TOOLS`
  ([os/engine/run.ts](../os/engine/run.ts)); their system prompt names `playbook/agent-rules.md` by absolute path.
- Skill runs are told to follow `playbook/agent-rules.md` (`AGENT_RULES` in [os/pipeline/tailor.ts](../os/pipeline/tailor.ts)); CLAUDE.md imports the same file.

Default models per role are listed in [config.md](config.md#agents).

## Storage

| Store | Path | Notes |
|---|---|---|
| Data root | The repository, or `GIGGLEGIG_DATA_ROOT` | `data/`, `context/`, `engine-data/`, `output/` and `config/search.json` all live under it ([os/paths.ts](../os/paths.ts)); tests always redirect it |
| SQLite | `data/jobs.db` (override with `JOBSOS_DB`) | WAL mode, `busy_timeout 5000`, foreign keys on ([os/db.ts](../os/db.ts), [os/paths.ts](../os/paths.ts)) |
| Markdown tracker | `engine-data/data/applications.md` | The engine's tracker, mirrored both ways ([os/engine/sync.ts](../os/engine/sync.ts)) |
| Engine reports, CVs | `engine-data/reports/`, `engine-data/output/` | Served read-only at `/files/engine/` |
| Per-job files | `output/jobs/<job-id>/` | `jd.md`, `resume.*`, `review.json`, `application.json`… served at `/files/` |
| Candidate source | `context/`, `engine-data/` (subset) | See [data-model.md](data-model.md#files) |
| Settings | `config/search.json` (copied from `search.default.json` on first load) | [os/config.ts](../os/config.ts) |
| Backups | `data/backups/` (newest 10 of each kind) | [os/backup.ts](../os/backup.ts) |
| Logs | `data/logs/` (scheduled jobs only) | [os/schedule.ts](../os/schedule.ts) |

## Scheduling

`npm run schedule:install` installs the same five jobs through the system scheduler ([os/schedule.ts](../os/schedule.ts)):
launchd plists under `~/Library/LaunchAgents/` on macOS, Task Scheduler tasks under the `GiggleGig` folder on Windows
(each runs a small `.cmd` in `data/schedule/`), and nothing on other systems.

| Label | Runs | When |
|---|---|---|
| `os.jobsearch.desk` | `serve` | Always (launchd KeepAlive; Windows: at logon, restart on failure) |
| `os.jobsearch.briefing` | `briefing` | 07:00 daily |
| `os.jobsearch.scout` | `scout` with 11 sources (no `--score`) | every 4 h |
| `os.jobsearch.watch` | `watch` (inbox + due follow-ups) | every 30 min |
| `os.jobsearch.fastlane` | `fastlane` | every `fastlane.everyMinutes` (default 90); does nothing unless `fastlane.enabled` (default `false`) |

Every job except the desk server runs with `GIGGLEGIG_SCHEDULED=1` (`jobEnv`). The fast lane runs the steps switched on in
`fastlane.steps` ([os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)); none of them touches an outside account.

## Platform support

Everything OS-specific is in [os/platform.ts](../os/platform.ts): finding programs on PATH without `which`, unwrapping
Windows `.cmd` shims to `node <script>` (no shell is ever used), killing a process tree by PID (`taskkill /PID … /T /F`
on Windows, the process group on Unix), `tar` by full path on Windows, venv and browser locations, URL-safe paths and
retries for briefly locked files. `npm run doctor` ([os/doctor.ts](../os/doctor.ts)) reports what is missing.
Native Windows needs Node 23.6+ and Git for Windows (agent permission rules are written for Bash).

## Open decisions

Only undecided items are listed here. Every decided item, with its reason and source, is in [decisions.md](decisions.md).

3. **`fit_score` vs `score5`.** OPEN. Evaluated jobs store both (`fit_score` is `score5 × 20`); filters use `fit_score`. Which one should the desk rely on?
