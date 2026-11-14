---
name: interview-prep
description: Interview prep with the engine's interview-prep and interview/plan: process overview, audience map, questions by round, story-bank matches, technical checklist, and a time-blocked plan.
argument-hint: "<report number | company> [round]"
---

# /interview-prep → engine: interview-prep + interview/plan

This command runs the embedded engine (`modes/interview-prep.md`, `modes/interview/plan.md`). Follow `playbook/engine-bridge.md` for paths, scripts,
truth rules and the desk hand-off.

Run the engine's **interview-prep** mode (`modes/interview-prep.md`), writing `engine-data/interview-prep/<company>-<role>.md`, then **interview/plan** for a time-blocked plan. Use the interview loop this company is known to run in the candidate's country; say when it is not known rather than assuming one. Record the round on the desk: `node os/cli.ts interview add <job-id> <round> "<ISO time>" engine-data/interview-prep/<file>`.
