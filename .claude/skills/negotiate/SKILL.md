---
name: negotiate
description: Offer review with the engine's offer-prep: clause-by-clause walk, missing and inconsistent items, lawyer questions and items to raise, plus negotiation scripts from your profile, in your currency.
argument-hint: "<report number | desk job-id> [offer file]"
---

# /negotiate → engine: offer-prep

This command runs the embedded engine (`modes/offer-prep.md`). Follow `playbook/engine-bridge.md` for paths, scripts,
truth rules and the desk hand-off.

Run the engine's **offer-prep** mode (`modes/offer-prep.md`); it describes, never judges. Add `/salary-research` for market bands in the candidate's country and currency, and the negotiation scripts in `engine-data/modes/_profile.md` (fixed vs variable, joining bonus, notice buy-out). Queue any reply draft on the desk (`node os/cli.ts queue email <job-id> "Negotiation · <company>" <file>`).
