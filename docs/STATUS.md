# Status

As of 2026-11-15. HEAD is `03a1259` (docs only). The code, tests and `playbook/agent-rules.md` for Phases A–H and the
2026-11-14 change are **uncommitted** (about 110 paths in `git status`). Plan:
[plans/2026-11-12-gaps-windows-sources-drafts-fill.md](plans/2026-11-12-gaps-windows-sources-drafts-fill.md).

## Current focus

Hardening and verification of the uncommitted work. No new features until the open checks below are run.

## Done recently

- Phases A–H of the plan, 2026-11-12 (details: [history.md](history.md)).
- 2026-11-14: BeBee roles filtered at ingest; closed LinkedIn roles skipped (`node os/cli.ts closed`). UNVERIFIED on a real closed page (G-35).
- 2026-11-15: docs workflow repaired; decided items moved to [decisions.md](decisions.md).
- 2026-11-15: Stop hook (`.claude/settings.json`, `.claude/hooks/status-check.mjs`) blocks once when a changed code/config file is newer than this file. Pipe-tested with five cases; not yet seen firing in a live session.

## Next steps

1. Commit the uncommitted work when the owner asks (run `npm run secret-scan` first). `CLAUDE.md` imports `playbook/agent-rules.md`, which is not tracked yet.
2. Run the open checks below, starting with a native Windows run.
3. Decide open decision 3 (below).

## Known state

- `npm test`, 2026-11-15: 148 passed, 8 skipped; 1 of 10 files failed. `test/fill.test.ts` cannot launch a browser:
  Playwright wants `chromium_headless_shell-1248`, the cache holds build 1255 (`~/Library/Caches/ms-playwright/`). Likely the engine's Playwright
  copy differs from the one `npx playwright install` used; UNVERIFIED, not fixed.
- No lint and no type-check for `os/` (G-13). `npm test` loads every module. Desk: `npm run desk:build` type-checks.
- Not checked this session: whether the schedule is installed (re-run `npm run schedule:install`, G-24). An existing `config/search.json` needs the "Needs you" answers on Profile (G-26).

## Open checks (UNVERIFIED until run for real)

- Native Windows: the 10-step checklist in [workflow.md](workflow.md#windows) (G-23).
- Assisted fill on a real Workday / Greenhouse posting (G-32); the one-time-code read has never run against Gmail.
- Narrowed engine permissions and credential `Read` denies on a live evaluation and tailoring run (G-20, G-21).
- Firecrawl search API response shape on a real scan (G-27).
- Closed-role check on a real LinkedIn page (G-35).

## Open questions

- `fit_score` vs `score5` (decision 3, [architecture.md](architecture.md#open-decisions)).

## Known gaps

All in [known-gaps.md](known-gaps.md) (G-00 to G-35, each with "must be fixed when"). A past candidate's facts remain in git history (G-25).
