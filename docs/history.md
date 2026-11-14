# History

Completed work, newest first. Seeded from `git log` on 2026-11-12; details come from each commit's file list
(`git show --stat <hash>`). Later entries move here from [STATUS.md](STATUS.md) when a phase is done.

## 2026-11-14 · uncommitted · Closed and pay-to-apply roles
- BeBee roles are filtered at ingest (`prefilter`, `os/pipeline/ingest.ts`); rows already stored are not re-filtered.
- LinkedIn roles that say "no longer accepting applications" are skipped before triage (`os/pipeline/jd.ts`) and by `node os/cli.ts closed`,
  also a daily briefing step. Unverified on a real closed page (G-35).

## 2026-11-12 · uncommitted · Phases F and G: assisted fill and human-in-the-loop controls
- "Prepare application" on an approved slip: Playwright with a per-candidate browser profile fills contact fields and attaches
  the CV; never clicks; sensitive fields left with a checklist; stops on CAPTCHA, sign-in, codes, review page, duplicates,
  expired sessions and changed forms. One quiet Gmail read for a one-time code. Labels-only `fill-log.json`.
- `needs-user` run status with `runs.needs` (migration, backup first); "Stopped, needs you" on Today.
- External actions only from a click: fill refuses scheduled runs; approvals recorded in the job history. 154 tests.

## 2026-11-12 · uncommitted · Phase E: email from the desk, and fast lane steps
- Attachment spike (one real draft attempt to the owner's address, approved): the Gmail connector rejected the file; nothing was created.
- Owner's decision: no Gmail drafts. The Phase A draft path was removed; `create_draft` is denied everywhere. Email slips are prepared
  for copying into Gmail (copy buttons, Gmail compose link, file downloads); "Apply by email" prepares one from the tailored material.
- Fast lane: every in-app step is a switch (`fastlane.steps`); defaults find and quick review only. 143 tests.

## 2026-11-12 · uncommitted · Phase D: more job sources
- `os/sources/rendered.ts`: career pages that need a browser (Playwright from the engine), for target companies marked `render: true`.
- `os/sources/firecrawl-api.ts`: Firecrawl search API with the owner's key; sends role titles and locations only.
- `os/sources/polite.ts`: public-URL check, robots.txt, per-host pacing. Both sources are toggles on the Sources screen.
- Tests block the network and never load `.env` (after one test run made live Firecrawl calls, G-29). 140 tests.

## 2026-11-12 · uncommitted · Phase C: everything derives from the profile
- `preferences.country/locale/currency/seniority`; `os/locale.ts`; pay floor only in the candidate's currency; no fixed "senior = disqualify" rule.
- Sources, desk, playbook, 9 skills and 2 reviewer agents lost their India / INR / entry-level assumptions; neutral defaults; single-country boards added at intake.
- "Needs you" on Profile asks for blank facts (`/api/profile/gaps`, `/api/preferences`); Google account confirmed once per candidate.
- `calendar.enabled` (default off). Engine name removed from skill, playbook and CLI text.
- `playbook/resume-rules.md` rewritten without a past candidate's facts (G-25). 123 tests, including a load-every-module test.

## 2026-11-12 · uncommitted · Phase B: Windows support
- `os/platform.ts`: program lookup without `which`, `.cmd` shim unwrapping, kill-by-PID tree, `tar` path, venv/browser paths.
- Scheduler backends: launchd, Windows Task Scheduler, none; scheduled jobs carry `GIGGLEGIG_SCHEDULED=1` (`os/schedule.ts`).
- Server binds `127.0.0.1`; LAN access is opt-in (`desk.lan`, `serve --lan`, "Phone access" on Profile). Fastlane default off.
- `npm run doctor` now checks the platform first (`os/doctor.ts`). `scripts/setup.mjs` is cross-platform; `.gitattributes` added.
- `unzip` dependency removed (DOCX validated in `os/extract_docx.py`). 57 tests.

## 2026-11-12 · uncommitted · Phase A: foundations and gaps
- Agent rules moved to `playbook/agent-rules.md` (G-00); CLAUDE.md imports them.
- Codex support removed; one Claude model per role, with built-in per-role defaults (`os/agent.ts`, `os/config.ts`).
- Email slips are atomic: `pending → drafting → drafted` (`os/drafts.ts`, G-09). General skill runs lost the draft tool.
- Host-header allowlist and inside-folder checks (`os/guard.ts`, G-15, G-16); engine agents limited to named engine scripts (G-17).
- "Start a new candidate" quarantines the previous candidate's data; purge with typed confirmation (G-18).
- Queue kinds validated, including `hiring-manager`. Backup before any schema migration.
- Vitest added: 39 tests on a temporary data root (`GIGGLEGIG_DATA_ROOT`).
- Stale screen names and comments fixed (G-06, G-08, G-10).

## 2026-11-05 · `e4418c9` · Design and Engine changes
75 files, +2101 / −3445.
- Desk restructured into Today / Find / Review / Applications / Profile: added `views/Find.tsx`, `Review.tsx`,
  `Applications.tsx`, `Profile.tsx`; removed `views/Matches.tsx`, `Pipeline.tsx`; one theme (`themes/vacant.css`) replaced four;
  added `theme.ts`, `parts/Usage.tsx`, `parts/Classified.tsx`, `parts/platform.ts`.
- Added backup/restore/export (`os/backup.ts`), duplicate merging (`os/pipeline/dedupe.ts`), full-JD fetching
  (`os/pipeline/jd.ts`), re-review on full JDs (`os/pipeline/rescreen.ts`), and DOCX output (`os/html_to_docx.py`).
- Engine bridge updated (`os/engine/run.ts`, `sync.ts`, `tailor.ts`, `triage.ts`).
- Local design notes and bakeoff scripts removed from git and git-ignored.

## 2026-11-05 · `9c5fc59` · Current version and settings
35 files, +724 / −101.
- Added the combined scout-and-triage `search()` (`os/pipeline/search.ts`), PDF text extraction for uploads
  (`os/extract_pdf.py`), startup and remote boards (`os/sources/startups.ts`) and the Firecrawl scout
  (`os/sources/firecrawl.ts`, `.mcp.json`).
- Updated agent routing, config defaults, reset and scheduler.

## 2026-11-01 · `681610e` · GiggleGig v1 - Local Claude Only Setup
138 files, +12510.
- Initial import: desk, `os/` API/CLI/pipelines/sources/engine bridge, 22 skills, 4 reviewer agents, playbook,
  `scripts/setup.mjs`, `scripts/secret-scan.mjs` with the pre-commit hook, and the engine submodule.
