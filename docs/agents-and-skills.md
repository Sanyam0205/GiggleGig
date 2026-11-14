# Agents, skills and playbook

Project skills live in `.claude/skills/<name>/SKILL.md`, reviewer agents in `.claude/agents/<name>.md`, shared rules in
`playbook/`. All of them follow `playbook/agent-rules.md`, which CLAUDE.md imports. How runs are launched and which tools they get is in
[architecture.md](architecture.md#agent-routing) and [security.md](security.md#tool-allow-and-deny-lists).

## How a skill is called

- **By the user**: as a slash command in Claude Code (`/<skill> <args>`).
- **By the CLI**: `node os/cli.ts skill <name> [args…] [--model …]` runs any skill unattended via `runSkill()`
  ([os/cli.ts](../os/cli.ts), `runSkill` in [os/pipeline/tailor.ts](../os/pipeline/tailor.ts)). The prompt is `/<skill> <args>` plus an
  instruction to follow `playbook/agent-rules.md`. Default 60 max turns.
- **By code**: listed per skill below under "Called by".

Unattended skills get `SKILL_TOOLS` (file tools, Agent/Task, WebFetch/WebSearch, Skill, `Bash(node os/cli.ts:*)`,
Gmail read, Calendar read). No skill can write to Gmail: skills queue messages on the desk and the user copies them into
Gmail and sends them there. `setup-context`, `company-research`, `application-kit` and `referral-request` get no Gmail or Calendar tools
([os/pipeline/tailor.ts](../os/pipeline/tailor.ts)).

Most skills are thin wrappers that run an engine mode from `engine/<submodule>/modes/` and follow
`playbook/engine-bridge.md`. "Mode" below names that file.

## Skills (22)

| Skill | Purpose | Inputs | Outputs | Called by |
|---|---|---|---|---|
| `app-tracker` | Tracker status, follow-up cadence, reply-watch | `[status \| update <text>]`; modes `tracker`, `followup`, `reply-watch` | Status changes via the engine's `set-status.mjs`; top-3 next actions | User |
| `application-kit` | Draft every application-form answer (no browser). Also run by the fast lane when `fastlane.steps.applicationKit` is on | Report number or desk job id; `profile.yml`, `cv.md`; mode `apply` (answers-only) | `output/jobs/<id>/application.json`, attached with `cli kit <id>` | Desk **Prepare application kit** ([os/server.ts](../os/server.ts)); user |
| `apply-assist` | Fill an application form in a browser, stopping before Submit | Report number or job id; mode `apply` | Filled form (not submitted); tracker update after the user confirms | User (interactive) |
| `<engine>` (skill folder named after the engine) | Run any engine mode by name | `<mode> [args]` | Whatever the mode writes; then `cli engine sync` | User; `node os/cli.ts mode` sends `/<engine> …` on Claude ([os/cli.ts](../os/cli.ts)) |
| `company-research` | Company brief plus ATS board discovery | `<company>` or `build`; modes `deep`, `discover` | `output/companies/<slug>.md`, `engine-data/portals.yml` entries | Desk Find → research ([os/server.ts](../os/server.ts)); user |
| `connection-request` | LinkedIn connection notes, warm contacts first | `[company \| report] [count]`; optional `engine-data/data/Connections.csv`; mode `contacto` | `connection` queue item; contacts via `cli contact add` | User |
| `cover-letter` | Cover letter with confirmation gates | Report number or job id; mode `cover` | Cover-letter PDF path in the final message | User (interactive) |
| `hiring-manager-msg` | Hiring-manager LinkedIn note or email draft | Job id or report; modes `contacto`, `email` | Queue item of kind `hiring-manager` with `channel` linkedin or email | User |
| `interview-debrief` | Grade a real interview transcript | `<report \| company> <transcript>`; mode `interview/debrief` | Grades via `cli interview grades`; hands off to `/thank-you-note` | User |
| `interview-prep` | Prep doc and time-blocked plan for a round | `<report \| company> [round]`; modes `interview-prep`, `interview/plan` | `engine-data/interview-prep/<company>-<role>.md`; `cli interview add` | Calendar sync for rounds in the next 48 h ([os/pipeline/calendar.ts](../os/pipeline/calendar.ts)); user |
| `job-fit-scorer` | 1–5 A–G evaluation and decision | Job id, URL or pasted JD; mode `oferta` | Engine report and tracker row; `cli engine sync` | User |
| `linkedin-audit` | Before/after LinkedIn edits | Profile text, PDF export or URL; `cli keywords` | `output/linkedin-audit.md` | User |
| `mock-interview` | Interactive practice, graded | `<report \| company> [round]`; mode `interview/practice` | Grades via `cli interview grades … mock` | User (interactive); uses `interview-grader` |
| `negotiate` | Offer review and negotiation scripts | Report or job id, optional offer file; mode `offer-prep` | Queued email draft | User |
| `quick-start` | Paste a URL or JD: triage, then full evaluation | URL or JD text; modes `triage`, `auto-pipeline` (PDF skipped) | Report, tracker row, desk entry via `cli engine sync` | User |
| `referral-request` | Referral ask plus two follow-ups (day 4, day 9) | Job id or report, optional contact; mode `contacto`; `playbook/outreach-rules.md` | `referral` queue item with `sequence.next` | Desk **Draft referral ask** ([os/server.ts](../os/server.ts)); user |
| `resume-tailor` | Tailor a one-page, fact-checked CV | Job id or report, optional instructions; mode `pdf` | Engine CV PDF; prefers `cli tailor` so a slip is booked | Legacy tailor path when `engine.enabled` is false ([os/pipeline/tailor.ts](../os/pipeline/tailor.ts)); user |
| `salary-research` | Compensation bands with sources, in the candidate's currency | `<company> [role] [level] [city]`; level, country and currency from the profile | `output/salary/<company>.md` | User; suggested by `negotiate` |
| `setup-context` | Rebuild the candidate workspace from a resume | Path to the resume text | All candidate source files ([data-model.md](data-model.md#files)); refreshed search keys and blank `preferences.country/locale/currency/seniority` in `config/search.json` | Resume intake ([os/pipeline/intake.ts](../os/pipeline/intake.ts)) |
| `thank-you-note` | ≤120-word thank-you email | Job id, interviewer, moments or transcript | `thank-you` queue item (`channel: email`), sent by the user from Gmail | User; after `interview-debrief` |
| `weekly-retro` | Weekly patterns and calibration | `[week start]`; modes `patterns`, `calibrate`; `cli retro` | Summary; pattern report under `engine-data/reports/` | User |
| `work-product` | One-page analysis of the company's product as an outreach hook | `<job-id \| company> [type]` | `output/jobs/<id>/work-product.md`, reviewed by `hiring-manager-reviewer` | User |

Note: the engine's tailoring run is labelled `resume-tailor` in `runs` ([os/engine/tailor.ts](../os/engine/tailor.ts)),
but it is an engine agent, not this skill.

## Reviewer agents (4)

All return JSON only. Model and tools come from each file's frontmatter.

| Agent | Model / tools | Purpose | Reads | Returns | Called by |
|---|---|---|---|---|---|
| `ats-checker` | haiku · Read, Glob, Grep | ATS parse and keyword-coverage check | `output/jobs/<id>/resume.md`, `jd.md` | `{reviewer:"ats", verdict, score, missingKeywords, issues}` | `cv-review` run during tailoring ([os/engine/tailor.ts](../os/engine/tailor.ts)) |
| `recruiter-reviewer` | opus · Read, Glob, Grep | 6-second recruiter scan | same | `{reviewer:"recruiter", verdict, score, strongest, issues}` | `cv-review` run |
| `hiring-manager-reviewer` | opus · Read, Glob, Grep, WebSearch | Would this person ship on my team? | artifact in `output/jobs/<id>/` + `jd.md` | `{reviewer:"hiring-manager", verdict, score, convincing, issues, likelyQuestion}` | `cv-review` run; `work-product` skill |
| `interview-grader` | opus · Read, Glob, Grep | Grade answers on the Three Laws and rewrite from real stories | `playbook/three-laws.md`, `context/experience-library.md` | `{grades:[{question, type, structure, specificity, skill, total, missed, rewrite, storyUsed}]}` | `mock-interview` skill |

Reviewer findings with `verdict: "fix"` trigger one CV revision unless `automation.reviseAfterReview` is false; results
go to `output/jobs/<id>/review.json`.

## Agent roles without a skill file

Pipelines call `runAgent()` directly under these labels. Each label is a route key in `agents.routes`:
`triage`, `evaluate` (route `evaluate:economy|standard|premium` from the profile's `spend_tier`), `resume-tailor`
(engine), `cv-review`, `scorer` (legacy), `scout:gmail`, `scout:web`, `scout:firecrawl`, `scout:company`,
`inbox:scan`, `calendar:scan`, `jd:firecrawl`, `fill:code` (the quiet one-time-code read) ([os/engine/](../os/engine/), [os/pipeline/](../os/pipeline/),
[os/sources/agents.ts](../os/sources/agents.ts), [os/sources/firecrawl.ts](../os/sources/firecrawl.ts)).
Labels without their own route use `routes.default`.

## Playbook (6)

| File | Purpose | Read by |
|---|---|---|
| `playbook/agent-rules.md` | The rules every agent and skill follows, and the local operating guide | Every run: imported by CLAUDE.md, named in skill and engine prompts |
| `playbook/engine-bridge.md` | How to run an engine mode from this project: paths, scripts, truth rules, desk hand-off | 17 skills (every engine wrapper) |
| `playbook/fit-rubric.md` | 0–100 weighted fit rubric, verdict, red flags, salary estimate, eligibility row | Legacy scorer ([os/pipeline/score.ts](../os/pipeline/score.ts)) |
| `playbook/outreach-rules.md` | Message principles, lengths, 3-message referral sequence, follow-up cadence | `referral-request` |
| `playbook/resume-rules.md` | Resume non-negotiables, `resume.json` shape, tailoring method, `review.json`, for the engine-off path | `resume-tailor` skill |
| `playbook/three-laws.md` | Structure / Specificity / Skill Demonstration grading, question types, rewrite rules | `interview-grader` |
