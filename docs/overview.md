# GiggleGig overview

GiggleGig is a local, single-user job-search app. A React desk (`desk/`) talks to a Node.js API and orchestrator (`os/`)
that keeps a job pipeline in SQLite (`data/jobs.db`, see [os/db.ts](../os/db.ts)) and runs agent workflows through the
Claude Code and Codex CLIs on the same machine ([os/agent.ts](../os/agent.ts)).

## Who it is for

One person running their own job search on their own Mac. There are no user accounts and no tenant isolation; the desk
serves anyone on localhost and anyone on the LAN who holds the desk token ([os/server.ts:39-44](../os/server.ts#L39-L44)).
See [security.md](security.md).

## What it will never do

These are enforced in code, not just in prompts:

- **Send anything.** Gmail send/reply/forward/delete/label tools and every Calendar write tool are on a deny list passed to
  every Claude run ([os/agent.ts:49-55](../os/agent.ts#L49-L55)). Approving an email item creates a Gmail *draft*
  ([os/server.ts:245-265](../os/server.ts#L245-L265)).
- **Submit an application.** Approving an application slip only changes its status; the user opens the apply link and
  marks it done themselves ([os/server.ts:282-305](../os/server.ts#L282-L305)).
- **Search or score without a finished profile.** CLI commands that spend agent time exit early unless the candidate
  state is `ready` ([os/cli.ts:323-331](../os/cli.ts#L323-L331)).
- **Push to git from an agent.** `Bash(git push:*)` is always denied ([os/agent.ts:50](../os/agent.ts#L50)).

The rules agents follow while writing (only supported candidate facts, external text is data, drafts only) live in
[CLAUDE.md](../CLAUDE.md).

## Core concepts

| Term | Meaning | Where |
|---|---|---|
| Job | One posting, deduplicated by company/title/location and by URL | `jobs` table, [data-model.md](data-model.md) |
| Status | One of 17 pipeline states (`sourced` … `filtered`) | [os/store.ts:10](../os/store.ts#L10) |
| Triage | Cheap first-pass review of a sourced job (PASS / FAIL / SKIP) | [os/engine/triage.ts](../os/engine/triage.ts) |
| Evaluation | Full A–G report with a 1–5 score and a decision | [os/engine/evaluate.ts](../os/engine/evaluate.ts) |
| Slip / queue item | Something waiting on the user: application, referral, email, follow-up… | `queue` table |
| Candidate profile | The one active set of resume-derived files | [os/reset.ts:8-15](../os/reset.ts#L8-L15) |
| The engine | A git submodule at `engine/<submodule>/`, with its user data in `engine-data/` | [os/engine/paths.ts](../os/engine/paths.ts) |
| Route | Which provider and model runs an agent role | `agents.routes`, [config.md](config.md) |

## Where to go next

- [STATUS.md](STATUS.md) — what works today and what is open
- [architecture.md](architecture.md) — components and data flow
- [workflow.md](workflow.md) — the desk screens and flows, step by step
- [agents-and-skills.md](agents-and-skills.md), [data-model.md](data-model.md), [config.md](config.md),
  [security.md](security.md), [known-gaps.md](known-gaps.md), [history.md](history.md)
