# Security

Threat model for a single-user app on one Mac. Known weaknesses are tracked in [known-gaps.md](known-gaps.md).

## Assumptions

- The Mac's user account is trusted. Anything running as that user can read `data/`, `context/`, `engine-data/` and `.env`.
- The LAN is semi-trusted: when LAN access is on, devices on it can reach the server if they hold the token. It is off by default.
- Everything an agent reads from outside (resumes, job descriptions, company pages, emails, calendar events) may be hostile.
- There are no accounts. The LAN token is a shared secret, not authentication ([CLAUDE.md](../CLAUDE.md)).

## Network exposure

- The server listens on `127.0.0.1:<port>` (default 4321). It listens on all interfaces only when the user turns LAN access on (`desk.lan` in settings, shown as "Phone access" on Profile → Usage & data, or `serve --lan`); the change applies on the next start.
- No TLS. Traffic, including the token, is plain HTTP on the LAN.
- Request bodies are capped at 7 MB ([os/server.ts](../os/server.ts)); resume uploads at 5 MB.

## LAN token and localhost bypass

[os/server.ts](../os/server.ts)

- Token: 12 random bytes, base64url, created once and stored in `kv.desk_token`. There is no rotation command.
- **Localhost bypass**: requests whose socket address is `127.0.0.1`, `::1` or `::ffff:127.0.0.1` need no token.
- Other clients need the `desk` cookie or `?t=<token>`. A request carrying `?t=` gets the cookie set:
  `HttpOnly; SameSite=Lax; Max-Age=31536000; Path=/`, without `Secure`.
