# Known gaps

Each gap has where it is, when it must be fixed, and a proposed fix. None of these are fixed yet. "Operating guide"
means the agent-runtime guide committed as `CLAUDE.md` at `HEAD` (`git show HEAD:CLAUDE.md`); the working-tree
`CLAUDE.md` is now a developer guide (see G-00).

## Documentation and instructions

**G-00 · The agent operating guide is no longer in the working tree.**
`CLAUDE.md` in the working tree (uncommitted) replaced the operating guide, and its line 8 says the guide is "a different
thing". But unattended skills are told to "follow the CLAUDE.md ground rules" ([os/pipeline/tailor.ts:19](../os/pipeline/tailor.ts#L19)),
Codex runs are told to "Read CLAUDE.md" (line 28), and README.md:284 and :319 say agents read CLAUDE.md for their rules.
No other tracked file holds the operating guide's rules 1–6.
- Must be fixed when: before the working-tree `CLAUDE.md` is committed, or before any agent runs from this working tree.
- Proposed fix: move the operating guide into its own file (for example `playbook/operating-guide.md`) and point both prompts in `os/pipeline/tailor.ts` and the engine prompts at it.

**G-01 · "build-independent" desk claim.** Operating guide line 71: `npm run desk  # build-independent …`. The server needs
`desk/dist` and returns 503 without it ([os/server.ts:737-740](../os/server.ts#L737-L740)). The new working-tree `CLAUDE.md:91` dropped the phrase.
- Must be fixed when: the operating guide is restored or edited (G-00).
- Proposed fix: say "serves the built desk; run `npm run setup` or `npm run desk:build` first".

**G-02 · Briefing description is incomplete.** Operating guide line 73 and working-tree `CLAUDE.md:93`: "scan, review, tailor, sync
interviews, check hiring email". The code also runs an engine update check, tracker sync and housekeeping, and tailors
only when `automation.tailor` is `auto` ([os/cli.ts:35-52](../os/cli.ts#L35-L52), [os/pipeline/tailor.ts:37-40](../os/pipeline/tailor.ts#L37-L40)).
- Must be fixed when: the next edit to either file's command list.
- Proposed fix: "update check, search, tailor (auto mode only), tracker sync, calendar, inbox, due follow-ups".

**G-03 · "Nothing runs on its own".** Operating guide line 17. Installing the schedule runs search, scoring and fastlane
evaluation (up to `engine.evaluateFastlane`) unattended ([os/schedule.ts:14-21](../os/schedule.ts#L14-L21),
[os/pipeline/fastlane.ts:22](../os/pipeline/fastlane.ts#L22)); `fastlane.enabled` defaults to `true`. The working-tree
`CLAUDE.md:55` already adds "(or an explicitly installed local schedule)".
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: copy the working-tree wording into the operating guide and name the fastlane.

**G-04 · Update resume does not move every file.** Operating guide line 15 says the previous profile "moves to
`data/previous-candidate/`". On an update, `target-companies.json` and `qa-master.md` are copied and stay in place ([os/reset.ts:18-27](../os/reset.ts#L18-L27)).
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: "…moves to `data/previous-candidate/`, except target companies and form answers, which are copied and kept".

**G-05 · Commands section.** The operating guide had only "Local commands" (line 68) and no test, lint or build commands.
The working-tree `CLAUDE.md` `## Commands` now lists the confirmed ones.
- Must be fixed when: the operating guide is restored (G-00).
- Proposed fix: none for the operating guide; keep developer commands in the developer `CLAUDE.md`.

## Product text and code

**G-06 · Old screen names in messages.** The desk has no Agents upload page and no Matches screen (`#/matches` redirects to Review,
[desk/src/App.tsx:20](../desk/src/App.tsx#L20)):
- [os/cli.ts:327](../os/cli.ts#L327) "Upload a resume on the desk (Agents)" → Profile
- [scripts/setup.mjs:77](../scripts/setup.mjs#L77) "On the Agents page, upload…" → Profile
- [os/pipeline/intake.ts:50](../os/pipeline/intake.ts#L50) "Press Search on Matches" → Review
- [os/engine/index.ts:21](../os/engine/index.ts#L21) "pick roles on Matches" → Review
- Must be fixed when: next change to any of these files, and before any new user is onboarded.
- Proposed fix: replace "Agents" with "Profile" and "Matches" with "Review" in those four strings.

**G-07 · Country, currency and seniority are hard-coded.** CLAUDE.md says to keep unknowns unknown and never assume a
country or seniority. These do:
- [os/config.ts:85](../os/config.ts#L85) formats pay as "LPA"; :94 defaults currency to `INR` and uses the `en-IN` locale; :95 hard-codes "3+ years required, Senior, Staff, Lead or Manager = Hard DQ" whenever `preferences.experience` is set.
- [os/agent.ts:120](../os/agent.ts#L120) formats reset times in `en-IN`.
- [desk/src/views/Profile.tsx:69-70](../desk/src/views/Profile.tsx#L69-L70) shows "offices in India are fine" and "₹ … LPA".
- [desk/src/views/Review.tsx:85](../desk/src/views/Review.tsx#L85) filter button "Office in India".
- `playbook/resume-rules.md:1` "entry-level SWE, India" (with an "Indian market specifics" section).
- Skills: `negotiate` (INR scripts, Indian market bands), `salary-research` (entry level, INR LPA defaults), `company-research` (`build`: "India-relevant companies"), `interview-prep` (Indian product-company loop), `linkedin-audit` ("SDE-1 roles in Bengaluru"), `setup-context:23` (CTC in INR LPA), `work-product` ("A new grad's…"), and the `recruiter-reviewer` / `hiring-manager-reviewer` agents (entry-level / new-grad framing).
- `config/search.default.json`: `preferences.currency: "INR"`, `usdToInr: 88`.
- Must be fixed when: before a candidate outside India or above entry level is onboarded.
- Proposed fix: take currency, locale, home country and seniority from `preferences` / `profile.yml`, and make the experience Hard DQ a preference instead of a constant.

**G-08 · `setup-context` contradicts itself on `remote`.** `.claude/skills/setup-context/SKILL.md:17` says both "Set `remote.only` to
true only when the candidate says they want remote work" and "Never change `remote` … they survive a new resume".
- Must be fixed when: next change to intake or before the next new-candidate intake.
- Proposed fix: delete the "Set `remote.only`…" sentence; ask the user instead, as for other preferences.

**G-09 · Approving an email item crashes.** [os/server.ts:251](../os/server.ts#L251) reads `loadSearch().models.scout`;
`SearchConfig` has no `models` key ([os/config.ts:27-63](../os/config.ts#L27-L63)), so this throws a TypeError. `decide()` has already
set the item to `approved` (line 284), so the API returns 400, no Gmail draft is made, and the item stays `approved`.
Affects every `channel: "email"` item (thank-you notes, hiring-manager emails, negotiation replies).
- Must be fixed when: immediately; it breaks a core approval flow.
- Proposed fix: drop the `model:` line so the `gmail-draft` route in `agents.routes` applies.

**G-10 · Stale references to CI and tests.** [scripts/secret-scan.mjs:3](../scripts/secret-scan.mjs#L3) mentions "CI on a PR diff";
there is no `.github/` or other CI config. [os/paths.ts:11](../os/paths.ts#L11) says `JOBSOS_DB` is for "tests"; there are no tests.
- Must be fixed when: CI or tests are added, or the next edit to either file.
- Proposed fix: remove "and CI on a PR diff" / "tests", or add the CI and tests they describe (G-12).

**G-11 · The upstream engine is still named in code and docs.** 33 tracked files outside `engine/` contain the
engine's name, among them `os/cli.ts` (5), `os/server.ts` (2: including the `cleanBrand()` replace pattern),
`os/engine/*.ts`, `os/db.ts`, `scripts/setup.mjs`, `config/search.default.json`, `README.md` (7), `playbook/engine-bridge.md` (8),
`.gitmodules`, 17 skill files, and one skill whose folder and slash command are the engine's name.
(`git grep -il "<name>" -- . ':!engine'`). Some strings reach the user: the desk API rewrites them on the way out
([os/server.ts:46-49](../os/server.ts#L46-L49)), but CLI output and logs do not.
- Must be fixed when: before anything is shared outside this machine.
- Proposed fix: rename in user-facing strings and skill text first; rename the skill folder and the submodule path last, with a redirect note.

**G-12 · No tests.** No test files, runner or `test` script. CLAUDE.md asks for tests of status transitions, intake/reset
and fact-checking.
- Must be fixed when: before the next change to status transitions, `os/reset.ts` or intake.
- Proposed fix: Node's built-in `node --test` with `JOBSOS_DB` pointed at a temp file (no new dependency); start with `bucketFor`, `prefilter`, `strictSchema`, `resetCandidateWorkspace`.

**G-13 · No type-check or lint for `os/`.** Node strips types at run time; there is no root `tsconfig.json`, and `desk/tsconfig.json`
includes only `src` and `vite.config.ts`. Lint is not configured anywhere.
- Must be fixed when: with G-12. G-09 is the kind of bug a type-check would catch.
- Proposed fix: a root `tsconfig.json` with `noEmit`, `allowImportingTsExtensions`, `strict` off at first, run with the desk's existing `typescript`.

**G-14 · `resume-rules.md` has no reader.** No tracked file references `playbook/resume-rules.md`.
- Must be fixed when: next change to tailoring.
- Proposed fix: reference it from the tailoring prompt or remove it.

## Security

**G-15 · No Host-header allowlist.** The localhost bypass trusts the socket address, and the POST origin check compares
`Origin` with `Host` ([os/server.ts:39-44, 691-698](../os/server.ts#L39-L44)). UNVERIFIED: a DNS-rebinding page served from
a name that resolves to 127.0.0.1 would pass both checks.
- Must be fixed when: before LAN access is advertised as safe, or any change to the server's auth.
- Proposed fix: reject requests whose `Host` is not `localhost`, `127.0.0.1`, `[::1]` or the machine's LAN IP and port.

**G-16 · `/files/` prefix check lacks a separator.** `path.startsWith(OUTPUT_DIR)` also matches a sibling such as `output-old/`
([os/server.ts:723](../os/server.ts#L723)). No such sibling is created by tracked code.
- Must be fixed when: next change to file serving.
- Proposed fix: `path.startsWith(OUTPUT_DIR + sep)`, as `/files/engine/` already does.

**G-17 · Engine agents can run any Node code.** `ENGINE_TOOLS` grants `Bash(node:*)` ([os/engine/run.ts:30](../os/engine/run.ts#L30))
to agents that read untrusted job descriptions, with `--permission-mode acceptEdits`.
- Must be fixed when: before adding any new untrusted input to engine agents.
- Proposed fix: allow only `Bash(node <script>.mjs:*)` for the engine scripts each mode needs.

**G-18 · A "new candidate" reset keeps the old candidate's data on disk.** `secure_delete` and `VACUUM` clear the live
DB, but `data/backups/` (DB copies and profile tarballs) and `data/previous-candidate/` keep the old candidate's data,
along with `output/companies/`, `output/salary/` and `output/linkedin-audit.md` ([os/reset.ts:38-68](../os/reset.ts#L38-L68)).
- Must be fixed when: before the app is used for a second real person.
- Proposed fix: offer a "purge previous candidate" action that deletes those archives after confirmation.

**G-19 · The server always listens on all interfaces.** [os/server.ts:744](../os/server.ts#L744) binds `0.0.0.0`.
- Must be fixed when: see [architecture.md](architecture.md#open-decisions) decision 1.
- Proposed fix: bind `127.0.0.1` unless a `--lan` flag or setting is on.
