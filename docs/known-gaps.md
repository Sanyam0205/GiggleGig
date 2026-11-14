# Known gaps

Each gap has where it is, when it must be fixed, and a proposed fix. Fixed gaps stay listed, marked **FIXED** with the date and the change. "Operating guide"
means the agent-runtime guide committed as `CLAUDE.md` at `HEAD` (`git show HEAD:CLAUDE.md`); the working-tree
`CLAUDE.md` is now a developer guide (see G-00).

## Documentation and instructions

**G-00 · The agent operating guide is no longer in the working tree.**
- **FIXED 2026-11-12:** Part 1 of CLAUDE.md moved verbatim to `playbook/agent-rules.md`; CLAUDE.md imports it (`@playbook/agent-rules.md`); `os/pipeline/tailor.ts` (`AGENT_RULES`) and `os/engine/run.ts` point every unattended run at it.
`CLAUDE.md` in the working tree (uncommitted) replaced the operating guide, and its line 8 says the guide is "a different
thing". But unattended skills are told to "follow the CLAUDE.md ground rules" ([os/pipeline/tailor.ts](../os/pipeline/tailor.ts)),
Codex runs are told to "Read CLAUDE.md" (line 28), and README.md:284 and :319 say agents read CLAUDE.md for their rules.
No other tracked file holds the operating guide's rules 1–6.
- Must be fixed when: before the working-tree `CLAUDE.md` is committed, or before any agent runs from this working tree.
- Proposed fix: move the operating guide into its own file (for example `playbook/operating-guide.md`) and point both prompts in `os/pipeline/tailor.ts` and the engine prompts at it.

**G-01 · "build-independent" desk claim.** Operating guide line 71: `npm run desk  # build-independent …`. The server needs
- **FIXED 2026-11-12:** `playbook/agent-rules.md` now says the desk must be built first and returns 503 until then.
`desk/dist` and returns 503 without it ([os/server.ts](../os/server.ts)). The new working-tree `CLAUDE.md:91` dropped the phrase.
- Must be fixed when: the operating guide is restored or edited (G-00).
- Proposed fix: say "serves the built desk; run `npm run setup` or `npm run desk:build` first".

**G-02 · Briefing description is incomplete.** Operating guide line 73 and working-tree `CLAUDE.md:93`: "scan, review, tailor, sync
- **FIXED 2026-11-12:** The briefing line in `playbook/agent-rules.md` lists every step and says tailoring is auto-mode only.
interviews, check hiring email". The code also runs an engine update check, tracker sync and housekeeping, and tailors
only when `automation.tailor` is `auto` ([os/cli.ts](../os/cli.ts), [os/pipeline/tailor.ts](../os/pipeline/tailor.ts)).
- Must be fixed when: the next edit to either file's command list.
- Proposed fix: "update check, search, tailor (auto mode only), tracker sync, calendar, inbox, due follow-ups".

**G-03 · "Nothing runs on its own".** Operating guide line 17. Installing the schedule runs search, scoring and fastlane
- **FIXED 2026-11-12:** `playbook/agent-rules.md` describes the schedule; the fastlane default is handled in Phase B (see the plan).
evaluation (up to `engine.evaluateFastlane`) unattended ([os/schedule.ts](../os/schedule.ts),
[os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)); `fastlane.enabled` defaults to `true`. The working-tree
`CLAUDE.md:55` already adds "(or an explicitly installed local schedule)".
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: copy the working-tree wording into the operating guide and name the fastlane.

**G-04 · Update resume does not move every file.** Operating guide line 15 says the previous profile "moves to
- **FIXED 2026-11-12:** `playbook/agent-rules.md` says target companies and form answers are copied and stay in place.
`data/previous-candidate/`". On an update, `target-companies.json` and `qa-master.md` are copied and stay in place ([os/reset.ts](../os/reset.ts)).
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: "…moves to `data/previous-candidate/`, except target companies and form answers, which are copied and kept".

