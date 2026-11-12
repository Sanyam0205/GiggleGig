# Configuration

Key names and **defaults** only. Values in a real `config/search.json` belong to the candidate and are not reproduced here.

| File | Tracked in git | Loaded by |
|---|---|---|
| `config/search.default.json` | yes | Copied to `config/search.json` when that file is missing ([os/config.ts:71-75](../os/config.ts#L71-L75)) |
| `config/search.json` | no (`.gitignore`) | `loadSearch()` on every use. Type: `SearchConfig` ([os/config.ts:27-63](../os/config.ts#L27-L63)) |
| `.env` | no | `process.loadEnvFile` at import of [os/paths.ts](../os/paths.ts) |
| `.env.example` | yes | Template copied to `.env` by `npm run setup` |
| `config/claude-settings.json` | yes | Not loaded by code. README says to merge it by hand into your own Claude Code settings |
| `.mcp.json` | yes | Claude Code; declares the Firecrawl MCP server |
| `.claude/settings.local.json` | no | Claude Code local settings |
| `.gitmodules` | yes | The engine submodule at `engine/<submodule>/` |

`loadSearch()` does no validation or merging with defaults: a key missing from `search.json` is `undefined` at run time.
Keys whose name starts with `_comment` are documentation only.

## `config/search.json` keys

| Key | Default | Used for |
|---|---|---|
| `queries` | `[]` | Search queries for every source; must be non-empty after intake |
| `titleInclude`, `titleExclude` | `[]`, `[]` | Prefilter on job titles ([os/pipeline/ingest.ts:75](../os/pipeline/ingest.ts#L75)); `titleInclude` must be non-empty after intake |
| `locations` | `[]` | Prefilter and preference rules; `locations[0]` is treated as the home location ([os/config.ts:91](../os/config.ts#L91)) |
| `remote.accept`, `remote.only` | `true`, `false` | `only` drops every role that is not remote and open to `locations` |
| `maxAgeDays` | `14` | Prefilter: drop older postings |
| `thresholds.skip`, `thresholds.apply` | `70`, `80` | 0–100 cut-offs (legacy scorer; "matched" counts on Sources) |
| `automation.tailor` | `"manual"` | `auto` lets briefing and fastlane tailor shortlisted roles without a click |
| `automation.autoTailorMin` | `85` | Minimum `fit_score` for auto-tailoring |
| `automation.reviseAfterReview` | (absent; treated as on) | One revision after reviewer findings ([os/engine/tailor.ts](../os/engine/tailor.ts)) |
| `alerts.enabled`, `alerts.minFit`, `alerts.server` | `false`, `80`, `"https://ntfy.sh"` | Phone alerts ([os/notify.ts](../os/notify.ts)) |
| `fastlane.enabled`, `everyMinutes`, `tier`, `hoursOld`, `queries`, `jsearchCalls` | `true`, `90`, `1`, `3`, `4`, `2` | Fast lane ([os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)); `everyMinutes` sets the launchd interval |
| `inbox.enabled`, `inbox.lookbackHours` | `false`, `6` | Gmail inbox watcher |
| `sources.ats` | `true` | Greenhouse/Lever/Ashby/Workable/SmartRecruiters boards for target companies |
| `sources.jobspy.{enabled, sites, locations, country, resultsPerQuery, hoursOld}` | `true`, `[linkedin, indeed, naukri, google, glassdoor]`, `[]`, `""`, `30`, `72` | JobSpy via Python ([os/sources/jobspy.ts](../os/sources/jobspy.ts)) |
| `sources.remoteok`, `remotive`, `hackernews` | `true` each | Public feeds |
| `sources.gmailAlerts.{enabled, lookbackDays}` | `false`, `2` | Gmail job-alert scout |
| `sources.webSearch.{enabled, maxQueries}` | `true`, `6` | Web-search scout agent |
| `sources.apis.{jsearch, adzuna, jooble}` | `true` each | Keyed APIs; each needs its `.env` key to actually run |
| `sources.apis.{places, jsearchPerRun, adzunaPerRun, jooblePerRun}` | `[]`, `4`, `10`, `10` | Per-run caps |
| `sources.startups.{enabled, boards, remoteCountry, wellfoundLocation, wellfoundRoles, rocketshipRoles, skills}` | `true`, 7 boards, `""`, `""`, `[software-engineer]`, `[software-engineer]`, `[]` | Startup and remote boards ([os/sources/startups.ts](../os/sources/startups.ts)) |
| `sources.firecrawl.{enabled, maxCalls, maxCompanies, platforms}` | `true`, `40`, `15`, 14 platform names | Firecrawl scout agent (needs the MCP server signed in) |
| `limits.{scoreBatchSize, maxScoredPerRun, maxTailoredPerRun, jsearchMonthly}` | `8`, `80`, `6`, `200` | Spend caps |
| `engine.{enabled, triageBatch, evaluatePerRun, evaluateFastlane, autoEvaluate}` | `true`, `8`, `6`, `3`, `false` | Engine path vs legacy scorer; evaluation limits |
| `agents.routes.<role>.{provider, model, effort?, fallback?}` | see below | Agent routing ([architecture.md](architecture.md#agent-routing)) |
| `preferences.{minAnnualSalary, currency, usdToInr, experience, exclude, notes}` | `0`, `"INR"`, `88`, `""`, `[]`, `[]` | Candidate rules injected into triage/evaluation prompts by `preferenceRules()` ([os/config.ts:88-99](../os/config.ts#L88-L99)) |
| `preferences.remotePreferred` | (not in defaults) | Declared in `SearchConfig`; read by `preferenceRules()` |

### Agents

Default routes in `config/search.default.json`. Every one is `provider: "claude"`:

| Model | Roles |
|---|---|
| `haiku` | `triage`, `scout:web`, `scout:company`, `scout:gmail`, `inbox:scan`, `calendar:scan`, `gmail-draft`, `scorer`, `evaluate:economy` |
| `sonnet` | `default`, `evaluate:standard`, `scout:firecrawl` |
| `opus` | `resume-tailor`, `interview-prep`, `evaluate:premium` |

A Codex route is written as `{ "provider": "codex", "model": "…", "effort": "…", "fallback": { "provider": "claude", "model": "…" } }`
(`AgentRoute`, [os/config.ts:19-25](../os/config.ts#L19-L25)).

### Desk-editable keys

`POST /api/settings` changes only `automation`, `sources.<key>.enabled` (or the boolean source flags), `sources.jobspy.sites`,
`alerts`, `fastlane` and `inbox` ([os/server.ts:642-658](../os/server.ts#L642-L658)). Everything else is edited by hand or by
`setup-context`.

## What intake keeps vs refreshes

From `.claude/skills/setup-context/SKILL.md` step 2. This is an instruction to the agent; code only checks that `queries`
and `titleInclude` end up non-empty ([os/pipeline/intake.ts:22](../os/pipeline/intake.ts#L22)).

| Refreshed from the resume | Kept |
|---|---|
| `queries`, `titleInclude`, `titleExclude`, `locations` | `preferences` |
| `sources.jobspy.locations`, `sources.jobspy.country` | `remote` (but see [known-gaps.md](known-gaps.md) G-08) |
| `sources.apis.places` | every `sources.*.enabled` |
| `sources.startups.remoteCountry`, `wellfoundLocation`, `wellfoundRoles`, `rocketshipRoles`, `skills` | other source toggles and service limits (`limits`, `engine`, `alerts`, `fastlane`, `inbox`, `agents`, `automation`) |

The skill also copies `preferences` into `engine-data/config/profile.yml` and `engine-data/modes/_brief.md`, and
`syncPortals()` regenerates `engine-data/portals.yml` from the new search settings and target companies
([os/engine/portals.ts](../os/engine/portals.ts)).

## `engine-data/config/` and `engine-data/portals.yml`

These are candidate files and were not opened for this doc. Known from code:

- `engine-data/config/profile.yml`: validated by the engine's `validate-profile.mjs` during intake; `spend_tier`
  (`economy` / `standard` / `premium`) picks the `evaluate:*` route ([os/engine/evaluate.ts:111](../os/engine/evaluate.ts#L111));
  `template` and `page_format` are named in the tailoring prompt. UNVERIFIED: the full key list (defined by the engine's templates).
- `engine-data/config/cv-facts.json`: evidence for `verify-cv-facts.mjs`. UNVERIFIED: its schema.
- `engine-data/portals.yml`: written by `syncPortals()` from `config/search.json` and target companies
  ([os/engine/portals.ts](../os/engine/portals.ts)). UNVERIFIED: which keys it writes.

## `.env`

All keys are optional ([.env.example](../.env.example)):

| Key | Effect |
|---|---|
| `JSEARCH_API_KEY` | Enables the JSearch source (free plan 200 requests/month; usage tracked in `kv` `quota:jsearch:<month>`) |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Enables Adzuna |
| `JOOBLE_API_KEY` | Enables Jooble |
| `NTFY_TOPIC` | Overrides the random alert topic |
| `DESK_PORT` | Port used when printing the LAN URL (the listen port comes from `serve --port`, default 4321) |
| `CLAUDE_BIN`, `CODEX_BIN`, `PYTHON_BIN` | Binary overrides ([os/paths.ts](../os/paths.ts)) |
| `JOBSOS_DB` | Not in `.env.example`; points the app at another SQLite file ([os/paths.ts:11-12](../os/paths.ts#L11-L12)) |

## `config/claude-settings.json`

An allow list (`Bash(node os/cli.ts:*)`, Gmail read+draft, Calendar read) and a deny list (Gmail send/modify, Calendar
writes) matching the lists in [os/agent.ts](../os/agent.ts). It does not apply to unattended runs, which pass their own flags.
See [security.md](security.md#tool-allow-and-deny-lists).
