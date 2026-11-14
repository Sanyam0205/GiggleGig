---
name: hiring-manager-msg
description: Hiring-manager outreach with the engine's contacto (hiring-manager contact type) or an application email with email mode; drafts queued on the desk.
argument-hint: "<desk job-id | report number>"
---

# /hiring-manager-msg → engine: contacto + email

This command runs the embedded engine (`modes/contacto.md`, `modes/email.md`). Follow `playbook/engine-bridge.md` for paths, scripts,
truth rules and the desk hand-off.

For LinkedIn, run the engine's **contacto** mode with contact type `hiring-manager`. For email, run **email** (`modes/email.md`, draft-only). Queue the draft on the desk (`node os/cli.ts queue hiring-manager <job-id> "<Name> · <Company>" <file>`, with `channel` linkedin or email). The user copies an email from the desk into Gmail and sends it; the app never creates a Gmail draft or sends.