**G-05 · Commands section.** The operating guide had only "Local commands" (line 68) and no test, lint or build commands.
- **FIXED 2026-11-12:** Developer commands live in CLAUDE.md `## Commands`, including `npm test`.
The working-tree `CLAUDE.md` `## Commands` now lists the confirmed ones.
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: none for the operating guide; keep developer commands in the developer `CLAUDE.md`.

## Product text and code

**G-06 · Old screen names in messages.** The desk has no Agents upload page and no Matches screen (`#/matches` redirects to Review,
- **FIXED 2026-11-12:** The four strings now say Profile and Review (`os/cli.ts`, `scripts/setup.mjs`, `os/pipeline/intake.ts`, `os/engine/index.ts`).
[desk/src/App.tsx](../desk/src/App.tsx)):
- [os/cli.ts](../os/cli.ts) "Upload a resume on the desk (Agents)" → Profile
- [scripts/setup.mjs](../scripts/setup.mjs) "On the Agents page, upload…" → Profile
- [os/pipeline/intake.ts](../os/pipeline/intake.ts) "Press Search on Matches" → Review
- [os/engine/index.ts](../os/engine/index.ts) "pick roles on Matches" → Review
- Must be fixed when: next change to any of these files, and before any new user is onboarded.
- Proposed fix: replace "Agents" with "Profile" and "Matches" with "Review" in those four strings.

**G-07 · Country, currency and seniority are hard-coded.** CLAUDE.md says to keep unknowns unknown and never assume a
- **FIXED 2026-11-12:** Country, currency, locale and level now come only from `preferences` in `config/search.json` (`os/locale.ts`, `preferenceRules` and `profileGaps` in `os/config.ts`, `comparablePay` in `os/pipeline/ingest.ts`); sources, the desk, the playbook, skills and reviewer agents no longer assume India, INR or an entry-level candidate. Single-country boards are added at intake from `COUNTRY_SOURCES`. `test/profile.test.ts` scans for the old literals.
country or seniority. These do:
- [os/config.ts](../os/config.ts) formats pay as "LPA"; :94 defaults currency to `INR` and uses the `en-IN` locale; :95 hard-codes "3+ years required, Senior, Staff, Lead or Manager = Hard DQ" whenever `preferences.experience` is set.
- [os/agent.ts](../os/agent.ts) formats reset times in `en-IN`.
- [desk/src/views/Profile.tsx](../desk/src/views/Profile.tsx) shows "offices in India are fine" and "₹ … LPA".
- [desk/src/views/Review.tsx](../desk/src/views/Review.tsx) filter button "Office in India".
- `playbook/resume-rules.md:1` "entry-level SWE, India" (with an "Indian market specifics" section).
- Skills: `negotiate` (INR scripts, Indian market bands), `salary-research` (entry level, INR LPA defaults), `company-research` (`build`: "India-relevant companies"), `interview-prep` (Indian product-company loop), `linkedin-audit` ("SDE-1 roles in Bengaluru"), `setup-context:23` (CTC in INR LPA), `work-product` ("A new grad's…"), and the `recruiter-reviewer` / `hiring-manager-reviewer` agents (entry-level / new-grad framing).
- `config/search.default.json`: `preferences.currency: "INR"`, `usdToInr: 88`.
- Must be fixed when: before a candidate outside India or above entry level is onboarded.
- Proposed fix: take currency, locale, home country and seniority from `preferences` / `profile.yml`, and make the experience Hard DQ a preference instead of a constant.

**G-08 · `setup-context` contradicts itself on `remote`.** `.claude/skills/setup-context/SKILL.md:17` says both "Set `remote.only` to
- **FIXED 2026-11-12:** The `remote.only` sentence was removed from `.claude/skills/setup-context/SKILL.md`; `remote` is only ever set by the user.
true only when the candidate says they want remote work" and "Never change `remote` … they survive a new resume".
- Must be fixed when: next change to intake or before the next new-candidate intake.
- Proposed fix: delete the "Set `remote.only`…" sentence; ask the user instead, as for other preferences.

