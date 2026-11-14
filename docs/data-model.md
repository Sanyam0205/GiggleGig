# Data model

The schema is created and migrated at import time in [os/db.ts](../os/db.ts): `CREATE TABLE IF NOT EXISTS` (lines 11–116),
then a list of `ALTER TABLE` / `CREATE` statements whose errors are ignored when already applied (lines 119–143).
There is no migration version table. Agents must use `node os/cli.ts` rather than writing SQL ([CLAUDE.md](../CLAUDE.md)).

## Tables

There are 9 tables: 8 in the base schema plus `inbox_seen`, which is added by a migration.

### `jobs`
One row per posting.

| Column | Notes |
|---|---|
| `id` | 12-hex-char hash. Manual jobs: SHA-1 of `manual\|<url>` ([os/store.ts](../os/store.ts) `addManualJob`); adopted engine reports: `co<NNNN>` padded ([os/engine/sync.ts](../os/engine/sync.ts)) |
| `dedupe_key` (UNIQUE), `url_key` | Normalized company\|title\|location, and a per-posting URL key (indexed) |
| `source`, `sources` | First source tag, and a JSON array of every source that surfaced it |
| `company`, `title`, `location`, `remote`, `url`, `apply_url`, `description`, `salary_min`, `salary_max`, `currency`, `posted_at` | Posting fields |
| `first_seen`, `last_seen`, `updated_at` | Timestamps |
| `status`, `filter_reason` | Desk status (below) and why the prefilter dropped it |
| `fit_score`, `fit` | 0–100 score and its JSON (legacy scorer, or `score5 × 20` from the engine) |
| `triage` | JSON `{verdict, score, reason, at, jd, blocked?}` |
| `report_num`, `report_path`, `pending_report` | Engine report link; `pending_report` is reserved during evaluation |
| `score5`, `decision`, `confidence`, `legitimacy`, `archetype`, `summary` | From the engine report's machine summary |
| `engine_status` | Tracker state mirrored from `applications.md` |
| `jd_status`, `jd_source` | `full` / `partial` / `missing`, and where the description came from |
| `notified_at` | When a phone alert was sent ([os/notify.ts](../os/notify.ts)) |

### `job_history`
`(job_id → jobs ON DELETE CASCADE, status, note, ts)`. One row per `setJobStatus()` call ([os/db.ts](../os/db.ts)).

### `runs`
One row per agent or pipeline run: `agent`, `job_id`, `status` (`running | done | failed | stopped | needs-user`), `model`,
`provider`, timing, `turns`, `cost_usd`, `summary`, `error`, `session_id`, `pid`, `owner_pid`, `needs` (why a
`needs-user` run waits for the user). Runs marked `quiet` (the one-time-code read) store no text, no tool arguments and no summary.

### `events`
`(run_id → runs ON DELETE CASCADE, ts, type, text)`. `type` is `tool | text | log | error`. Text is clipped to 4000
chars ([os/agent.ts](../os/agent.ts)).

### `queue`
Items waiting on the user: `kind`, `job_id → jobs (CASCADE)`, `contact_id → contacts (SET NULL)`, `title`, `body` (JSON),
`status`, `due_at`, `created_at`, `decided_at`.

- `kind`: one of `QUEUE_KINDS` in [os/store.ts](../os/store.ts): `application`, `referral`, `connection`, `email`, `followup`, `thank-you`,
  `hiring-manager`. `addQueue()` refuses any other kind.
- `status`: `scheduled → pending → approved → done`, or `rejected`. Email slips go `pending → done` when the user marks
  them sent after sending from Gmail. An email slip's body holds `to`, `subject`, `body` and `attachments` (paths inside the
  job's folder); `purpose: "application"` marks one prepared for a role that asks to apply by email. See [workflow.md](workflow.md#approve-and-apply).

### `contacts`
`company`, `name`, `role`, `linkedin`, `email`, `relationship` (`cold | requested | connected | warm | referrer`),
`last_contact_at`, `notes`. Imported LinkedIn connections start as `connected` ([os/contacts.ts](../os/contacts.ts)).

### `interviews`
`job_id → jobs (CASCADE)`, `round`, `scheduled_at`, `calendar_id` (UNIQUE), `prep_path`, `debrief_path`, `scores` (JSON per
question). Written by calendar sync, the inbox watcher and `cli interview add|grades`.

### `kv`
Key/value settings and state. Keys used in code:

| Key | Purpose |
|---|---|
| `candidate` | `{state: none \| intake \| failed \| ready, at, error}` ([os/db.ts](../os/db.ts)) |
| `desk_token` | LAN token ([security.md](security.md)) |
| `browser_profile` | Id of the active candidate's browser profile folder under `data/browser/`; deleted on every new candidate |
| `gmail_ack` | The user confirmed the connected Gmail account belongs to the active candidate; deleted on every new candidate |
| `ntfy_topic` | Random phone-alert topic |
| `limits:claude` | Claude's last rate-limit status |
| `quota:jsearch:<month>` | JSearch calls used this month |
| `engine_update` | Last engine update check |
| `lock:<name>` | Cross-process lock holder PID |
| `tracked:<job-id>` | Applied job already added to the tracker |

