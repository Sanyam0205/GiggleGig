# Workflow

How the desk is used, screen by screen and flow by flow. Status names are defined in [data-model.md](data-model.md#statuses);
the processes behind each button are in [architecture.md](architecture.md).

## Starting the desk

1. `npm run setup` once. It installs engine and desk dependencies, **builds the desk**, creates `.venv` for JobSpy if
   Python 3.10+ is found, copies `.env.example` to `.env`, creates empty candidate folders and sets
   `core.hooksPath` ([scripts/setup.mjs](../scripts/setup.mjs)).
2. `npm run desk` starts the server on port 4321, on this computer only. With phone access on (Profile → Usage & data,
   or `node os/cli.ts serve --lan`) it also prints a `?t=<token>` URL for other devices on the network.
   If `desk/dist` is missing it returns HTTP 503 ([os/server.ts](../os/server.ts)).
3. For front-end work: `npm run desk:dev` (Vite on 5173, proxying `/api` and `/files` to 4321,
   [desk/vite.config.ts](../desk/vite.config.ts)), with `npm run desk` running alongside.

## Windows

The same commands work on native Windows 10 (1809+) and 11. Needed: Node 23.6+, Claude Code signed in, Git for Windows
(agent runs use its Git Bash), and optionally Python 3.10+. `npm run doctor` lists anything missing.
A native Windows run has not been verified yet ([known-gaps.md](known-gaps.md) G-23). Checklist for the first run:

1. `node --version` shows 23.6 or newer; `claude --version` works in a new terminal.
2. `git clone --recurse-submodules <repo>`; files check out with LF endings (`git ls-files --eol os/cli.ts` shows `w/lf`).
3. `npm run setup` finishes: engine and desk dependencies, desk build, `.venv\Scripts\python.exe`, `.env`.
4. `npm run doctor` prints `"ok": true`, with Claude Code, Git for Windows and the scheduler `taskscheduler` listed.
5. `npm test` passes.
6. `npm run desk` prints `http://localhost:4321` and "LAN access is off"; the desk opens in a browser.
7. Upload a PDF resume on Profile; intake finishes and the state becomes ready (this proves Python, Claude Code and Git Bash).
8. Press **Search now** on Review, then **Stop all agents** on Agents: every `node`/`claude` process the run started ends, and no others.
9. Profile → Usage & data → **Back up now** creates a `.db` and a `.tgz` in `data\backups`; `node os/cli.ts restore-backup <tgz>` works.
10. `npm run schedule:install` creates five tasks under "GiggleGig" in Task Scheduler; `npm run schedule:uninstall` removes them.

## Screens

Navigation is hash-based ([desk/src/App.tsx](../desk/src/App.tsx)). Old addresses redirect:
`matches→review`, `companies→find`, `pipeline/interviews→applications`, `sources/contacts→profile` (line 20).

| Screen | Route | What it shows / does |
|---|---|---|
| Today | `#/today` | "Waiting for you" (pending and approved slips), follow-ups due, next interview, new matches, **Search now** ([desk/src/views/Today.tsx](../desk/src/views/Today.tsx)) |
| Find | `#/find[/<company>]` | Company list, company detail, per-company search and research, "Where roles came from" ([desk/src/views/Find.tsx](../desk/src/views/Find.tsx), `Companies.tsx`) |
| Review | `#/review[/<job-id>]` | Filtered role list (Worth a look / Passed review / Evaluated / Everything), reader with **Evaluate**, **Tailor CV**, **Skip**, **Full JD**; multi-select **Evaluate** and **Tailor CVs**; **Search now** ([desk/src/views/Review.tsx](../desk/src/views/Review.tsx)) |
| Applications | `#/applications` | Applied pipeline, interview prep, **Back up now**, **Export CSV** ([desk/src/views/Applications.tsx](../desk/src/views/Applications.tsx)) |
| Profile | `#/profile/<tab>` | Tabs: Resume & preferences (upload, "Your rules" read-only), Sources & alerts, Contacts, Usage & data ([desk/src/views/Profile.tsx](../desk/src/views/Profile.tsx)) |
| Agents | `#/agents[/<run-id>]` and the "Agents" drawer | Run log with **Stop this run** and **Stop all agents** ([desk/src/views/Agents.tsx](../desk/src/views/Agents.tsx)). Not in the main nav; opened from the rail button. |
| Job sheet | `…/job/<id>` over any screen | History, runs, files, application kit, warm paths, referral draft ([desk/src/views/JobSheet.tsx](../desk/src/views/JobSheet.tsx)) |
| Slip sheet | `…/slip/<id>` over any screen | Reviewers, gaps, kit, **Approve / Reject / Save draft** ([desk/src/views/SlipSheet.tsx](../desk/src/views/SlipSheet.tsx)) |

**Needs you** (Profile → Resume & preferences) appears while the profile lacks a fact the app will not guess: country,
currency, level. Answers are saved through `POST /api/preferences`. The same panel asks the user to confirm that the Google
account connected to Claude Code belongs to this candidate; until then no mail is read and no draft is created
(`GET /api/profile/gaps`, `POST /api/gmail-ack`). A new candidate is asked again.

## Search

1. Review or Today → **Search now** → `POST /api/run/scout` → `node os/cli.ts scout --score` →
   `search()` ([os/server.ts](../os/server.ts), [os/cli.ts](../os/cli.ts)).
2. Every enabled source runs ([os/pipeline/scout.ts](../os/pipeline/scout.ts)). New postings pass a deterministic
   prefilter (title include/exclude, location, age) and are stored as `sourced` or `filtered`
   ([os/pipeline/ingest.ts](../os/pipeline/ingest.ts)).
3. While scouts run, triage runs every 90 s on untriaged `sourced` jobs; afterwards `engineScore()` triages up to 6 more
   passes ([os/pipeline/search.ts](../os/pipeline/search.ts), [os/engine/index.ts](../os/engine/index.ts)).
4. Triage FAIL/SKIP → `skipped`; PASS stays `sourced` with `triage.verdict = PASS` and appears under "New matches".
   A PASS on a partial job description is capped ([os/engine/triage.ts](../os/engine/triage.ts)).
5. Full evaluation does **not** run unless `engine.autoEvaluate` is true (default false).

Single sources can be run from Profile → Sources (`POST /api/run/scout/<source>`). **Rescreen** fetches full JDs and
reviews again ([os/pipeline/rescreen.ts](../os/pipeline/rescreen.ts)).

## Evaluate

1. Review → **Evaluate** (one role or up to 25 selected) → `node os/cli.ts evaluate <ids…>`
   ([os/server.ts](../os/server.ts)).
2. The job is claimed (`evaluating`), a report number is reserved in `pending_report`, and the engine's evaluation
   runs as the `evaluate:<spend tier>` route ([os/engine/evaluate.ts](../os/engine/evaluate.ts)).
3. Outcome ([os/engine/evaluate.ts](../os/engine/evaluate.ts)):
   - report written → status from `bucketFor()`: `Skip` → `skipped`; `Apply` or score ≥ 4.0 → `shortlisted`;
     score < 3.5 → `skipped`; otherwise `needs-referral` ([os/engine/reports.ts](../os/engine/reports.ts)).
   - worker reports a deal-breaker → `skipped`.
   - worker needs confirmation → back to `sourced` with `triage.blocked` holding the question; the user answers via
     `evaluate <id> --answer "…"`.
   - failure → back to the previous status.

## Tailor

1. Review → **Tailor CV** (or **Evaluate & tailor** when no report exists), or **Tailor CVs** for a selection →
   `node os/cli.ts tailor <ids…> [--notes …]`. Notes are capped at 600 chars ([os/server.ts](../os/server.ts)).
2. With the engine enabled, roles are tailored one at a time ([os/pipeline/tailor.ts](../os/pipeline/tailor.ts)):
   evaluate first if no report → status `tailoring` → engine renders a one-page PDF → `verify-cv-facts.mjs` must pass
   ([os/engine/tailor.ts](../os/engine/tailor.ts)).
3. The `cv-review` run asks three reviewer agents (ats-checker, recruiter-reviewer, hiring-manager-reviewer) to read
   `output/jobs/<id>/resume.md` and `jd.md`. If any says `fix` and `automation.reviseAfterReview` is not false, one
   revision runs under the same fact check.
4. A DOCX copy is attempted; `review.json` is written; an `application` queue item is created or refreshed; a phone
   alert is sent if alerts are on; the job moves to `awaiting-approval`.
5. On failure the job returns to its previous status.

## Approve and apply

Slip actions call `POST /api/queue/<id>/(approve|reject|done)` ([os/server.ts](../os/server.ts)):

| Action | Queue status | Job status | Side effects |
|---|---|---|---|
| Approve (application) | `approved` | `approved` | Desk shows "Open the apply page when you are ready" |
| **Prepare to send…** (`channel: email`) | `pending` until marked sent, then `done` | — | The desk shows to, subject and body with **Copy** buttons, **Open Gmail compose** (Gmail's own compose window with the text filled in), and download links for the CV and the job's files. The user attaches the files and sends from Gmail, then presses **I sent it: mark sent**. The app never creates a draft ([os/drafts.ts](../os/drafts.ts)) |
| Reject | `rejected` | application → `skipped` | — |
| Done | `done` | application → `applied`; referral → `referral-pending` | Contact `cold → requested`; `sequence.next` steps queued as `scheduled` follow-ups |

`scheduled` follow-ups become `pending` when `due_at` passes (`promoteDue()`, run by `briefing`, `followups`, `watch`).

## Assisted application fill

On an **approved** application slip, **Prepare application…** shows what will be filled (the profile's name, email, phone,
city, country, LinkedIn, website, GitHub), the CV that will be attached, and what is always left for you. **Open and fill**
then runs `node os/cli.ts fill <job-id> --approval <slip-id>` ([os/fill/fill.ts](../os/fill/fill.ts)):

1. A visible browser opens with this candidate's own browser profile (`data/browser/<id>/`), using the installed Chrome when
   there is one, so sign-ins you make there are kept for the next application.
2. On every page you open, empty fields the profile answers are typed in and the CV is attached. The app **never clicks**:
   you move through the form and press Submit yourself.
3. Always left blank: work authorization, visa or sponsorship, salary, notice period or start date, relocation,
   equal-opportunity and demographic questions, disability, criminal history, date of birth, citizenship or ID numbers,
   passwords and security questions, declarations, "how did you hear", lists to choose from, and anything the profile
   does not answer ([os/fill/fields.ts](../os/fill/fields.ts)).
4. It stops and says so (Today → **Stopped, needs you**) on a CAPTCHA, a sign-in page, a code it cannot read, the review
   page, a duplicate account, an expired session or a changed/closed posting. It never retries. A CAPTCHA, duplicate account,
   expired session or changed form ends the run.
5. A one-time sign-in code: once per run, and only if the Google account is confirmed, one quiet Gmail read fetches the
   newest code for that site; it is typed in and kept nowhere (no log, no summary).
6. `output/jobs/<id>/fill-log.json` lists, per page, the labels filled, the labels left (with why) and where it stopped.
   No values. The slip shows "Left blank last time" from it. The job's history notes the approved slip that opened it.

The window closes the run when you close it, or after 30 minutes.

## Roles that ask to apply by email

When a posting gives an address for applications (a `mailto:` apply link, or an address next to "apply" or "send your CV"),
the application slip shows **Apply by email…**. It prepares an email slip addressed there, with the tailored cover letter
as the body (empty if there is none) and the tailored CV as the suggested attachment (`emailApplication` in
[os/drafts.ts](../os/drafts.ts)). The user then sends it from Gmail as above.

## Resume intake

Profile → Resume & preferences → upload ([desk/src/views/Profile.tsx](../desk/src/views/Profile.tsx),
[os/server.ts](../os/server.ts)):

1. Validation: extension `.pdf/.docx/.txt/.md`, 1 byte to 5 MB, PDF magic `%PDF-`, DOCX must be a zip with
   `[Content_Types].xml` and `word/document.xml`. PDF and DOCX are converted to text locally with Python.
2. "Start a new candidate" requires typing `NEW CANDIDATE` (checked in the desk and on the server).
3. `stopAll()` ends every running agent; a backup is taken (`before-new-candidate` or `before-resume-update`).
4. Candidate state → `intake`. **Update**: `resetProfile()`. **New candidate**: `resetCandidateWorkspace()`. See
   [data-model.md](data-model.md#what-each-reset-clears).
5. The resume is saved to `engine-data/inbox/<random>.<ext>` (mode 0600) and `node os/cli.ts intake <file> [--update]` starts.
6. `intake()` runs the `setup-context` skill, then checks ([os/pipeline/intake.ts](../os/pipeline/intake.ts)):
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
| Profile upload, "Start a new candidate" | `resetCandidateWorkspace()`; the previous candidate's backups and archive move to `data/quarantine/` |
| `POST /api/quarantine/purge` with `{"confirm":"PURGE"}` | Deletes every previous candidate's quarantined data for good |

## Stopped, needs you

A run that cannot continue without you ends with status `needs-user` and a reason (`runs.needs`). Today lists them under
**Stopped, needs you** until you press **Done** (`POST /api/runs/<id>/dismiss`).

## Stopping work

- **Stop this run** → `POST /api/runs/<id>/stop`. A pipeline run (its `pid` equals its `owner_pid`) stops with every
  agent it owns; an agent run stops alone. Jobs left in `tailoring` go back to `shortlisted`
  ([os/server.ts](../os/server.ts)).
- **Stop all agents** → `POST /api/stop`.

## Other flows

- **Company search** (Find): `POST /api/company-search` → `node os/cli.ts company "<name>"` ([os/pipeline/company.ts](../os/pipeline/company.ts)).
- **Company research**, **application kit**, **referral ask**: desk buttons run the `company-research`,
  `application-kit` and `referral-request` skills ([os/server.ts](../os/server.ts)).
- **Briefing** (`npm run briefing`): update check → search → tailor (auto mode only) → tracker sync → housekeeping →
  calendar → inbox → due follow-ups. One failing step does not stop the rest ([os/cli.ts](../os/cli.ts)).
- **Fast lane** (`fastlane.enabled`, off by default; Profile → Sources & alerts): runs the steps switched on in
  `fastlane.steps`, in this order: find fresh postings, review again partial ones, quick review, full evaluation (up to
  `engine.evaluateFastlane`), alert, tailor strong fresh matches, draft application-form answers, prepare emails for roles
  that ask to apply by email. At most `fastlane.maxPerStep` (2) CVs, kits or emails per run. Defaults: find and quick review
  only ([os/pipeline/fastlane.ts](../os/pipeline/fastlane.ts)).
- **Inbox** (`inbox.enabled`, and only after the Google account is confirmed): reads Gmail, records threads in `inbox_seen`, moves jobs to `rejected`, `offer`,
  `interviewing` or `applied` ([os/pipeline/inbox.ts](../os/pipeline/inbox.ts)).
- **Calendar** (`calendar.enabled`, off by default, and only after the Google account is confirmed): reads Google Calendar, upserts `interviews`, moves jobs to `interviewing`, runs `interview-prep` for
  rounds in the next 48 h with no prep yet ([os/pipeline/calendar.ts](../os/pipeline/calendar.ts)).