**G-09 · Approving an email item crashes.** [os/server.ts](../os/server.ts) reads `loadSearch().models.scout`;
- **FIXED 2026-11-12:** `os/drafts.ts` replaces the inline call. Email slips go `pending → drafting → drafted`; a failure returns the slip to `pending` with `draftError`; `reap()` recovers a slip stranded in `drafting`. No slip is ever `approved` without a draft (`test/status.test.ts`).
`SearchConfig` has no `models` key ([os/config.ts](../os/config.ts)), so this throws a TypeError. `decide()` has already
set the item to `approved` (line 284), so the API returns 400, no Gmail draft is made, and the item stays `approved`.
Affects every `channel: "email"` item (thank-you notes, hiring-manager emails, negotiation replies).
- Must be fixed when: immediately; it breaks a core approval flow.
- Proposed fix: drop the `model:` line so the `gmail-draft` route in `agents.routes` applies.

**G-10 · Stale references to CI and tests.** [scripts/secret-scan.mjs](../scripts/secret-scan.mjs) mentions "CI on a PR diff";
- **FIXED 2026-11-12:** Both comments corrected (`scripts/secret-scan.mjs`, `os/paths.ts`); tests now exist.
there is no `.github/` or other CI config. [os/paths.ts](../os/paths.ts) says `JOBSOS_DB` is for "tests"; there are no tests.
- Must be fixed when: CI or tests are added, or the next edit to either file.
- Proposed fix: remove "and CI on a PR diff" / "tests", or add the CI and tests they describe (G-12).

**G-11 · The upstream engine is still named in code and docs.** 33 tracked files outside `engine/` contain the
- **FIXED 2026-11-12:** The engine's name is gone from skill text, playbook text and CLI help ([D8](decisions.md): text only). It remains in paths, the `/career-ops` command, the skill folder, `.gitmodules`, and code comments, by decision. The desk API still rewrites it on the way out (`cleanBrand`).
engine's name, among them `os/cli.ts` (5), `os/server.ts` (2: including the `cleanBrand()` replace pattern),
`os/engine/*.ts`, `os/db.ts`, `scripts/setup.mjs`, `config/search.default.json`, `README.md` (7), `playbook/engine-bridge.md` (8),
`.gitmodules`, 17 skill files, and one skill whose folder and slash command are the engine's name.
(`git grep -il "<name>" -- . ':!engine'`). Some strings reach the user: the desk API rewrites them on the way out
([os/server.ts](../os/server.ts)), but CLI output and logs do not.
- Must be fixed when: before anything is shared outside this machine.
- Proposed fix: rename in user-facing strings and skill text first; rename the skill folder and the submodule path last, with a redirect note.

**G-12 · No tests.** No test files, runner or `test` script. CLAUDE.md asks for tests of status transitions, intake/reset
- **FIXED 2026-11-12:** Vitest suite in `test/` (39 tests at the end of Phase A) on a temporary data root (`GIGGLEGIG_DATA_ROOT`, `test/setup.ts`).
and fact-checking.
- Must be fixed when: before the next change to status transitions, `os/reset.ts` or intake.
- Proposed fix: Node's built-in `node --test` with `JOBSOS_DB` pointed at a temp file (no new dependency); start with `bucketFor`, `prefilter`, `strictSchema`, `resetCandidateWorkspace`.

**G-13 · No type-check or lint for `os/`.** Node strips types at run time; there is no root `tsconfig.json`, and `desk/tsconfig.json`
- **PARTLY FIXED 2026-11-12:** `test/load.test.ts` imports every `os/` module and starts the CLI, so a syntax error fails `npm test`. There is still no type-check or lint for `os/`.
includes only `src` and `vite.config.ts`. Lint is not configured anywhere.
- Must be fixed when: with G-12. G-09 is the kind of bug a type-check would catch.
- Proposed fix: a root `tsconfig.json` with `noEmit`, `allowImportingTsExtensions`, `strict` off at first, run with the desk's existing `typescript`.

