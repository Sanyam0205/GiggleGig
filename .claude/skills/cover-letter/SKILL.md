---
name: cover-letter
description: Cover letter with the engine's cover mode: researched company picture, mirrored keywords, gaps raised, 350–420 words, fact-checked against cv.md.
argument-hint: "<report number | desk job-id>"
---

# /cover-letter → engine: cover

This command runs the embedded engine (`modes/cover.md`). Follow `playbook/engine-bridge.md` for paths, scripts,
truth rules and the desk hand-off.

Run the engine's **cover** mode (`modes/cover.md`) interactively: it has confirmation gates (company picture, keywords, four questions, draft approval) that need the user. Only render the PDF after the user approves the draft. Attach the result to the job's desk slip by noting the PDF path in your final message.
