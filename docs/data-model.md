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
`(job_id → jobs ON DELETE CASCADE, status, note, ts)`. One row per `setJobStatus()` call ([os/db.ts:150-154](../os/db.ts#L150-L154)).

### `runs`
One row per agent or pipeline run: `agent`, `job_id`, `status` (`running | done | failed | stopped`), `model`,
`provider`, timing, `turns`, `cost_usd`, `summary`, `error`, `session_id`, `pid`, `owner_pid`.

### `events`
`(run_id → runs ON DELETE CASCADE, ts, type, text)`. `type` is `tool | text | log | error`. Text is clipped to 4000
chars ([os/agent.ts:61-64](../os/agent.ts#L61-L64)).

### `queue`
Items waiting on the user: `kind`, `job_id → jobs (CASCADE)`, `contact_id → contacts (SET NULL)`, `title`, `body` (JSON),
`status`, `due_at`, `created_at`, `decided_at`.

- `kind` (schema comment): `application | referral | connection | email | followup | thank-you`. Skills also queue
  `hiring-manager` (`.claude/skills/hiring-manager-msg/SKILL.md`). `kind` is not validated ([os/cli.ts](../os/cli.ts) `queue`).
- `status`: `scheduled → pending → approved → done`, or `rejected`. See [workflow.md](workflow.md#approve-and-apply).

### `contacts`
`company`, `name`, `role`, `linkedin`, `email`, `relationship` (`cold | requested | connected | warm | referrer`),
`last_contact_at`, `notes`. Imported LinkedIn connections start as `connected` ([os/contacts.ts:37](../os/contacts.ts#L37)).

### `interviews`
`job_id → jobs (CASCADE)`, `round`, `scheduled_at`, `calendar_id` (UNIQUE), `prep_path`, `debrief_path`, `scores` (JSON per
question). Written by calendar sync, the inbox watcher and `cli interview add|grades`.

### `kv`
Key/value settings and state. Keys used in code:

| Key | Purpose |
|---|---|
| `candidate` | `{state: none \| intake \| failed \| ready, at, error}` ([os/db.ts:184-193](../os/db.ts#L184-L193)) |
| `desk_token` | LAN token ([security.md](security.md)) |
| `ntfy_topic` | Random phone-alert topic |
| `limits:claude`, `limits:codex` | Last rate-limit status per provider |
| `quota:jsearch:<month>` | JSearch calls used this month |
| `engine_update` | Last engine update check |
| `lock:<name>` | Cross-process lock holder PID |
| `tracked:<job-id>` | Applied job already added to the tracker |

### `inbox_seen`
`(thread_id PK, kind, company, job_id, summary, ts)`. Gmail threads already handled by the inbox watcher
([os/db.ts:121](../os/db.ts#L121), [os/pipeline/inbox.ts:61](../os/pipeline/inbox.ts#L61)).

## Statuses

The 17 desk statuses, in order ([os/store.ts:10-13](../os/store.ts#L10-L13)):
`sourced`, `evaluating`, `shortlisted`, `needs-referral`, `tailoring`, `awaiting-approval`, `approved`, `applied`,
`referral-pending`, `referred`, `interviewing`, `offer`, `accepted`, `rejected`, `withdrawn`, `skipped`, `filtered`.

`node os/cli.ts status` and `POST /api/jobs/<id>/status` accept any of the 17. The only check is membership in the
list; there is no transition table.

### Transitions made by code

| From | To | Trigger | Where |
|---|---|---|---|
| (new) | `sourced` / `filtered` | Ingest + prefilter | [os/pipeline/ingest.ts:155](../os/pipeline/ingest.ts#L155) |
| `filtered` | `sourced` | Same role reappears in a location that passes | [os/pipeline/ingest.ts:140](../os/pipeline/ingest.ts#L140) |
| `sourced` | `skipped` | Triage FAIL or SKIP | [os/engine/triage.ts:68](../os/engine/triage.ts#L68) |
| `skipped` | `sourced` | Rescreen | [os/pipeline/rescreen.ts:19](../os/pipeline/rescreen.ts#L19) |
| any | `evaluating` | Evaluation claims the job | [os/engine/evaluate.ts:81-97](../os/engine/evaluate.ts#L81-L97) |
| `evaluating` | `shortlisted` / `needs-referral` / `skipped` | Report → `bucketFor()` | [os/engine/evaluate.ts:148](../os/engine/evaluate.ts#L148), [os/engine/reports.ts:42-47](../os/engine/reports.ts#L42-L47) |
| `evaluating` | `skipped` | Worker reports a deal-breaker | [os/engine/evaluate.ts:126](../os/engine/evaluate.ts#L126) |
| `evaluating` | `sourced` | Needs confirmation, or failure from `sourced` | [os/engine/evaluate.ts:86, 132](../os/engine/evaluate.ts#L86) |
| `sourced` | `shortlisted` / `needs-referral` / `skipped` | Legacy scorer vs `thresholds.apply` / `skip` | [os/pipeline/score.ts:111](../os/pipeline/score.ts#L111) |
| any | `tailoring` | Tailor starts | [os/engine/tailor.ts](../os/engine/tailor.ts), [os/pipeline/tailor.ts:66](../os/pipeline/tailor.ts#L66) |
| `tailoring` | `awaiting-approval` | CV rendered, slip queued | `tailorWithEngine`, `markTailored` ([os/store.ts](../os/store.ts)) |
| `tailoring` | previous status (or `shortlisted`) | Tailor fails or is stopped | [os/server.ts:213-215](../os/server.ts#L213-L215) |
| `evaluating` / `tailoring` (stale > 2 min, no live run) | `sourced` or `bucketFor()` | `reap()` | [os/server.ts:228-236](../os/server.ts#L228-L236) |
| `awaiting-approval` | `approved` | Slip approved | [os/server.ts:289](../os/server.ts#L289) |
| any (application slip) | `skipped` | Slip rejected | [os/server.ts:278](../os/server.ts#L278) |
| any (application slip) | `applied` | Slip marked done | [os/server.ts:295](../os/server.ts#L295) |
| any (referral slip) | `referral-pending` | Referral marked done | [os/server.ts:303](../os/server.ts#L303) |
| `approved` / `awaiting-approval` | `applied` | Confirmation email | [os/pipeline/inbox.ts:81](../os/pipeline/inbox.ts#L81) |
| any | `interviewing` | Interview/assessment email or calendar event | [os/pipeline/inbox.ts:78](../os/pipeline/inbox.ts#L78), [os/pipeline/calendar.ts:75](../os/pipeline/calendar.ts#L75) |
| any | `rejected` / `offer` | Rejection / offer email | [os/pipeline/inbox.ts:75-76](../os/pipeline/inbox.ts#L75-L76) |
| any | per `FROM_ENGINE` | Tracker sync | [os/engine/sync.ts:20-23](../os/engine/sync.ts#L20-L23) |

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
The list in `CANDIDATE_FILES` ([os/reset.ts:8-15](../os/reset.ts#L8-L15)):

- `engine-data/`: `cv.md`, `article-digest.md`, `voice-dna.md`, `config/profile.yml`, `config/cv-facts.json`,
  `modes/_profile.md`, `modes/_brief.md`, `modes/_custom.md`, `interview-prep/story-bank.md`
- `context/`: `base-resume.json`, `experience-library.md`, `career-plan.md`, `qa-master.md`, `target-companies.json`

Also candidate-specific but **not** in that list: `engine-data/portals.yml` (refreshed by `syncPortals()`), the search keys
in `config/search.json` that `setup-context` refreshes ([config.md](config.md#what-intake-keeps-vs-refreshes)), and the raw
upload in `engine-data/inbox/`.

### Generated

| Path | Contents |
|---|---|
| `output/jobs/<id>/` | `jd.md`, `resume.json/.md/.html/.pdf`, `review.json`, `application.json`, `cover-letter.md`, `work-product.md`, `outreach.md`, `negotiation.md` ([os/server.ts:401](../os/server.ts#L401)) |
| `output/companies/`, `output/salary/`, `output/base/`, `output/linkedin-audit.md` | Skill outputs |
| `engine-data/reports/`, `engine-data/output/`, `engine-data/jds/`, `engine-data/batch/` | Engine reports, CVs, JD captures, batch files |
| `engine-data/data/` | `applications.md`, `pipeline.md`, `status-log.tsv`, `scan-history.tsv`, `pdf-index.tsv`, `blacklist.md` |
| `data/` | `jobs.db`, `backups/`, `previous-candidate/`, `exports/`, `logs/` |

## What each reset clears

| | Update resume (`resetProfile`, [os/reset.ts:31-35](../os/reset.ts#L31-L35)) | New candidate (`resetCandidateWorkspace`, [os/reset.ts:38-68](../os/reset.ts#L38-L68)) |
|---|---|---|
| Backup to `data/backups/` first | yes (server) | yes (server) |
| Candidate files | Moved to `data/previous-candidate/<stamp>/`; `target-companies.json` and `qa-master.md` copied and kept in place | All moved to `data/previous-candidate/<stamp>/` |
| `engine-data/inbox/` | Emptied | Removed and recreated |
| DB: `queue`, `interviews`, `inbox_seen`, `job_history`, `jobs`, `events`, `runs`, `contacts` | Kept | Deleted (`secure_delete`, then `VACUUM`) |
| `kv` | Kept | Only `engine_update` deleted; token, topic, quotas, limits kept |
| `output/jobs/`, `output/base/` | Kept | Deleted |
| `engine-data/reports/`, `output/`, `jds/`, `batch/` | Kept | Deleted |
| `engine-data/data/*` | Kept | Tracker, pipeline and blacklist rewritten empty; `status-log.tsv`, `scan-history.tsv`, `pdf-index.tsv` deleted |
| `config/search.json` | Not touched by reset; search keys refreshed by `setup-context` | Same |
| `output/companies/`, `output/salary/`, `output/linkedin-audit.md` | Kept | Kept (UNVERIFIED whether this is intended) |

Backups keep the newest 10 `jobs-*.db` and 10 `profile-*.tgz` ([os/backup.ts:10-27](../os/backup.ts#L10-L27)). The profile
tarball covers `engine-data`, `context`, `config/search.json` and `output/resume` (no such directory is created by tracked code).
