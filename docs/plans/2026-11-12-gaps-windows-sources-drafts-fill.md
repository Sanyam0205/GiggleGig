# Plan: gaps, Windows, profile-derived config, sources, Gmail drafts, assisted fill, approval controls

Approved 2026-11-12. Decisions below were made by the owner the same day and are final for this plan.
Rules that never change: `playbook/agent-rules.md` (Part 1 of CLAUDE.md until Phase A moves it) governs every agent
run; nothing is auto-applied or auto-sent; no secrets, tokens or browser profiles in git, logs, docs or output.

## Decisions

| # | Decision | Answer |
|---|---|---|
| 1 | Server bind address | Local-only (`127.0.0.1`) by default; LAN opt-in via `desk.lan` or `serve --lan` |
| 2 | Scorers | Keep the legacy scorer; remove its country/currency assumptions |
| 3 | Calendar sync | Add `calendar.enabled`, default `false` |
| 4 | Fastlane default | `false`, with a toggle on Profile → Sources |
| 5 | Agent provider | **Claude only on every platform. Codex support is removed.** Each role uses the cheapest model that fits (haiku for menial roles) |
| 6 | Test runner | **Vitest** (new dev dependency) |
| 7 | Engine name removal | User-facing text and skill text only; folder and submodule path keep their names |
| 8 | N1 old candidate's data | Quarantine folder ignored by the backup list + "Purge previous candidate" with typed confirmation |
| 9 | N2 Gmail mechanism | ~~Connector first, with an attachment spike~~ **Revised after the spike:** no Gmail drafts at all. Emails are prepared on the desk and the user copies them into Gmail |
| 10 | N3 fill browser | Playwright with a per-candidate local profile (installed Chrome when present) |
| 11 | N4 Windows agent shell | Require Git for Windows for agent runs; doctor reports it |
| 12 | N5 outbound queries | Role titles and locations allowed; never names, contact details or resume text; payload test |
| 13 | N6 Playwright source | Reuse the engine's copy, with a doctor check |
| 14 | N7 Gmail account | Ask once per candidate; cleared on every new candidate |
| 15 | Scheduled-draft hole | Tool restriction moves to the end of Phase A |
| 16 | Fast lane scope (added during Phase E) | Every in-app manual step is also a fast-lane step, each switchable; browser fill, login and Gmail stay click-only |

Decision 5 replaces the Part 2 line "Do not make any one CLI or model provider mandatory…"; CLAUDE.md is updated in Phase A.

## Phases

Gate after every phase: `cd desk && npx tsc --noEmit`, `npm run desk:build`, `npm run doctor`, `npm run secret-scan`,
`npm test`, and unchanged `data/` and `engine-data/` timestamps after tests. A failed gate stops the run.

### A. Foundations and gaps
- G-00: move Part 1 of CLAUDE.md verbatim to `playbook/agent-rules.md`; point `os/pipeline/tailor.ts`, the engine
  agent prompt and skill text at it; CLAUDE.md keeps a pointer plus Part 2.
- Remove Codex (decision 5): `os/agent.ts`, `os/paths.ts`, `os/config.ts`, `os/schedule.ts`, `scripts/setup.mjs`, docs.
- G-09: email approvals become atomic: `pending → drafting → drafted`; failure returns to `pending` with the error.
- G-08: remove the `remote.only` sentence from `setup-context`.
- G-06, G-10: stale screen names and stale comments.
- G-15 Host-header allowlist; G-16 path checks with a trailing separator; G-17 narrow engine Bash rules.
- G-18 per decision 8.
- Queue kinds validated, including `hiring-manager`.
- Tests (Vitest) on a temp data root (`GIGGLEGIG_DATA_ROOT`): status transitions, intake/reset, no-send check,
  path/ID safety. Backup before any migration.
- Decision 15: general skill runs lose `create_draft`/`update_draft`.