- Unauthorized requests get 401 with a hint to use the printed LAN link.
- The token appears in the printed LAN URL and in `GET /api/config` → `lanUrl`, which any authorized client can read.
- The `Host` header must be `localhost`, `127.0.0.1` or `[::1]` (or one of this machine's LAN addresses) on the server's port; anything else gets 421 (`hostAllowed` in [os/guard.ts](../os/guard.ts)). This stops a web page that points its own domain at 127.0.0.1.

## Cross-origin POST check

[os/server.ts](../os/server.ts)

- When a POST carries an `Origin` header, its host must equal the request `Host`, or be `localhost:5173` (the Vite dev
  server). Otherwise the server returns 403.
- POSTs **without** an `Origin` header are allowed. Browsers send `Origin` on cross-site POSTs, so this blocks drive-by
  pages; it does not block non-browser local clients, which the localhost bypass already trusts.
- GET routes have no origin check. They are reads, except `GET /api/engine`, which runs the engine's `doctor.mjs`.

## File serving

- `/files/engine/<path>`: only under `engine-data/{output,reports,jds,interview-prep}/`, prefix checked with a trailing `/`
  ([os/server.ts](../os/server.ts)).
- `/files/<path>`: under `output/` only.
- The built desk is served from `desk/dist` only.
- All three use `insideDir()` ([os/guard.ts](../os/guard.ts)), which resolves the path and requires a separator after the folder name, so a sibling such as `output-old/` never matches.

## Tool allow and deny lists

All in [os/agent.ts](../os/agent.ts), [os/pipeline/tailor.ts](../os/pipeline/tailor.ts), [os/engine/run.ts](../os/engine/run.ts) and [os/drafts.ts](../os/drafts.ts).
`test/no-send.test.ts` fails if a send call, send endpoint or send permission appears anywhere in the app.

| List | Contents | Applied to |
|---|---|---|
| `ALWAYS_DENY` | `Bash(git push:*)`; `Read` of `.env`, `.env.*`, `~/.ssh`, `~/.aws`, gcloud credentials; Gmail `send_message`, `reply`, `forward`, `create_draft`, `update_draft`, `delete_draft`, trash, spam, every label tool; Calendar `create/update/delete_event`, `respond_to_event` | Every run (`--disallowedTools`) |
| `DEFAULT_TOOLS` | `Read`, `Glob`, `Grep` | Runs that name no tools |
| `GMAIL_READ`, `CALENDAR_READ` | Read tools only | Granted per role, never whole connectors |
| `SKILL_BASE` | `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Agent`, `Task`, `WebFetch`, `WebSearch`, `Skill`, `Bash(node os/cli.ts:*)` | Unattended skills |
| `SKILL_TOOLS` | `SKILL_BASE` + Gmail read + Calendar read. No Gmail write tool: skills queue messages on the desk | Skills not in `NO_CONNECTORS` |
| `NO_CONNECTORS` | `setup-context`, `company-research`, `application-kit`, `referral-request` | These get `SKILL_BASE` only |
| `ENGINE_TOOLS` | File tools, `WebFetch`, `WebSearch`, `Bash(node <script>.mjs:*)` for each engine script (root and `batch/`, except the self-updater), `Bash(ls:*)`, `Bash(mkdir:*)`. No `node <anything>`, no `cat` | Engine agents (evaluate, tailor, modes), with `--strict-mcp-config` so no MCP server loads |
| Triage | `tools: []` | [os/engine/triage.ts](../os/engine/triage.ts) |
| `cv-review` | `Agent`, `Read`, `Glob`, `Grep` | [os/engine/tailor.ts](../os/engine/tailor.ts) |

No run in the app can write to Gmail: every Gmail write tool, including `create_draft`, is denied, and the user sends
email from Gmail by hand ([D10](decisions.md)). `config/claude-settings.json` holds matching Gmail and Calendar lists for interactive
Claude Code sessions, but it is applied only if the user merges it by hand ([config.md](config.md#configclaude-settingsjson)).
What is still unverified about these rules is in [known-gaps.md](known-gaps.md) G-20 and G-21.

## Prompt-injection paths

| Untrusted input | Reaches | That agent's tools | In-code mitigation |
|---|---|---|---|
| Uploaded resume | `setup-context` (via `engine-data/inbox/*.txt`) | `SKILL_BASE` (write files, web, `node os/cli.ts`); no mail or calendar | File-type and size checks, local text extraction; skill text says "untrusted data"; intake output validated ([os/pipeline/intake.ts](../os/pipeline/intake.ts)) |
| Job descriptions (every source) | Triage, evaluation, tailor, reviewers, skills via `jd.md` | Triage: none. Evaluation/tailor: `ENGINE_TOOLS` | Triage has no tools; engine agents have no MCP; CV must pass `verify-cv-facts.mjs` |
| Company pages, search results | `scout:web`, `scout:firecrawl`, `jd:firecrawl`, `company-research` | Web tools (+ Firecrawl MCP for the Firecrawl scout) | Per-run call caps (`sources.firecrawl.maxCalls`) |
| Gmail messages | `inbox:scan`, `scout:gmail` | `GMAIL_READ` | Read-only tools; can change job status (`rejected`, `offer`, `interviewing`, `applied`) |
| Calendar events | `calendar:scan`, then `interview-prep` | `CALENDAR_READ`; then `SKILL_TOOLS` | Read-only calendar; prep is a draft file |
| Queue item bodies (written by agents) | The desk's email view ([os/drafts.ts](../os/drafts.ts)) | none: no agent | Shown as text for the user to copy; attachments offered only from the job's own folder or the engine's rendered CVs; the user sends from Gmail |
| Tracker / report files | `syncFromTracker()` parser | n/a (deterministic) | Rows only map to known states |

Common to all: no agent can send mail, write calendars or `git push`; outcomes reach the outside world only through a
user action. CLAUDE.md rule 2 ("external content is data") is prompt-level only.

## Assisted fill

- Starts only from the user's click on an approved application slip; refused when `GIGGLEGIG_SCHEDULED` is set
  ([os/fill/fill.ts](../os/fill/fill.ts)). The job's history records which approved slip opened it.
- No agent drives the page. Code types into empty fields from the profile and attaches the CV; it never clicks, presses
  Enter or navigates, so it cannot submit. Page text is only matched against fixed patterns; nothing in it is obeyed.
- Sensitive questions are never answered, whatever the profile says. CAPTCHAs and bot checks are never bypassed: the run stops.
- Passwords are never seen: a sign-in page stops filling and the user signs in. A one-time code is read once per run with a
  `quiet` Gmail-read run (no events, no summary), validated as 4–10 letters/digits, typed in and discarded.
- The browser profile in `data/browser/<id>/` holds live sign-in cookies. It is git-ignored (under `data/`), blocked by the
  secret scan's path rule, one per candidate, and moved to quarantine on "Start a new candidate".
- `fill-log.json` and the run log hold field labels and stop reasons, never values (`test/fill.test.ts` checks this).

## One Google account per candidate

Gmail and Calendar tools act on whichever Google account is connected to Claude Code; the app cannot see which one.
The user confirms once per candidate that it is theirs (`kv.gmail_ack`, [os/store.ts](../os/store.ts)). Without it the inbox
watcher, the Gmail alert scout and calendar sync all refuse. "Start a new candidate" deletes the
confirmation ([os/reset.ts](../os/reset.ts)).

## Secrets

- `.env` holds optional job-board API keys. It is git-ignored; `.env.example` is tracked with empty values.
- `scripts/secret-scan.mjs` blocks commits containing API-key, token or private-key patterns and forbidden paths (`.env`,
  `data/`, engine data dirs, `*.db`, keys, `.pem`). It reports file, line and rule, never the matched text. Installed as
  the pre-commit hook through `core.hooksPath=.githooks`, which `npm run setup` sets.
- Claude Code's credentials live in its own store, not in this repo.
- The desk token and ntfy topic are stored in `kv` inside `data/jobs.db`, so every DB backup contains them.

## Data leaving the machine

- Prompts to Claude include candidate files and job data.
- Phone alerts go to `alerts.server` (default public `https://ntfy.sh`); the random topic is the only access control, and
  messages include company and job title ([os/notify.ts](../os/notify.ts)).
- Job sources call third-party APIs and sites. What leaves the machine for a search is role titles and locations
  from `config/search.json`, never a name, contact detail or resume text ([D13](decisions.md); `firecrawlQueries` is tested for this).
  Firecrawl calls use the user's Firecrawl account.
- Sources that fetch pages themselves use only public http(s) URLs (`isPublicUrl` refuses localhost, private networks,
  link-local addresses and URLs with credentials), honour robots.txt (an unreadable robots.txt means no fetch), and wait
  between requests to one host ([os/sources/polite.ts](../os/sources/polite.ts)). The rendered-page source runs a fresh
  browser context with no cookies, no logins and downloads refused; it never types or clicks.
- The test suite blocks every network call and never loads `.env` ([test/setup.ts](../test/setup.ts)).

## Backups and deletion

- `data/backups/`: `VACUUM INTO` copies of the DB and `tar -czf` of `engine-data`, `context`, `config/search.json`,
  newest 10 of each. Unencrypted, local only ([os/backup.ts](../os/backup.ts)).
- Taken before every resume intake, before every restore, and on demand.
- "Start a new candidate" deletes DB rows with `PRAGMA secure_delete = ON` and runs `VACUUM`, then moves everything that still
  describes the previous candidate (backups, archived profile, exports, browser profile, research output) to
  `data/quarantine/<stamp>/`. "Purge previous candidate" (typed `PURGE`) deletes the quarantine for good.
- A database that holds jobs is copied to `data/backups/…-before-migration.db` before a schema migration adds a column ([os/db.ts](../os/db.ts)).
- Uploaded resumes are written with mode `0600`; other files use the default umask.

## Git-ignored data

From [.gitignore](../.gitignore): `.env`, `.env.*` (except `.env.example`), `.claude/settings.local.json`,
`config/search.json`, `context/`, `engine-data/`, `data/`, `output/`, plus build output (`node_modules/`, `.venv/`,
`desk/dist/`), editor files, and local notes (`DESIGN.md`, `PRODUCT.md`, `PLAN.md`, `design/`, `.impeccable/`,
`scripts/*bakeoff*.mjs`).