**G-14 · `resume-rules.md` has no reader.** No tracked file references `playbook/resume-rules.md`.
- **FIXED 2026-11-12:** `playbook/resume-rules.md` was rewritten without candidate facts and is now named by the `resume-tailor` skill as the rules for the engine-off path.
- Must be fixed when: next change to tailoring.
- Proposed fix: reference it from the tailoring prompt or remove it.

## Security

**G-15 · No Host-header allowlist.** The localhost bypass trusts the socket address, and the POST origin check compares
- **FIXED 2026-11-12:** `hostAllowed()` in `os/guard.ts`; the server answers 421 to any Host that is not loopback or one of its own LAN addresses on its port (`test/guard.test.ts`, verified over HTTP on a temp root).
`Origin` with `Host` ([os/server.ts](../os/server.ts)). UNVERIFIED: a DNS-rebinding page served from
a name that resolves to 127.0.0.1 would pass both checks.
- Must be fixed when: before LAN access is advertised as safe, or any change to the server's auth.
- Proposed fix: reject requests whose `Host` is not `localhost`, `127.0.0.1`, `[::1]` or the machine's LAN IP and port.

**G-16 · `/files/` prefix check lacks a separator.** `path.startsWith(OUTPUT_DIR)` also matches a sibling such as `output-old/`
- **FIXED 2026-11-12:** `insideDir()` in `os/guard.ts` is used for `/files/`, `/files/engine/` and the built desk.
([os/server.ts](../os/server.ts)). No such sibling is created by tracked code.
- Must be fixed when: next change to file serving.
- Proposed fix: `path.startsWith(OUTPUT_DIR + sep)`, as `/files/engine/` already does.

**G-17 · Engine agents can run any Node code.** `ENGINE_TOOLS` grants `Bash(node:*)` ([os/engine/run.ts](../os/engine/run.ts))
- **FIXED 2026-11-12:** `ENGINE_TOOLS` now lists `Bash(node <script>.mjs:*)` per engine script (root and `batch/`), without the self-updater and without `cat`; credential paths are denied for `Read` in `ALWAYS_DENY`. See G-20 and G-21 for what is still unverified.
to agents that read untrusted job descriptions, with `--permission-mode acceptEdits`.
- Must be fixed when: before adding any new untrusted input to engine agents.
- Proposed fix: allow only `Bash(node <script>.mjs:*)` for the engine scripts each mode needs.

**G-18 · A "new candidate" reset keeps the old candidate's data on disk.** `secure_delete` and `VACUUM` clear the live
- **FIXED 2026-11-12:** `resetCandidateWorkspace()` moves backups, the archived profile, exports, the browser profile and research output into `data/quarantine/<stamp>/`; `POST /api/quarantine/purge` (typed `PURGE`) deletes it (`test/reset.test.ts`).
DB, but `data/backups/` (DB copies and profile tarballs) and `data/previous-candidate/` keep the old candidate's data,
along with `output/companies/`, `output/salary/` and `output/linkedin-audit.md` ([os/reset.ts](../os/reset.ts)).
- Must be fixed when: before the app is used for a second real person.
- Proposed fix: offer a "purge previous candidate" action that deletes those archives after confirmation.

**G-19 · The server always listens on all interfaces.** [os/server.ts](../os/server.ts) binds `0.0.0.0`.
- **FIXED 2026-11-12:** the server binds `127.0.0.1` unless `desk.lan` or `serve --lan` is set; the Host allowlist adds LAN addresses only then. Verified over HTTP on a temp root.
- Must be fixed when: see [decisions.md](decisions.md) D1.
- Proposed fix: bind `127.0.0.1` unless a `--lan` flag or setting is on.

## Added 2026-11-12