Acceptance: each gap marked fixed in known-gaps.md; tests pass on temp data only.

### B. Windows support
- `os/platform.ts`: OS detection, pure-JS `which`, Claude CLI resolution incl. `.cmd` shims, detached spawn,
  `killTree(pid)` (by PID only), Python lookup.
- Replace Unix-only calls (`which`, `tar`, `unzip`, process-group kill, `/` path checks).
- Scheduler interface: launchd, Windows Task Scheduler, none; same five jobs.
- `scripts/setup.mjs` cross-platform; `.gitattributes`; EBUSY/EPERM retries; long-path doctor check.
- Decision 1 (bind), decision 4 (fastlane), decision 11 (Git for Windows).
- `npm run doctor` = platform checks, then the engine doctor.

Acceptance: Windows branches unit-tested with a forced platform. A native Windows run stays UNVERIFIED.

### C. Everything derives from the first resume
- `preferences.{country, locale, currency, seniority}` filled by `setup-context`, blank when unknown.
- Remove hard-coded country/currency/seniority from `os/`, the desk, playbook, skills and reviewer agents.
- Missing facts: `GET /api/profile/gaps`; answers saved through an allowlisted `preferences` settings route.
- Gmail acknowledgement per candidate (decision 14); browser profile per candidate.

Acceptance: no INR/LPA/India/en-IN/SDE-1/new-grad literals outside country-conditional tables; `preferenceRules`
tested with empty and filled preferences.

### D. More job sources
- `sources.rendered` (Playwright, robots.txt, per-host delay, page cap) and `sources.firecrawlApi`
  (`FIRECRAWL_API_KEY`, public URLs and title/location queries only).
- One source failing never breaks a scan (test). Extra public sources only after checking their terms.

### E. Email from the desk (revised)
- Emails prepared on the desk: copy buttons, Gmail compose link, file downloads; "Apply by email" from the tailored material.
- No Gmail draft and no send call in code; every Gmail write tool denied; the no-send test covers it.
- Fast lane steps switchable (decision 16).

### F. Assisted application fill
- "Prepare application": preview → click → headed Playwright window with the candidate's profile.
- Workday first, then Greenhouse, Lever, Ashby, SmartRecruiters, then a generic fallback.
- Sensitive and unknown fields stay blank and go on a desk checklist.
- Stop guard in code before any submit; hard stops (CAPTCHA, MFA, security questions, expired session, changed form,
  duplicate account) end in "needs you" with no retry.
- One-time codes: read once, in memory only, never logged.
- Mock-form test proves stop-before-submit.

### G. Human-in-the-loop controls
- External actions need an approved queue item; refused when `GIGGLEGIG_SCHEDULED=1`.
- `calendar.enabled` (decision 3). "Needs you" state (`runs.needs`, run status `needs-user`) visible on the desk.

### H. Docs
Per CLAUDE.md "Documentation maintenance", updated as each phase finishes.

## Changes at a glance
- New dev dependency: `vitest`. Playwright is reused from the engine.
- SQLite migration: `runs.needs TEXT` (backup first).
- New env: `GIGGLEGIG_DATA_ROOT`, `GIGGLEGIG_PLATFORM` (tests), `GIGGLEGIG_SCHEDULED`, `FIRECRAWL_API_KEY`.
- New config: `desk.lan`, `calendar.enabled`, `preferences.{country,locale,currency,seniority}`,
  `sources.rendered.*`, `sources.firecrawlApi.*`, `sources.gmailAlerts.senders`. Removed: `preferences.usdToInr`,
  Codex routes.

## UNVERIFIED at approval time
1. Gmail connector attachments by file reference in headless runs.
2. Permission-rule syntax for path-based `Read` denies.
3. `tar.exe` on the Windows target.
4. Playwright against the user's installed Chrome version.
5. Submit endpoints per application provider.
6. Terms and robots for each new source.
7. A native Windows run end to end.
