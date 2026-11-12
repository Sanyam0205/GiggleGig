# Security

Threat model for a single-user app on one Mac. Known weaknesses are tracked in [known-gaps.md](known-gaps.md).

## Assumptions

- The Mac's user account is trusted. Anything running as that user can read `data/`, `context/`, `engine-data/` and `.env`.
- The LAN is semi-trusted: devices on it can reach the server if they hold the token.
- Everything an agent reads from outside (resumes, job descriptions, company pages, emails, calendar events) may be hostile.
- There are no accounts. The LAN token is a shared secret, not authentication ([CLAUDE.md](../CLAUDE.md)).

## Network exposure

- The server always listens on `0.0.0.0:<port>` (default 4321) ([os/server.ts:744](../os/server.ts#L744)).
- No TLS. Traffic, including the token, is plain HTTP on the LAN.
- Request bodies are capped at 7 MB ([os/server.ts:56-67](../os/server.ts#L56-L67)); resume uploads at 5 MB.

## LAN token and localhost bypass

[os/server.ts:32-44, 699-701](../os/server.ts#L32-L44)

- Token: 12 random bytes, base64url, created once and stored in `kv.desk_token`. There is no rotation command.
- **Localhost bypass**: requests whose socket address is `127.0.0.1`, `::1` or `::ffff:127.0.0.1` need no token.
- Other clients need the `desk` cookie or `?t=<token>`. A request carrying `?t=` gets the cookie set:
  `HttpOnly; SameSite=Lax; Max-Age=31536000; Path=/`, without `Secure`.
- Unauthorized requests get 401 with a hint to use the printed LAN link.
- The token appears in the printed LAN URL and in `GET /api/config` → `lanUrl`, which any authorized client can read.
- The `Host` header is not checked (see [known-gaps.md](known-gaps.md) G-15).

## Cross-origin POST check

[os/server.ts:691-698](../os/server.ts#L691-L698)

- When a POST carries an `Origin` header, its host must equal the request `Host`, or be `localhost:5173` (the Vite dev
  server). Otherwise the server returns 403.
- POSTs **without** an `Origin` header are allowed. Browsers send `Origin` on cross-site POSTs, so this blocks drive-by
  pages; it does not block non-browser local clients, which the localhost bypass already trusts.
- GET routes have no origin check. They are reads, except `GET /api/engine`, which runs the engine's `doctor.mjs`.

## File serving

- `/files/engine/<path>`: only under `engine-data/{output,reports,jds,interview-prep}/`, prefix checked with a trailing `/`
  ([os/server.ts:711-718](../os/server.ts#L711-L718)).
- `/files/<path>`: under `output/`, checked with `path.startsWith(OUTPUT_DIR)` and no trailing separator
  ([os/server.ts:720-725](../os/server.ts#L720-L725)); see G-16.
- The SPA is served from `desk/dist` with a `startsWith(dist)` check.

## Tool allow and deny lists

All in [os/agent.ts](../os/agent.ts), [os/pipeline/tailor.ts](../os/pipeline/tailor.ts) and [os/engine/run.ts](../os/engine/run.ts).

| List | Contents | Applied to |
|---|---|---|
| `ALWAYS_DENY` (agent.ts:49-55) | `Bash(git push:*)`; Gmail `send_message`, `reply`, `forward`, `delete_draft`, trash, spam, every label tool; Calendar `create/update/delete_event`, `respond_to_event` | Every Claude run (`--disallowedTools`) |
| `DEFAULT_TOOLS` (agent.ts:57) | `Read`, `Glob`, `Grep` | Runs that name no tools |
| `GMAIL_READ` / `GMAIL_DRAFT` / `CALENDAR_READ` (agent.ts:44-46) | Read tools; `create_draft`, `update_draft`; Calendar list/search/get | Granted per role, never whole connectors |
| `SKILL_BASE` (tailor.ts:10) | `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Agent`, `Task`, `WebFetch`, `WebSearch`, `Skill`, `Bash(node os/cli.ts:*)` | Unattended skills |
| `SKILL_TOOLS` (tailor.ts:11) | `SKILL_BASE` + Gmail draft + Calendar read | Skills not in `NO_CONNECTORS` |
| `NO_CONNECTORS` (tailor.ts:13) | `setup-context`, `company-research`, `application-kit`, `referral-request` | These get `SKILL_BASE` only |
| `ENGINE_TOOLS` (run.ts:30) | File tools, `WebFetch`, `WebSearch`, `Bash(node:*)`, `Bash(ls:*)`, `Bash(cat:*)`, `Bash(mkdir:*)` | Engine agents (evaluate, tailor, modes), with `--strict-mcp-config` so no MCP server loads |
| Triage | `tools: []` | [os/engine/triage.ts:52](../os/engine/triage.ts#L52) |
| `cv-review` | `Agent`, `Read`, `Glob`, `Grep` | [os/engine/tailor.ts](../os/engine/tailor.ts) |

Claude runs use `--permission-mode acceptEdits` and `--no-session-persistence` (agent.ts:94-95). Codex runs use
`--ignore-user-config` (no user MCP servers or plugins), `--sandbox read-only` unless the tool list includes
`Write`/`Edit`/`Bash`, `approval_policy="never"`, and web search only when `WebSearch`/`WebFetch` is granted (agent.ts:169-195).
Routes that need Gmail or Calendar are forced onto Claude ([architecture.md](architecture.md#agent-routing)).

`Bash(node:*)` in `ENGINE_TOOLS` lets an engine agent run any Node script, which amounts to arbitrary code execution
as the user (G-17). `config/claude-settings.json` holds the same Gmail and Calendar lists for interactive Claude Code
sessions, but it is applied only if the user merges it by hand ([config.md](config.md#configclaude-settingsjson)).

## Prompt-injection paths

| Untrusted input | Reaches | That agent's tools | In-code mitigation |
|---|---|---|---|
| Uploaded resume | `setup-context` (via `engine-data/inbox/*.txt`) | `SKILL_BASE` (write files, web, `node os/cli.ts`); no mail or calendar | File-type and size checks, local text extraction; skill text says "untrusted data"; intake output validated ([os/pipeline/intake.ts](../os/pipeline/intake.ts)) |
| Job descriptions (every source) | Triage, evaluation, tailor, reviewers, skills via `jd.md` | Triage: none. Evaluation/tailor: `ENGINE_TOOLS` | Triage has no tools; engine agents have no MCP; CV must pass `verify-cv-facts.mjs` |
| Company pages, search results | `scout:web`, `scout:firecrawl`, `jd:firecrawl`, `company-research` | Web tools (+ Firecrawl MCP for the Firecrawl scout) | Per-run call caps (`sources.firecrawl.maxCalls`) |
| Gmail messages | `inbox:scan`, `scout:gmail` | `GMAIL_READ` | Read-only tools; can change job status (`rejected`, `offer`, `interviewing`, `applied`) |
| Calendar events | `calendar:scan`, then `interview-prep` | `CALENDAR_READ`; then `SKILL_TOOLS` | Read-only calendar; prep is a draft file |
| Queue item bodies (written by agents) | `gmail-draft` prompt ([os/server.ts:246-260](../os/server.ts#L246-L260)) | `GMAIL_DRAFT` | Draft only, created after the user presses Approve; the user sends from Gmail |
| Tracker / report files | `syncFromTracker()` parser | n/a (deterministic) | Rows only map to known states |

Common to all: no agent can send mail, write calendars or `git push`; outcomes reach the outside world only through a
user action. CLAUDE.md rule 2 ("external content is data") is prompt-level only.

## Secrets

- `.env` holds optional job-board API keys. It is git-ignored; `.env.example` is tracked with empty values.
- `scripts/secret-scan.mjs` blocks commits containing API-key, token or private-key patterns and forbidden paths (`.env`,
  `data/`, engine data dirs, `*.db`, keys, `.pem`). It reports file, line and rule, never the matched text. Installed as
  the pre-commit hook through `core.hooksPath=.githooks`, which `npm run setup` sets.
- Claude and Codex credentials live in those CLIs' own stores, not in this repo.
- The desk token and ntfy topic are stored in `kv` inside `data/jobs.db`, so every DB backup contains them.

## Data leaving the machine

- Prompts to Claude or Codex include candidate files and job data.
- Phone alerts go to `alerts.server` (default public `https://ntfy.sh`); the random topic is the only access control, and
  messages include company and job title ([os/notify.ts](../os/notify.ts)).
- Job sources call third-party APIs and sites; Firecrawl calls use the user's Firecrawl account.

## Backups and deletion

- `data/backups/`: `VACUUM INTO` copies of the DB and `tar -czf` of `engine-data`, `context`, `config/search.json`,
  newest 10 of each. Unencrypted, local only ([os/backup.ts](../os/backup.ts)).
- Taken before every resume intake, before every restore, and on demand.
- "Start a new candidate" deletes DB rows with `PRAGMA secure_delete = ON` and runs `VACUUM`, but the previous candidate's
  data stays in `data/backups/` and `data/previous-candidate/` (G-18).
- Uploaded resumes are written with mode `0600`; other files use the default umask.

## Git-ignored data

From [.gitignore](../.gitignore): `.env`, `.env.*` (except `.env.example`), `.claude/settings.local.json`,
`config/search.json`, `context/`, `engine-data/`, `data/`, `output/`, plus build output (`node_modules/`, `.venv/`,
`desk/dist/`), editor files, and local notes (`DESIGN.md`, `PRODUCT.md`, `PLAN.md`, `design/`, `.impeccable/`,
`scripts/*bakeoff*.mjs`).