**G-20 · Narrowed engine permissions are not yet proven on a live run.** `ENGINE_TOOLS` ([os/engine/run.ts](../os/engine/run.ts)) allows
only named engine scripts. UNVERIFIED: a full evaluation and a full tailoring run still complete; an engine mode that
shells out in another way (`npm run`, a script in a sub-folder other than `batch/`) would now be refused.
- Must be fixed when: the first evaluation or tailoring run after this change. If a run reports a refused command, add that script to the list.
- Proposed fix: run one evaluation and one tailoring on a real role and read the run log on the Agents screen.

**G-21 · `Read(...)` deny rules for credential files are unverified.** `ALWAYS_DENY` in [os/agent.ts](../os/agent.ts) adds
`Read(//<absolute path>)` rules for `.env`, `~/.ssh`, `~/.aws` and gcloud credentials. UNVERIFIED: that Claude Code matches
these exact patterns (especially on Windows drive paths). Agents can still read other files the user account can read.
- Must be fixed when: before relying on it as the only protection for a secret.
- Proposed fix: run a headless probe that asks an agent to read `.env` and confirm the refusal.

**G-22 · Codex-era data remains.** `runs.provider` is always `claude` now; `kv` may still hold `limits:codex`; an existing
`config/search.json` may still carry `provider`, `effort` and `fallback` keys, which are ignored ([os/config.ts](../os/config.ts)).
- Must be fixed when: next schema cleanup.
- Proposed fix: drop the column and keys in one migration, with a backup first.

