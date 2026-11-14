# Configuration

Key names and **defaults** only. Values in a real `config/search.json` belong to the candidate and are not reproduced here.

| File | Tracked in git | Loaded by |
|---|---|---|
| `config/search.default.json` | yes | Copied to `config/search.json` when that file is missing ([os/config.ts](../os/config.ts)) |
| `config/search.json` | no (`.gitignore`) | `loadSearch()` on every use. Type: `SearchConfig` ([os/config.ts](../os/config.ts)) |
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
| `titleInclude`, `titleExclude` | `[]`, `[]` | Prefilter on job titles ([os/pipeline/ingest.ts](../os/pipeline/ingest.ts)); `titleInclude` must be non-empty after intake |
| `locations` | `[]` | Prefilter and preference rules; `locations[0]` is treated as the home location ([os/config.ts](../os/config.ts)) |
| `remote.accept`, `remote.only` | `true`, `false` | `only` drops every role that is not remote and open to `locations` |
| `maxAgeDays` | `14` | Prefilter: drop older postings |
| `thresholds.skip`, `thresholds.apply` | `70`, `80` | 0–100 cut-offs (legacy scorer; "matched" counts on Sources) |
| `automation.tailor` | `"manual"` | `auto` lets briefing and fastlane tailor shortlisted roles without a click |
| `automation.autoTailorMin` | `85` | Minimum `fit_score` for auto-tailoring |
| `automation.reviseAfterReview` | (absent; treated as on) | One revision after reviewer findings ([os/engine/tailor.ts](../os/engine/tailor.ts)) |
| `alerts.enabled`, `alerts.minFit`, `alerts.server` | `false`, `80`, `"https://ntfy.sh"` | Phone alerts ([os/notify.ts](../os/notify.ts)) |
| `fastlane.enabled`, `everyMinutes`, `tier`, `hoursOld`, `queries`, `jsearchCalls`, `maxPerStep` | `false`, `90`, `1`, `3`, `4`, `2`, `2` | Fast lane ([os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)); `everyMinutes` sets the launchd interval |
| `fastlane.steps.{search, triage, rescreen, evaluate, tailor, applicationKit, emailApplication}` | `true`, `true`, then `false` for the rest | What each fast-lane run does; switches on Profile → Sources & alerts. None touches an outside account |
| `inbox.enabled`, `inbox.lookbackHours` | `false`, `6` | Gmail inbox watcher |
| `calendar.enabled` | `false` | Google Calendar sync and interview prep for the next 48 h |
| `desk.lan` | `false` | Let other devices on the network open the desk with the token link; applies on the next start |
| `sources.ats` | `true` | Greenhouse/Lever/Ashby/Workable/SmartRecruiters boards for target companies |
| `sources.jobspy.{enabled, sites, locations, country, resultsPerQuery, hoursOld}` | `true`, `[linkedin, indeed, google, glassdoor]`, `[]`, `""`, `30`, `72` | JobSpy via Python ([os/sources/jobspy.ts](../os/sources/jobspy.ts)) |
| `sources.remoteok`, `remotive`, `hackernews` | `true` each | Public feeds |
| `sources.gmailAlerts.{enabled, lookbackDays, senders}` | `false`, `2`, `[]` | Gmail job-alert scout; `senders` adds alert senders for the candidate's country |
| `sources.webSearch.{enabled, maxQueries}` | `true`, `6` | Web-search scout agent |
| `sources.apis.{jsearch, adzuna, jooble}` | `true` each | Keyed APIs; each needs its `.env` key to actually run |
| `sources.apis.{places, jsearchPerRun, adzunaPerRun, jooblePerRun}` | `[]`, `4`, `10`, `10` | Per-run caps |
| `sources.startups.{enabled, boards, remoteCountry, wellfoundLocation, wellfoundRoles, rocketshipRoles, skills}` | `true`, 5 boards, `""`, `""`, `[software-engineer]`, `[software-engineer]`, `[]` | Startup and remote boards ([os/sources/startups.ts](../os/sources/startups.ts)) |
| `sources.rendered.{enabled, maxPages, perHostDelayMs}` | `true`, `15`, `2000` | Headless-browser read of career pages for target companies marked `"render": true` ([os/sources/rendered.ts](../os/sources/rendered.ts)). Honours robots.txt, one request per host per `perHostDelayMs` (or the site's crawl-delay) |
| `sources.firecrawlApi.{enabled, maxCalls}` | `true`, `10` | Firecrawl search API with `FIRECRAWL_API_KEY` ([os/sources/firecrawl-api.ts](../os/sources/firecrawl-api.ts)); does nothing without the key. Sends `<role> jobs <place>` only |
| `sources.firecrawl.{enabled, maxCalls, maxCompanies, platforms}` | `true`, `40`, `15`, 8 platform names | Firecrawl scout agent (needs the MCP server signed in) |
| `limits.{scoreBatchSize, maxScoredPerRun, maxTailoredPerRun, jsearchMonthly}` | `8`, `80`, `6`, `200` | Spend caps |
| `engine.{enabled, triageBatch, evaluatePerRun, evaluateFastlane, autoEvaluate}` | `true`, `8`, `6`, `3`, `false` | Engine path vs legacy scorer; evaluation limits |
| `agents.routes.<role>.model` | see below | Claude model per role ([architecture.md](architecture.md#agent-routing)). `provider`, `effort` and `fallback` keys from older files are ignored |
| `preferences.{country, locale, currency, seniority}` | `""` each | Filled from the resume at intake, blank when it does not say; the desk asks for blank ones ("Needs you"). Nothing assumes a value when blank |
| `preferences.{minAnnualSalary, experience, exclude, notes}` | `0`, `""`, `[]`, `[]` | The candidate's own rules, injected into triage/evaluation prompts by `preferenceRules()` ([os/config.ts](../os/config.ts)). The pay floor applies only to postings in `preferences.currency` |
| `preferences.remotePreferred` | (not in defaults) | Declared in `SearchConfig`; read by `preferenceRules()` |

For a **new** candidate, intake then adds the boards and alert senders that exist only in their country
(`COUNTRY_SOURCES` in [os/locale.ts](../os/locale.ts), `addCountrySources` in [os/pipeline/intake.ts](../os/pipeline/intake.ts)). Adzuna runs only when the country is one it covers.

### Agents

Default models in `config/search.default.json` (Claude Code is the only agent CLI). A role missing from
`config/search.json` falls back to this table, then to `default`:

| Model | Roles |
|---|---|
| `haiku` | `triage`, `scout:web`, `scout:company`, `scout:gmail`, `inbox:scan`, `calendar:scan`, `scorer`, `evaluate:economy`, `cv-review`, `jd:firecrawl` |
| `sonnet` | `default`, `evaluate:standard`, `scout:firecrawl` |
| `opus` | `resume-tailor`, `interview-prep`, `evaluate:premium` |

### Desk-editable keys

`POST /api/settings` changes only `automation`, `sources.<key>.enabled` (or the boolean source flags), `sources.jobspy.sites`,
`alerts`, `fastlane`, `inbox`, `calendar.enabled` and `desk.lan`. `POST /api/preferences` changes the `preferences` keys and `remote.only`, each validated (country must be a real country, currency a three-letter code) ([os/server.ts](../os/server.ts)). Everything else is edited by hand or by
`setup-context`.

## What intake keeps vs refreshes

From `.claude/skills/setup-context/SKILL.md` step 2. This is an instruction to the agent; code only checks that `queries`
and `titleInclude` end up non-empty ([os/pipeline/intake.ts](../os/pipeline/intake.ts)).

| Refreshed from the resume | Kept |
|---|---|
| `queries`, `titleInclude`, `titleExclude`, `locations` | `preferences` |
| `sources.jobspy.locations`, `sources.jobspy.country` | `remote` (only the user changes it) |
| `sources.apis.places` | every `sources.*.enabled` |
| `sources.startups.remoteCountry`, `wellfoundLocation`, `wellfoundRoles`, `rocketshipRoles`, `skills` | other source toggles and service limits (`limits`, `engine`, `alerts`, `fastlane`, `inbox`, `calendar`, `desk`, `agents`, `automation`) |
| `preferences.country`, `locale`, `currency`, `seniority`, only where blank and only from the resume | |

The skill also copies `preferences` into `engine-data/config/profile.yml` and `engine-data/modes/_brief.md`, and
`syncPortals()` regenerates `engine-data/portals.yml` from the new search settings and target companies
([os/engine/portals.ts](../os/engine/portals.ts)).

## `engine-data/config/` and `engine-data/portals.yml`

These are candidate files and were not opened for this doc. Known from code:

- `engine-data/config/profile.yml`: validated by the engine's `validate-profile.mjs` during intake; `spend_tier`
  (`economy` / `standard` / `premium`) picks the `evaluate:*` route ([os/engine/evaluate.ts](../os/engine/evaluate.ts));
  `template` and `page_format` are named in the tailoring prompt. UNVERIFIED: the full key list (defined by the engine's templates).
- `engine-data/config/cv-facts.json`: evidence for `verify-cv-facts.mjs`. UNVERIFIED: its schema.
- `engine-data/portals.yml`: written by `syncPortals()` from `config/search.json` and target companies
  ([os/engine/portals.ts](../os/engine/portals.ts)). UNVERIFIED: which keys it writes.

## `.env`

All keys are optional ([.env.example](../.env.example)). `.env` is not loaded when `GIGGLEGIG_DATA_ROOT` is set, so tests never see real keys:

| Key | Effect |
|---|---|
| `JSEARCH_API_KEY` | Enables the JSearch source (free plan 200 requests/month; usage tracked in `kv` `quota:jsearch:<month>`) |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Enables Adzuna |
| `JOOBLE_API_KEY` | Enables Jooble |
| `FIRECRAWL_API_KEY` | Enables the Firecrawl search API source. Never read by the test suite |
| `NTFY_TOPIC` | Overrides the random alert topic |
| `DESK_PORT` | Port used when printing the LAN URL (the listen port comes from `serve --port`, default 4321) |
| `CLAUDE_BIN`, `PYTHON_BIN` | Binary overrides ([os/paths.ts](../os/paths.ts)) |
| `GIGGLEGIG_DATA_ROOT` | Not in `.env.example`. Moves `data/`, `context/`, `engine-data/`, `output/` and `config/search.json` under another folder. The test suite sets it to a temp folder |
| `JOBSOS_DB` | Not in `.env.example`; points only the database at another file. Ignored when `GIGGLEGIG_DATA_ROOT` is set ([os/paths.ts](../os/paths.ts)) |

## `config/claude-settings.json`

An allow list (`Bash(node os/cli.ts:*)`, Gmail read and draft, Calendar read) and a deny list (Gmail send/modify, Calendar
writes) matching the lists in [os/agent.ts](../os/agent.ts). It does not apply to unattended runs, which pass their own flags.
See [security.md](security.md#tool-allow-and-deny-lists).
