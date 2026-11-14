# Decisions

Decided items only; the open ones are in [architecture.md](architecture.md#open-decisions). Numbers D1–D17 keep the numbering
the list had in `architecture.md` before 2026-11-15 (D3 is still open and lives there). Each entry gives the reason as the
source states it. Full detail for D1–D17: [plans/2026-11-12-gaps-windows-sources-drafts-fill.md](plans/2026-11-12-gaps-windows-sources-drafts-fill.md).

| # | Decision | Reason | Source |
|---|---|---|---|
| D1 | Server binds `127.0.0.1`; LAN is opt-in (`desk.lan`, `serve --lan`), tokenized. 2026-11-12. | No accounts or tenancy; the LAN token is not authentication. | [security.md](security.md), `os/server.ts` |
| D2 | Keep both scorers; the legacy one loses its country/currency assumptions. 2026-11-12. | Nothing is hard-coded to one country or currency. | [architecture.md](architecture.md) |
| D4 | `calendar.enabled`, default `false`. 2026-11-12. | Not stated in the source. | [config.md](config.md) |
| D5 | `fastlane.enabled` defaults to `false`; toggle on Profile → Sources. 2026-11-12. | Not stated in the source (`playbook/agent-rules.md`: when on, it scores fresh roles automatically). | [config.md](config.md) |
| D6 | Claude Code is the only agent CLI; Codex removed; cheapest fitting model per role (`agents.routes`). 2026-11-12. | Menial roles must not run on heavy models. | `CLAUDE.md`, `os/agent.ts` |
| D7 | Vitest, isolated by `GIGGLEGIG_DATA_ROOT`. 2026-11-12. | `JOBSOS_DB` alone does not isolate candidate files. | `test/setup.ts`, `vitest.config.ts` |
| D8 | Engine name removed from user-facing and skill text only; skill folder and submodule path keep their names. 2026-11-12. | Narrow scope of the rename. | `CLAUDE.md` |
| D9 | "Start a new candidate" moves old data to a quarantine folder the backup list ignores; "Purge previous candidate" deletes it after typed confirmation. 2026-11-12. | Not stated in the source (`playbook/agent-rules.md` rule 1: never carry facts from a previous candidate into a new profile). | [data-model.md](data-model.md), `os/reset.ts` |
| D10 | The app never creates Gmail drafts; email slips are prepared on the desk and the user copies and sends. Revised 2026-11-12 after the attachment spike. | The Gmail connector cannot attach a file in an unattended run. `create_draft` is denied everywhere. | `os/agent.ts`, `os/drafts.ts` |
| D11 | Assisted fill uses Playwright with a per-candidate local profile, installed Chrome when present. 2026-11-12. | Not stated in the source. | [workflow.md](workflow.md), `os/fill/` |
| D12 | Native Windows agent runs need Git for Windows. 2026-11-12. | Agent permission rules are written for Bash. | [architecture.md](architecture.md#platform-support) |
| D13 | Outbound search queries may carry role titles and locations only, never names, contact details or resume text. 2026-11-12. | Candidate data never goes to third parties. | [security.md](security.md) |
| D14 | Playwright comes from the engine's copy, with a doctor check. 2026-11-12. | Not stated in the source. | `os/doctor.ts` |
| D15 | Gmail account is asked once per candidate and cleared on every new candidate. 2026-11-12. | Not stated in the source. | [data-model.md](data-model.md) |
| D16 | No run can create a Gmail draft (superseded by D10). 2026-11-12. | See D10. | [architecture.md](architecture.md) |
| D17 | Every in-app step may run in the fast lane, each a switch (`fastlane.steps`); defaults search and triage only; steps touching an outside account never run there. 2026-11-12. | Not stated in the source (`playbook/agent-rules.md`: external actions start only from the user's click). | [config.md](config.md), `os/pipeline/fastlaneSteps.ts` |
| D18 | React + Vite desk, Node API/CLI in `os/` run as TypeScript directly (no root tsconfig), SQLite as the pipeline store with the Markdown tracker mirrored from it. | Working decisions; change only after discussion. | `CLAUDE.md` |

The decisions were copied from the former `architecture.md` list and `CLAUDE.md`. The Source column points at the doc or
code that holds the detail; it was not re-verified against code except where noted. "Not stated" means the source gives no reason.