**G-23 · Native Windows is implemented but not run.** The Windows branches (`os/platform.ts`, `os/schedule.ts`, `scripts/setup.mjs`,
`os/doctor.ts`) are unit-tested with the platform forced (`test/platform.test.ts`) but have never run on Windows. UNVERIFIED
in particular: the Task Scheduler XML import, `tar.exe` for backups, `taskkill` stopping agent trees, and `Read(//C/...)` deny rules.
- Must be fixed when: before telling a Windows user the app works.
- Proposed fix: run the 10-step checklist in [workflow.md](workflow.md#windows) on a Windows machine and record the result here.

**G-24 · An installed schedule keeps its old settings until reinstalled.** launchd plists written before 2026-11-12 do not set
`GIGGLEGIG_SCHEDULED`, and an existing `config/search.json` keeps whatever `fastlane.enabled` it had (the new default `false`
applies only to fresh installs).
- Must be fixed when: now, if a schedule is installed.
- Proposed fix: run `npm run schedule:install` again, and turn the fastlane off under Profile → Sources & alerts if it is not wanted.

**G-25 · A past candidate's facts are in git history.** Until 2026-11-12, `playbook/resume-rules.md` (tracked) named a past
candidate's employers, a grade and a certificate. The working tree no longer does, but commits `681610e`..`e4418c9` still contain them.
- Must be fixed when: before the repository is shared or published.
- Proposed fix: the owner decides whether to rewrite history (for example `git filter-repo --path playbook/resume-rules.md --invert-paths` on a copy) or to keep the repository private.

**G-26 · An existing settings file keeps its old keys.** `loadSearch()` does not merge defaults, so a `config/search.json` written before
2026-11-12 has no `preferences.country`/`currency`/`seniority`, `calendar` or `desk` keys, may still hold `preferences.usdToInr` (ignored)
and still lists single-country boards. Effects until the user answers "Needs you" on Profile: the pay floor is not applied (no currency),
Adzuna is skipped (no country), calendar sync is off, and Gmail features wait for the account confirmation.
- Must be fixed when: the first desk start after this change.
- Proposed fix: open Profile, answer "Needs you", confirm the Google account, and turn calendar sync on under Sources & alerts if wanted.

**G-27 · Firecrawl search API response shape is unverified.** [os/sources/firecrawl-api.ts](../os/sources/firecrawl-api.ts) posts to
`https://api.firecrawl.dev/v2/search` with `{query, limit}` and reads `data.web[]` or `data[]` (`url`, `title`, `description`). Reading
the API docs was blocked by the permission classifier on 2026-11-12, so the shape comes from memory. Tests use a stub.
- Must be fixed when: the first real scan with `FIRECRAWL_API_KEY` set. If it logs "0 postings" with no error, the shape is wrong.
- Proposed fix: run `node os/cli.ts scout firecrawlApi` once with the owner's OK and compare against the docs.

**G-28 · Extra public job sources not added.** Candidates considered: Recruitee and Personio (public per-company feeds, fit the ATS
adapter), Arbeitnow, Jobicy and The Muse (free APIs). None was added: their terms of use and robots rules were not checked.
- Must be fixed when: the owner wants more coverage.
- Proposed fix: read each one's terms, then add the permitted ones as ATS adapters or feed sources with the same guard and pacing.

**G-29 · One test run made live Firecrawl calls (2026-11-12).** Before `test/setup.ts` blocked the network and `.env` loading,
`test/sources.test.ts` ran a full scout while the owner's `FIRECRAWL_API_KEY` was set; it sent up to 10 searches of the test's own
words ("nurse jobs") to Firecrawl, using credits. No candidate data was sent.
- **FIXED 2026-11-12:** tests never load `.env`, clear every key variable and reject every `fetch`.

**G-30 · Email attachments are attached by hand.** Decided 2026-11-12 after the attachment spike: Claude's Gmail connector
rejects file references in an unattended run and needs the whole file as base64 in the call, which a CV is too large for.
The desk offers download links; the user attaches the files in Gmail.
- Must be fixed when: only if the owner wants one-click drafts with attachments.
- Proposed fix: the Gmail API with the `gmail.compose` scope, an OAuth client the owner creates, and the refresh token in the OS keychain; the no-send test already covers a Gmail API send call.

**G-31 · Old email slips may be stuck in `drafting`.** No slip was ever drafted (the draft path never shipped), but a database
that ran the Phase A code could hold a slip in `drafting`/`drafted`, which the desk no longer shows.
- Must be fixed when: only if such a slip exists.
- Proposed fix: `node os/cli.ts status` does not apply to slips; reopen it from the desk's Agents drawer or ask for a one-off fix.

**G-32 · Assisted fill has not run on a real posting.** Proven only against a local mock form (`test/fill.test.ts`, real headless
Chromium). UNVERIFIED: Workday's real pages (account creation, multi-step wizard, its own file widget), Greenhouse/Lever/Ashby/
SmartRecruiters layouts, label detection on custom widgets, and the one-time-code read (it has never run against Gmail).
- Must be fixed when: the first real use. The owner chose to try it from the desk.
- Proposed fix: run "Prepare application" on one approved Workday posting and one Greenhouse posting; read `fill-log.json` and the run log.

**G-33 · Lists and checkboxes are never filled.** Selects, radios and checkboxes are left for the user (often country, state,
"how did you hear"). Safe, but more manual work on long forms.
- Must be fixed when: the owner finds it too slow.
- Proposed fix: choose an option only when the profile value matches one option's text exactly.

**G-34 · `runs.needs` was added to the real database on 2026-11-12.** `npm run doctor` opened `data/jobs.db`, which ran the migration;
the database was first copied to `data/backups/jobs-…-before-migration.db`.
- **FIXED 2026-11-12:** nothing to do; recorded so the backup is not a surprise.

**G-35 · The LinkedIn "no longer accepting applications" check is unverified.** Added 2026-11-14 in `os/pipeline/jd.ts`
(`isLinkedInClosed`, `dropClosedLinkedIn`, `sweepClosed`). It matches that wording on LinkedIn's public posting endpoint, as the owner
reported it on the page. It has not been run against a real closed posting; `npm test` covers only the matcher on sample text. It also
checks only roles whose stored link is a LinkedIn link, one request each, and stops on a 429.
- Must be fixed when: `node os/cli.ts closed` leaves closed LinkedIn roles in Review.
- Proposed fix: save one real closed page, read its banner markup, and tighten the matcher and the test to it.
