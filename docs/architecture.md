# Architecture

See [overview.md](overview.md) for terms. Data shapes are in [data-model.md](data-model.md); config keys in [config.md](config.md).

## Components

| Component | Path | Role |
|---|---|---|
| Desk | `desk/src/` (React 19, Vite 7) | Single-page UI with hash routes ([desk/src/App.tsx](../desk/src/App.tsx)). Built to `desk/dist/`. |
| API server | [os/server.ts](../os/server.ts) | Node `http` server: JSON routes, an SSE stream, read-only file serving, and the built desk |
| CLI | [os/cli.ts](../os/cli.ts) | Every pipeline and data command. The server and launchd both run work through it |
| Agent runner | [os/agent.ts](../os/agent.ts) | Spawns `claude -p` or `codex exec`, streams events into SQLite, enforces tool lists |
| Pipelines | `os/pipeline/` | scout, search, triage/score, tailor, intake, inbox, calendar, fastlane, company, rescreen, dedupe |
| Sources | `os/sources/` | Job-board adapters (ATS APIs, JobSpy via Python, keyed APIs, feeds, startup boards, agent scouts) |
| Engine bridge | `os/engine/` | Runs the engine's scripts and modes, parses its reports, mirrors its tracker |
| Store | [os/db.ts](../os/db.ts), [os/store.ts](../os/store.ts) | SQLite schema, migrations, status changes, queue helpers |
| Scheduler | [os/schedule.ts](../os/schedule.ts) | Optional macOS launchd jobs |
| Helpers | `os/extract_pdf.py`, `os/extract_docx.py`, `os/html_to_docx.py`, [os/render.ts](../os/render.ts) | Resume text extraction and rendering |

## Process model