### `inbox_seen`
`(thread_id PK, kind, company, job_id, summary, ts)`. Gmail threads already handled by the inbox watcher
([os/db.ts](../os/db.ts), [os/pipeline/inbox.ts](../os/pipeline/inbox.ts)).

## Statuses

The 17 desk statuses, in order ([os/store.ts](../os/store.ts)):
`sourced`, `evaluating`, `shortlisted`, `needs-referral`, `tailoring`, `awaiting-approval`, `approved`, `applied`,
`referral-pending`, `referred`, `interviewing`, `offer`, `accepted`, `rejected`, `withdrawn`, `skipped`, `filtered`.

`node os/cli.ts status` and `POST /api/jobs/<id>/status` accept any of the 17. The only check is membership in the
list; there is no transition table.

### Transitions made by code

| From | To | Trigger | Where |
|---|---|---|---|
| (new) | `sourced` / `filtered` | Ingest + prefilter | [os/pipeline/ingest.ts](../os/pipeline/ingest.ts) |
| `filtered` | `sourced` | Same role reappears in a location that passes | [os/pipeline/ingest.ts](../os/pipeline/ingest.ts) |
| `sourced` | `skipped` | Triage FAIL or SKIP | [os/engine/triage.ts](../os/engine/triage.ts) |
| `skipped` | `sourced` | Rescreen | [os/pipeline/rescreen.ts](../os/pipeline/rescreen.ts) |
| any | `evaluating` | Evaluation claims the job | [os/engine/evaluate.ts](../os/engine/evaluate.ts) |
| `evaluating` | `shortlisted` / `needs-referral` / `skipped` | Report → `bucketFor()` | [os/engine/evaluate.ts](../os/engine/evaluate.ts), [os/engine/reports.ts](../os/engine/reports.ts) |
| `evaluating` | `skipped` | Worker reports a deal-breaker | [os/engine/evaluate.ts](../os/engine/evaluate.ts) |
| `evaluating` | `sourced` | Needs confirmation, or failure from `sourced` | [os/engine/evaluate.ts](../os/engine/evaluate.ts) |
| `sourced` | `shortlisted` / `needs-referral` / `skipped` | Legacy scorer vs `thresholds.apply` / `skip` | [os/pipeline/score.ts](../os/pipeline/score.ts) |
| any | `tailoring` | Tailor starts | [os/engine/tailor.ts](../os/engine/tailor.ts), [os/pipeline/tailor.ts](../os/pipeline/tailor.ts) |
| `tailoring` | `awaiting-approval` | CV rendered, slip queued | `tailorWithEngine`, `markTailored` ([os/store.ts](../os/store.ts)) |
| `tailoring` | previous status (or `shortlisted`) | Tailor fails or is stopped | [os/server.ts](../os/server.ts) |
| `evaluating` / `tailoring` (stale > 2 min, no live run) | `sourced` or `bucketFor()` | `reap()` | [os/server.ts](../os/server.ts) |
| `awaiting-approval` | `approved` | Slip approved | [os/server.ts](../os/server.ts) |
| any (application slip) | `skipped` | Slip rejected | [os/server.ts](../os/server.ts) |
| any (application slip) | `applied` | Slip marked done | [os/server.ts](../os/server.ts) |
| any (referral slip) | `referral-pending` | Referral marked done | [os/server.ts](../os/server.ts) |
| `approved` / `awaiting-approval` | `applied` | Confirmation email | [os/pipeline/inbox.ts](../os/pipeline/inbox.ts) |
| any | `interviewing` | Interview/assessment email or calendar event | [os/pipeline/inbox.ts](../os/pipeline/inbox.ts), [os/pipeline/calendar.ts](../os/pipeline/calendar.ts) |
| any | `rejected` / `offer` | Rejection / offer email | [os/pipeline/inbox.ts](../os/pipeline/inbox.ts) |
| any | per `FROM_ENGINE` | Tracker sync | [os/engine/sync.ts](../os/engine/sync.ts) |

`referred`, `withdrawn` and `accepted` are set only by the user or by tracker sync.

## Tracker mirror

The engine's Markdown tracker `engine-data/data/applications.md` and the `jobs` table are synchronized both ways
([os/engine/sync.ts](../os/engine/sync.ts)).

**Desk → tracker** (`TO_ENGINE`, lines 13–17). A `statusHooks` listener runs on every `setJobStatus` for a job that has
a report, and calls the engine's `set-status.mjs`:

