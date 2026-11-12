# Workflow

How the desk is used, screen by screen and flow by flow. Status names are defined in [data-model.md](data-model.md#statuses);
the processes behind each button are in [architecture.md](architecture.md).

## Starting the desk

1. `npm run setup` once. It installs engine and desk dependencies, **builds the desk**, creates `.venv` for JobSpy if
   Python 3.10+ is found, copies `.env.example` to `.env`, creates empty candidate folders and sets
   `core.hooksPath` ([scripts/setup.mjs](../scripts/setup.mjs)).
2. `npm run desk` starts the server on port 4321 ([os/server.ts:744-748](../os/server.ts#L744-L748)). It prints a
   localhost URL and, if a LAN IPv4 address exists, a `?t=<token>` URL for other devices.
   If `desk/dist` is missing it returns HTTP 503 ([os/server.ts:737-740](../os/server.ts#L737-L740)).
3. For front-end work: `npm run desk:dev` (Vite on 5173, proxying `/api` and `/files` to 4321,
   [desk/vite.config.ts](../desk/vite.config.ts)), with `npm run desk` running alongside.

## Screens

Navigation is hash-based ([desk/src/App.tsx:55-60](../desk/src/App.tsx#L55-L60)). Old addresses redirect:
`matches→review`, `companies→find`, `pipeline/interviews→applications`, `sources/contacts→profile` (line 20).

| Screen | Route | What it shows / does |
|---|---|---|
| Today | `#/today` | "Waiting for you" (pending and approved slips), follow-ups due, next interview, new matches, **Search now** ([desk/src/views/Today.tsx](../desk/src/views/Today.tsx)) |
| Find | `#/find[/<company>]` | Company list, company detail, per-company search and research, "Where roles came from" ([desk/src/views/Find.tsx](../desk/src/views/Find.tsx), `Companies.tsx`) |
| Review | `#/review[/<job-id>]` | Filtered role list (Worth a look / Passed review / Evaluated / Everything), reader with **Evaluate**, **Tailor CV**, **Skip**, **Full JD**; multi-select **Evaluate** and **Tailor CVs**; **Search now** ([desk/src/views/Review.tsx](../desk/src/views/Review.tsx)) |
| Applications | `#/applications` | Applied pipeline, interview prep, **Back up now**, **Export CSV** ([desk/src/views/Applications.tsx](../desk/src/views/Applications.tsx)) |
| Profile | `#/profile/<tab>` | Tabs: Resume & preferences (upload, "Your rules" read-only), Sources & alerts, Contacts, Usage & data ([desk/src/views/Profile.tsx:9-12](../desk/src/views/Profile.tsx#L9-L12)) |
| Agents | `#/agents[/<run-id>]` and the "Agents" drawer | Run log with **Stop this run** and **Stop all agents** ([desk/src/views/Agents.tsx](../desk/src/views/Agents.tsx)). Not in the main nav; opened from the rail button. |
| Job sheet | `…/job/<id>` over any screen | History, runs, files, application kit, warm paths, referral draft ([desk/src/views/JobSheet.tsx](../desk/src/views/JobSheet.tsx)) |
| Slip sheet | `…/slip/<id>` over any screen | Reviewers, gaps, kit, **Approve / Reject / Save draft** ([desk/src/views/SlipSheet.tsx](../desk/src/views/SlipSheet.tsx)) |

Preferences in "Your rules" are displayed, not edited, on the desk: `POST /api/settings` accepts only `automation`,
`source`, `jobspySites`, `alerts`, `fastlane` and `inbox` ([os/server.ts:642-658](../os/server.ts#L642-L658)).
UNVERIFIED: how the user is expected to edit `preferences` (presumably by hand in `config/search.json`).

## Search

1. Review or Today → **Search now** → `POST /api/run/scout` → `node os/cli.ts scout --score` →
   `search()` ([os/server.ts:572](../os/server.ts#L572), [os/cli.ts:60-66](../os/cli.ts#L60-L66)).
2. Every enabled source runs ([os/pipeline/scout.ts](../os/pipeline/scout.ts)). New postings pass a deterministic
   prefilter (title include/exclude, location, age) and are stored as `sourced` or `filtered`
   ([os/pipeline/ingest.ts:75](../os/pipeline/ingest.ts#L75)).
3. While scouts run, triage runs every 90 s on untriaged `sourced` jobs; afterwards `engineScore()` triages up to 6 more
   passes ([os/pipeline/search.ts](../os/pipeline/search.ts), [os/engine/index.ts](../os/engine/index.ts)).
4. Triage FAIL/SKIP → `skipped`; PASS stays `sourced` with `triage.verdict = PASS` and appears under "New matches".
   A PASS on a partial job description is capped ([os/engine/triage.ts:62-68](../os/engine/triage.ts#L62-L68)).
5. Full evaluation does **not** run unless `engine.autoEvaluate` is true (default false).

Single sources can be run from Profile → Sources (`POST /api/run/scout/<source>`). **Rescreen** fetches full JDs and
reviews again ([os/pipeline/rescreen.ts](../os/pipeline/rescreen.ts)).

## Evaluate

1. Review → **Evaluate** (one role or up to 25 selected) → `node os/cli.ts evaluate <ids…>`
   ([os/server.ts:484-487, 528-532](../os/server.ts#L484-L532)).
2. The job is claimed (`evaluating`), a report number is reserved in `pending_report`, and the engine's evaluation
   runs as the `evaluate:<spend tier>` route ([os/engine/evaluate.ts:81-111](../os/engine/evaluate.ts#L81-L111)).
3. Outcome ([os/engine/evaluate.ts:122-148](../os/engine/evaluate.ts#L122-L148)):
   - report written → status from `bucketFor()`: `Skip` → `skipped`; `Apply` or score ≥ 4.0 → `shortlisted`;
     score < 3.5 → `skipped`; otherwise `needs-referral` ([os/engine/reports.ts:42-47](../os/engine/reports.ts#L42-L47)).
   - worker reports a deal-breaker → `skipped`.
   - worker needs confirmation → back to `sourced` with `triage.blocked` holding the question; the user answers via
     `evaluate <id> --answer "…"`.
   - failure → back to the previous status.

## Tailor

1. Review → **Tailor CV** (or **Evaluate & tailor** when no report exists), or **Tailor CVs** for a selection →
   `node os/cli.ts tailor <ids…> [--notes …]`. Notes are capped at 600 chars ([os/server.ts:480-483](../os/server.ts#L480-L483)).
2. With the engine enabled, roles are tailored one at a time ([os/pipeline/tailor.ts:52-61](../os/pipeline/tailor.ts#L52-L61)):
   evaluate first if no report → status `tailoring` → engine renders a one-page PDF → `verify-cv-facts.mjs` must pass
   ([os/engine/tailor.ts](../os/engine/tailor.ts)).
3. The `cv-review` run asks three reviewer agents (ats-checker, recruiter-reviewer, hiring-manager-reviewer) to read
   `output/jobs/<id>/resume.md` and `jd.md`. If any says `fix` and `automation.reviseAfterReview` is not false, one
   revision runs under the same fact check.
4. A DOCX copy is attempted; `review.json` is written; an `application` queue item is created or refreshed; a phone
   alert is sent if alerts are on; the job moves to `awaiting-approval`.
5. On failure the job returns to its previous status.

## Approve and apply

Slip actions call `POST /api/queue/<id>/(approve|reject|done)` ([os/server.ts:267-307](../os/server.ts#L267-L307)):

| Action | Queue status | Job status | Side effects |
|---|---|---|---|
| Approve (application) | `approved` | `approved` | Desk shows "Open the apply page when you are ready" |
| Approve (`channel: email`) | `approved` → `done` once the draft exists | — | `gmail-draft` agent creates a Gmail draft (see [known-gaps.md](known-gaps.md) G-09) |
| Reject | `rejected` | application → `skipped` | — |
| Done | `done` | application → `applied`; referral → `referral-pending` | Contact `cold → requested`; `sequence.next` steps queued as `scheduled` follow-ups |

`scheduled` follow-ups become `pending` when `due_at` passes (`promoteDue()`, run by `briefing`, `followups`, `watch`).

## Resume intake

Profile → Resume & preferences → upload ([desk/src/views/Profile.tsx:41-45](../desk/src/views/Profile.tsx#L41-L45),
[os/server.ts:573-630](../os/server.ts#L573-L630)):

1. Validation: extension `.pdf/.docx/.txt/.md`, 1 byte to 5 MB, PDF magic `%PDF-`, DOCX must be a zip with
   `[Content_Types].xml` and `word/document.xml`. PDF and DOCX are converted to text locally with Python.
2. "Start a new candidate" requires typing `NEW CANDIDATE` (checked in the desk and on the server).
3. `stopAll()` ends every running agent; a backup is taken (`before-new-candidate` or `before-resume-update`).
4. Candidate state → `intake`. **Update**: `resetProfile()`. **New candidate**: `resetCandidateWorkspace()`. See
   [data-model.md](data-model.md#what-each-reset-clears).
5. The resume is saved to `engine-data/inbox/<random>.<ext>` (mode 0600) and `node os/cli.ts intake <file> [--update]` starts.
6. `intake()` runs the `setup-context` skill, then checks ([os/pipeline/intake.ts:16-29](../os/pipeline/intake.ts#L16-L29)):
   required files rewritten after the start time, `cv.md` ≥ 200 chars, non-empty `queries` and `titleInclude`,
   `validate-profile.mjs` passes, and the engine doctor reports no missing onboarding.
7. Pass → `syncPortals()`, state `ready`. Fail → state `failed` with the reason, plus a phone alert.

`node os/cli.ts restore-profile [folder]` copies an archived profile back and sets state `ready`; jobs are not restored.

## Reset and restore

| Command | Effect |
|---|---|
| `node os/cli.ts backup [--list]` / desk **Back up now** | DB copy (`VACUUM INTO`) + tarball of profile paths, newest 10 kept |
| `node os/cli.ts restore-backup <file>` | Backs up first, then restores a `.tgz` profile or a `.db` (stop the desk first) |
| `node os/cli.ts export` / desk **Export** | `data/exports/applications-<date>.csv` and `.md` |
| Profile upload, "Update resume" | `resetProfile()` |
| Profile upload, "Start a new candidate" | `resetCandidateWorkspace()` |

## Stopping work

- **Stop this run** → `POST /api/runs/<id>/stop`. A pipeline run (its `pid` equals its `owner_pid`) stops with every
  agent it owns; an agent run stops alone. Jobs left in `tailoring` go back to `shortlisted`
  ([os/server.ts:198-217](../os/server.ts#L198-L217)).
- **Stop all agents** → `POST /api/stop`.

## Other flows

- **Company search** (Find): `POST /api/company-search` → `node os/cli.ts company "<name>"` ([os/pipeline/company.ts](../os/pipeline/company.ts)).
- **Company research**, **application kit**, **referral ask**: desk buttons run the `company-research`,
  `application-kit` and `referral-request` skills ([os/server.ts:499-514](../os/server.ts#L499-L514)).
- **Briefing** (`npm run briefing`): update check → search → tailor (auto mode only) → tracker sync → housekeeping →
  calendar → inbox → due follow-ups. One failing step does not stop the rest ([os/cli.ts:35-52](../os/cli.ts#L35-L52)).
- **Fastlane**: light scout of tier-≤`fastlane.tier` targets, score, evaluate up to `engine.evaluateFastlane`, alert;
  auto-tailors at most 2 roles only in auto mode ([os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)).
- **Inbox** (`inbox.enabled`): reads Gmail, records threads in `inbox_seen`, moves jobs to `rejected`, `offer`,
  `interviewing` or `applied` ([os/pipeline/inbox.ts:61-81](../os/pipeline/inbox.ts#L61-L81)).
- **Calendar**: reads Google Calendar, upserts `interviews`, moves jobs to `interviewing`, runs `interview-prep` for
  rounds in the next 48 h with no prep yet ([os/pipeline/calendar.ts](../os/pipeline/calendar.ts)).