- **One long-lived server process**: `npm run desk` → `node os/cli.ts serve` ([os/cli.ts:191-194](../os/cli.ts#L191-L194)).
  It listens on `0.0.0.0:4321` ([os/server.ts:744](../os/server.ts#L744)) and runs three timers: SSE tick every 1 s,
  `reap()` every 10 s, `syncFromTracker()` every 30 s ([os/server.ts:675-682](../os/server.ts#L675-L682)).
- **Pipelines run as detached child processes** of the CLI (`startPipeline`, [os/server.ts:77-86](../os/server.ts#L77-L86)),
  each in its own process group so Stop can kill the pipeline and every agent it started.
- **Each agent run is another child process** (`claude` or `codex`), recorded as a `runs` row with `pid` and `owner_pid`
  ([os/agent.ts:224-285](../os/agent.ts#L224-L285)).
- **Cross-process locks** use a `kv` row `lock:<name>` holding the owner PID, under `BEGIN IMMEDIATE`
  ([os/db.ts:171-181](../os/db.ts#L171-L181)).
- **Live updates**: the server tails `events`, `runs`, `queue` and `jobs` every second and pushes changes over
  `/api/stream` ([os/server.ts:422-445](../os/server.ts#L422-L445)), so runs started by launchd also appear live.
- **Crash recovery**: `reap()` puts jobs stuck in `evaluating`/`tailoring` for more than 2 minutes with no live run back to
  a resting status, and marks runs whose PID is gone as failed ([os/server.ts:228-243](../os/server.ts#L228-L243)).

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
([os/engine/index.ts](../os/engine/index.ts), [os/pipeline/tailor.ts:51-76](../os/pipeline/tailor.ts#L51-L76)).

## Agent routing

- `routeFor()` picks `agents.routes[role ?? agent]`, else `routes.default` ([os/agent.ts:73-83](../os/agent.ts#L73-L83)).
- A CLI `--model` override wins. Model names matching `haiku|sonnet|opus|fable|claude` go to Claude; anything else goes to Codex.
- A role whose tools include any `mcp__` connector tool (Gmail, Calendar) always runs on `routes.default`, because the
  connectors exist only in Claude.
- If a Codex run fails with a "provider down" error (usage limit, 429, 401, binary not found…), it is retried once on the
  route's `fallback` ([os/agent.ts:288-296](../os/agent.ts#L288-L296)).
- Before spawning, a run is refused if the last recorded rate-limit status for that provider is `rejected` and has not
  reset yet ([os/agent.ts:115-121](../os/agent.ts#L115-L121)). The server also refuses to start any pipeline while
  Claude is blocked ([os/server.ts:79-80](../os/server.ts#L79-L80)).
- Claude runs use `--permission-mode acceptEdits`, `--no-session-persistence`, an explicit `--allowedTools` list and the
  deny list ([os/agent.ts:87-106](../os/agent.ts#L87-L106)). Codex runs use `--ignore-user-config`, a read-only or
  workspace-write sandbox, and `approval_policy="never"` ([os/agent.ts:169-195](../os/agent.ts#L169-L195)).
- Engine agents run inside `engine/<submodule>/` with `--strict-mcp-config` (no MCP servers) and `ENGINE_TOOLS`
  ([os/engine/run.ts:30-43](../os/engine/run.ts#L30-L43)).

Default routes per role are listed in [config.md](config.md#agents).

## Storage

| Store | Path | Notes |
|---|---|---|
| SQLite | `data/jobs.db` (override with `JOBSOS_DB`) | WAL mode, `busy_timeout 5000`, foreign keys on ([os/db.ts:9](../os/db.ts#L9), [os/paths.ts](../os/paths.ts)) |
| Markdown tracker | `engine-data/data/applications.md` | The engine's tracker, mirrored both ways ([os/engine/sync.ts](../os/engine/sync.ts)) |
| Engine reports, CVs | `engine-data/reports/`, `engine-data/output/` | Served read-only at `/files/engine/` |
| Per-job files | `output/jobs/<job-id>/` | `jd.md`, `resume.*`, `review.json`, `application.json`… served at `/files/` |
| Candidate source | `context/`, `engine-data/` (subset) | See [data-model.md](data-model.md#files) |
| Settings | `config/search.json` (copied from `search.default.json` on first load) | [os/config.ts:71-75](../os/config.ts#L71-L75) |
| Backups | `data/backups/` (newest 10 of each kind) | [os/backup.ts](../os/backup.ts) |
| Logs | `data/logs/` (launchd only) | [os/schedule.ts](../os/schedule.ts) |

## Scheduling

`npm run schedule:install` writes five plists under `~/Library/LaunchAgents/` ([os/schedule.ts:14-21](../os/schedule.ts#L14-L21)):

| Label | Runs | When |
|---|---|---|
| `os.jobsearch.desk` | `serve` | KeepAlive |
| `os.jobsearch.briefing` | `briefing` | 07:00 daily |
| `os.jobsearch.scout` | `scout` with 11 sources (no `--score`) | every 4 h |
| `os.jobsearch.watch` | `watch` (inbox + due follow-ups) | every 30 min |
| `os.jobsearch.fastlane` | `fastlane` | every `fastlane.everyMinutes` (default 90) |

## Open decisions

1. **Server bind address.** The server always binds `0.0.0.0` ([os/server.ts:744](../os/server.ts#L744)). Should LAN access be opt-in?
2. **Which scorer is canonical.** Both the engine path and the legacy 0–100 scorer remain, switched by `engine.enabled`. Keep both or remove `score-legacy`?
3. **`fit_score` vs `score5`.** Evaluated jobs store both (`fit_score` is `score5 × 20`, see `search.default.json` thresholds comment); filters use `fit_score`. Which one should the desk rely on?
4. **Calendar has no on/off setting.** `inbox` has `inbox.enabled`; the calendar sync in the briefing has no matching toggle ([os/pipeline/calendar.ts](../os/pipeline/calendar.ts)).
5. **Fastlane default.** `fastlane.enabled` is `true` by default, so installing the schedule scores and evaluates (up to `evaluateFastlane`) without a click. Is that intended, given "nothing runs on its own" in CLAUDE.md?
6. **Codex routing.** All default routes are Claude; whether Codex stays supported is not recorded.
7. **Tests.** Choose a test runner (Node's built-in `node --test` needs no dependency) and decide whether `JOBSOS_DB` is the test-isolation mechanism ([os/paths.ts:11-12](../os/paths.ts#L11-L12)).
8. **Engine name removal.** How far the rename goes: user-facing text only, or skill names and paths too ([known-gaps.md](known-gaps.md) G-11).
