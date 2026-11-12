# History

Completed work, newest first. Seeded from `git log` on 2026-11-12; details come from each commit's file list
(`git show --stat <hash>`). Later entries move here from [STATUS.md](STATUS.md) when a phase is done.

## 2026-11-05 · `e4418c9` · Design and Engine changes
75 files, +2101 / −3445.
- Desk restructured into Today / Find / Review / Applications / Profile: added `views/Find.tsx`, `Review.tsx`,
  `Applications.tsx`, `Profile.tsx`; removed `views/Matches.tsx`, `Pipeline.tsx`; one theme (`themes/vacant.css`) replaced four;
  added `theme.ts`, `parts/Usage.tsx`, `parts/Classified.tsx`, `parts/platform.ts`.
- Added backup/restore/export (`os/backup.ts`), duplicate merging (`os/pipeline/dedupe.ts`), full-JD fetching
  (`os/pipeline/jd.ts`), re-review on full JDs (`os/pipeline/rescreen.ts`), and DOCX output (`os/html_to_docx.py`).
- Engine bridge updated (`os/engine/run.ts`, `sync.ts`, `tailor.ts`, `triage.ts`).
- Local design notes and bakeoff scripts removed from git and git-ignored.

## 2026-11-05 · `9c5fc59` · Current version and settings
35 files, +724 / −101.
- Added the combined scout-and-triage `search()` (`os/pipeline/search.ts`), PDF text extraction for uploads
  (`os/extract_pdf.py`), startup and remote boards (`os/sources/startups.ts`) and the Firecrawl scout
  (`os/sources/firecrawl.ts`, `.mcp.json`).
- Updated agent routing, config defaults, reset and scheduler.

## 2026-11-01 · `681610e` · GiggleGig v1 - Local Claude Only Setup
138 files, +12510.
- Initial import: desk, `os/` API/CLI/pipelines/sources/engine bridge, 22 skills, 4 reviewer agents, playbook,
  `scripts/setup.mjs`, `scripts/secret-scan.mjs` with the pre-commit hook, and the engine submodule.

## Uncommitted (2026-11-12)
- `CLAUDE.md` rewritten as a developer guide (not yet committed; see [known-gaps.md](known-gaps.md) G-00).
- `docs/` created.
