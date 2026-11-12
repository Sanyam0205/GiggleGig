# Status

As of 2026-11-12, `main` at `e4418c9`. Working tree was clean before these docs were added.

## Current state

- Desk, API, CLI and agent runner are in place (`desk/`, `os/`). The desk type-checks cleanly
  (`cd desk && npx tsc --noEmit`, run 2026-11-12).
- Every agent role routes to Claude by default (`config/search.default.json` → `agents.routes`). Codex routing exists
  in [os/agent.ts](../os/agent.ts) with fallback to Claude.
- Search, evaluate and tailor are user-triggered from the desk. `automation.tailor` defaults to `manual` and
  `engine.autoEvaluate` to `false` (`config/search.default.json`).
- Resume intake (update or new candidate) backs up first, runs the `setup-context` skill and validates the result
  before search is allowed ([os/pipeline/intake.ts](../os/pipeline/intake.ts)).
- launchd scheduling exists but is opt-in (`npm run schedule:install`, [os/schedule.ts](../os/schedule.ts)).

## In progress

- Removing the upstream engine's name from code, skills and docs (33 tracked files still name it outside `engine/`;
  see [known-gaps.md](known-gaps.md) G-11).
- UNVERIFIED: hosted multi-user version. Only referenced by git-ignored local notes (`.gitignore` lists `PLAN.md`);
  nothing in tracked code implements it.

## Next steps

1. Give the agent operating guide a home before committing the new `CLAUDE.md` ([known-gaps.md](known-gaps.md) G-00).
2. Fix the email-draft approval crash (G-09).
3. Update stale screen names in user-facing messages (G-06).
4. Resolve the `setup-context` `remote` contradiction (G-08).
5. Add a test runner and a type-check for `os/` (G-12, G-13).
6. Correct the operating-guide statements listed in G-01 to G-04.

## Blockers

- The working-tree `CLAUDE.md` no longer holds the agents' runtime rules, which the agents are told to follow (G-00).
- No automated tests, lint or `os/` type-check, so every change is verified by hand
  ([known-gaps.md](known-gaps.md) G-12, G-13).
- UNVERIFIED: Codex plan availability. Routes default to Claude in `config/search.default.json`; the reason is
  not recorded in the repository.
