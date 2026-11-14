---
name: mock-interview
description: Interactive mock interview with the engine's interview/practice: questions from the prep file and story bank, graded with feedback, gaps written back.
argument-hint: "<report number | company> [round]"
---

# /mock-interview → engine: interview/practice

This command runs the embedded engine (`modes/interview/practice.md`). Follow `playbook/engine-bridge.md` for paths, scripts,
truth rules and the desk hand-off.

Run the engine's **interview/practice** mode (`modes/interview/practice.md`) interactively, one question at a time. Also grade each answer with the `interview-grader` agent (Three Laws) and save grades: `node os/cli.ts interview grades <job-id|-> mock '<json>'`.