| Desk status | Tracker state |
|---|---|
| `shortlisted`, `needs-referral`, `awaiting-approval`, `approved` | `Evaluated` |
| `applied` | `Applied` |
| `interviewing` | `Interview` |
| `offer` | `Offer` |
| `accepted` | `Hired` |
| `rejected` | `Rejected` |
| `withdrawn` | `Discarded` |
| `skipped` | `SKIP` |
| `referral-pending`, `referred` | (not mirrored) |

When a job becomes `applied` without a report, `trackApplied()` reserves a report number and adds a plain tracker row.

**Tracker → desk** (`FROM_ENGINE`, lines 20–23), via `syncFromTracker()`: every 30 s in the server, in the briefing,
and with `cli engine sync`:

| Tracker state | Desk status |
|---|---|
| `Evaluated` | (unchanged) |
| `Applied`, `Responded` | `applied` |
| `Assessment`, `Interview` | `interviewing` |
| `Offer` | `offer` |
| `Hired` | `accepted` |
| `Rejected` | `rejected` |
| `Discarded` | `withdrawn` |
| `SKIP` | `skipped` |

A tracker row whose report has no job yet is adopted as a new `jobs` row. Rows with an in-flight `pending_report` are skipped.

## Files

### Candidate-owned (rewritten by intake)
The list in `CANDIDATE_FILES` ([os/reset.ts](../os/reset.ts)):

- `engine-data/`: `cv.md`, `article-digest.md`, `voice-dna.md`, `config/profile.yml`, `config/cv-facts.json`,
  `modes/_profile.md`, `modes/_brief.md`, `modes/_custom.md`, `interview-prep/story-bank.md`
- `context/`: `base-resume.json`, `experience-library.md`, `career-plan.md`, `qa-master.md`, `target-companies.json`

Also candidate-specific but **not** in that list: `engine-data/portals.yml` (refreshed by `syncPortals()`), the search keys
in `config/search.json` that `setup-context` refreshes ([config.md](config.md#what-intake-keeps-vs-refreshes)), and the raw
upload in `engine-data/inbox/`.

### Generated

| Path | Contents |
|---|---|
| `output/jobs/<id>/` | `jd.md`, `resume.json/.md/.html/.pdf`, `review.json`, `application.json`, `fill-log.json` (labels only), `cover-letter.md`, `work-product.md`, `outreach.md`, `negotiation.md` ([os/server.ts](../os/server.ts)) |
| `output/companies/`, `output/salary/`, `output/base/`, `output/linkedin-audit.md` | Skill outputs |
| `engine-data/reports/`, `engine-data/output/`, `engine-data/jds/`, `engine-data/batch/` | Engine reports, CVs, JD captures, batch files |
| `engine-data/data/` | `applications.md`, `pipeline.md`, `status-log.tsv`, `scan-history.tsv`, `pdf-index.tsv`, `blacklist.md` |
| `data/` | `jobs.db`, `backups/`, `previous-candidate/`, `exports/`, `logs/`, `browser/` (per-candidate browser profiles with live sign-ins), `quarantine/`, `schedule/` (Windows) |

## What each reset clears

| | Update resume (`resetProfile`, [os/reset.ts](../os/reset.ts)) | New candidate (`resetCandidateWorkspace`, [os/reset.ts](../os/reset.ts)) |
|---|---|---|
| Backup to `data/backups/` first | yes (server) | yes (server); that backup is then quarantined with the rest |
| Candidate files | Moved to `data/previous-candidate/<stamp>/`; `target-companies.json` and `qa-master.md` copied and kept in place | All moved to `data/previous-candidate/<stamp>/`, then into quarantine |
| `data/backups/`, `data/previous-candidate/`, `data/exports/`, `data/browser/` | Kept | Moved to `data/quarantine/<stamp>/`; "Purge previous candidate" deletes it |
| `engine-data/inbox/` | Emptied | Removed and recreated |
| DB: `queue`, `interviews`, `inbox_seen`, `job_history`, `jobs`, `events`, `runs`, `contacts` | Kept | Deleted (`secure_delete`, then `VACUUM`) |
| `kv` | Kept | `engine_update` and `gmail_ack` deleted; token, topic, quotas, limits kept |
| `output/jobs/`, `output/base/` | Kept | Deleted |
| `engine-data/reports/`, `output/`, `jds/`, `batch/` | Kept | Deleted |
| `engine-data/data/*` | Kept | Tracker, pipeline and blacklist rewritten empty; `status-log.tsv`, `scan-history.tsv`, `pdf-index.tsv` deleted |
| `config/search.json` | Not touched by reset; search keys refreshed by `setup-context` | Same |
| `output/companies/`, `output/salary/`, `output/linkedin-audit.md` | Kept | Moved to quarantine |

Backups keep the newest 10 `jobs-*.db` and 10 `profile-*.tgz` ([os/backup.ts](../os/backup.ts)). The profile
tarball covers `engine-data`, `context` and `config/search.json`. A database that holds jobs is also copied to
`data/backups/jobs-<time>-before-migration.db` before a migration adds a column.
