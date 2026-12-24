<div align="center">

# GiggleGig

**AI agents that find, screen and score jobs and draft tailored CVs. A human approves every draft.**

[What it does](#what-it-does) · [Quick start](#quick-start) · [User guide](GUIDE.md) · [Security and privacy](#security-and-privacy)

<img src=".github/assets/demo.webp" alt="GiggleGig with sample data: a job is turned down with a reason, another is opened, a tailored CV and its three reviews are read, a job is marked as applied, then the Applied and Settings screens" width="880">

<sub>Sample data. [Watch the video](https://itsamesanyam.netlify.app/projects/gigglegig.mp4)</sub>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/stack-dark.svg">
  <img src=".github/assets/stack-light.svg" alt="Built with TypeScript, Node.js, React, Vite, SQLite, Python and Vitest" width="700">
</picture>

</div>

A personal, agent-run job search on your own computer. Upload a resume once. After that GiggleGig, by itself, every few hours while the desk is open:

1. searches curated boards, investors' portfolio boards and company career pages,
2. drops what breaks your rules (years asked, pay, office or remote, country, titles, sites you exclude) before any AI is used,
3. reads the full description of what is left and reviews it against your profile,
4. checks that each posting is still open,
5. prepares a one-page CV for the best one or two a day, using only facts from your resume,

and shows you **at most ten jobs**, each with three buttons: **Apply**, **Tailor CV**, **Not for me**.

**Nothing is sent or submitted for you.** Apply opens the posting; you apply yourself.

### What it does

| | |
|---|---|
| **Looks where fewer people apply** | Wellfound, Y Combinator, Instahyre, Hirist, Arc.dev, Himalayas, Startup Jobs and other small boards; the portfolio boards of Peak XV, Lightspeed, Accel and Antler; the career pages of the companies in your list. Links to sites you exclude (`blockedSites`) are dropped whatever source they came through. |
| **Applies hard rules first** | Years asked, office or remote, cities where office work is fine, countries that may apply, pay and titles are read from the posting itself. No AI is spent on a role that breaks one. |
| **Never judges a snippet** | A role is reviewed only after its full description was read. One that cannot be read is tried again on later days, then dropped. |
| **Shows only open jobs** | A job appears only if it was confirmed open in the last 24 hours. Pressing Apply checks once more. |
| **Learns from "Not for me"** | The reason you give is read by the next reviews. |
| **Tailors truthfully** | A one-page CV (PDF and Word) built only from your resume, fact-checked, then read by three reviewer agents. |
| **Remembers applications** | Everything you applied to, by stage. Applications made elsewhere can be imported from a CSV, so the same job is not offered twice. |
| **Looks after its data** | A backup every day, a check of the database at every start, and an automatic rebuild if the file is damaged. |

Everything runs locally: a Node server, one SQLite file, and AI agents driven through the command-line tools you already have signed in (Claude Code). There are no accounts, no hosted service and no API bill beyond your own AI plan.

> **Single user, local use.** The desk has no logins. Do not expose it to the internet. See [Security and privacy](#security-and-privacy).

---

## What you need

| Requirement | Why | Notes |
|---|---|---|
| **macOS or Windows** | The app itself | Schedule: `launchd` on macOS, Task Scheduler on Windows, none elsewhere. Native Windows has not been run yet. Native Windows also needs Git for Windows. |
| **Node.js 23.6 or newer** | Runs the server and scripts | <https://nodejs.org> |
| **git** | Getting the code and updates; the tests list files through git | |
| **[Claude Code](https://claude.com/claude-code)**, signed in | Runs the agents | Install it, then run `claude` once and sign in. A paid Claude plan is needed for real use. |
| Python 3.10 or newer | Optional: PDF and DOCX resume uploads, and the JobSpy boards (off by default) | Without it, every other source still works. |
| [Firecrawl](https://firecrawl.dev) account | Optional: crawls career pages and job platforms the other sources cannot read | The project's `.mcp.json` adds the Firecrawl MCP server. Approve it and sign in once: run `claude` in this folder, then `/mcp`. Calls use Firecrawl credits. |
| Gmail and Google Calendar connected to your Claude account | Optional: job-alert emails, the inbox watcher, interview detection | Connect them in Claude's connector settings. Agents get read access only. |

---

## Setting up with Claude Code Desktop

The app runs its agents through the **Claude Code command-line program (`claude`)**, so that program must exist on the computer and be signed in.
Installing the Claude Code desktop app is a good start (it signs you in to the same Claude account), but do not assume it put `claude` on your PATH.

1. **Check for the CLI:** open a terminal and run `claude --version`.
   - Not found? Install it: macOS/Linux `curl -fsSL https://claude.ai/install.sh | bash`; Windows (PowerShell) `irm https://claude.ai/install.ps1 | iex`.
   - Still not found after installing? Put its full path in `.env` as `CLAUDE_BIN=/path/to/claude` (setup creates `.env`; the app also looks in `~/.local/bin` and the VS Code / Cursor extension folders).
2. **Sign in once:** run `claude` in a terminal and follow the prompts. A paid Claude plan is needed for real use.
3. **Install the other tools:** Node.js 23.6+ and git (and Git for Windows on Windows). Python 3.10+ is optional.
4. **Get the code:** `git clone <this-repo-url> gigglegig`.
5. **Open the `gigglegig` folder in Claude Code Desktop** (Code tab, choose the folder). This is optional, but it lets Claude run the steps below for you and lets you use the slash commands.
   You can paste: *"Set this project up: run `npm run setup`, then `npm run doctor`, and tell me anything that failed. Do not start the desk until I say so."*
6. **Run setup and the desk** (Quick start below), then upload a resume under **Settings**.
7. **Optional:** in the same folder run `claude`, then `/mcp`, and approve the Firecrawl server (only if you want Firecrawl crawls).

This repository ships the app's own skills and reviewer agents (`.claude/skills/`, `.claude/agents/`) and the agent rules (`playbook/agent-rules.md`),
so Claude Code picks them up automatically when it runs in this folder. Personal Claude Code settings are not included; yours stay yours.

---

## Quick start

```bash
git clone <this-repo-url> gigglegig
cd gigglegig
npm run setup        # installs everything and builds the desk (a few minutes the first time)
npm run desk         # starts the desk
```

Open **<http://localhost:4321>**. **Jobs** shows a **Getting started** list until the first search: Claude Code signed in, your resume
uploaded under **Settings** (PDF, DOCX, TXT or Markdown, up to 5 MB; intake takes about two minutes), the facts the resume does not say, then
**Search everything now**. The user guide is [GUIDE.md](GUIDE.md), also under **Help** in the desk. To try GiggleGig without your own resume, use the
invented [examples/sample-resume.md](examples/sample-resume.md) in a separate copy; [examples/dry-run.md](examples/dry-run.md) is the checklist for a first run with someone new.


### What `npm run setup` does
It is safe to run again; each step skips what is already done.

1. Checks your Node version.
2. Installs the engine's dependencies, including the Chromium browser it uses to make PDFs.
3. Installs and builds the desk (`desk/`).
4. Creates a Python virtual environment in `.venv/` and installs JobSpy and pypdf (for PDF resumes). Skipped with a warning if Python 3.10+ is missing; upload DOCX then.
5. Creates `.env` from `.env.example`, and the empty candidate folders (`context/`, `engine-data/`, `data/`, `output/`).
6. Turns on the commit guard that blocks secrets (`git config core.hooksPath .githooks`).
7. Tells you whether Claude Code was found.

<details>
<summary>Doing the same steps by hand</summary>

```bash
(cd core && npm install)                     # also downloads Chromium for PDFs
npm --prefix desk install && npm --prefix desk run build
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt    # optional, Python 3.10+
cp .env.example .env
mkdir -p context output engine-data/data engine-data/inbox engine-data/modes engine-data/config data
echo '../engine-data' > core/.gigglegig-engine-data
(cd core && GG_ENGINE_ROOT=../engine-data node doctor.mjs --json --init-templates)
git config core.hooksPath .githooks
```
</details>

### Check that it works
```bash
npm run doctor       # before a resume is uploaded it reports "onboardingNeeded": true. That is expected.
```
After the resume upload finishes, `npm run doctor` should report `"onboardingNeeded": false` and an empty `missing` list.

---

## Using the desk

| Screen | What it is for |
|---|---|
| **Jobs** | Your short list. Ready CVs first, then best fit. **Apply** checks the posting is still open, opens it, then asks whether you applied. **Tailor CV** writes a CV for that role (about 10 minutes). **Not for me** asks why in one tap. Weaker fits are folded under "Show maybes". |
| **Applied** | What needs you now (messages to send, applications with no reply for 60 days), interviews, and everything waiting for a reply. |
| **Settings** | Automatic search on or off and how often; your resume; your rules; where it looks and what each board gave. **More** holds single sources and alerts, profile growth, contacts, usage, backups and phone access. |

**Activity** in the rail shows every agent run, step by step, with **Stop**. If your Claude sign-in expires, Jobs says so and how to fix it.

A job's title opens its page: the full description, a deeper evaluation on request, the tailored CV, an application kit with drafted form answers, a cover letter, and a referral message to copy.

### Any company's career page, on demand

`node os/cli.ts company "<name>"` looks for, in this order:
1. a public job board (Greenhouse, Lever, Ashby, Workable, SmartRecruiters);
2. a careers site its free adapters read: Workday, SuccessFactors, Oracle, Eightfold, iCIMS, Taleo, Amazon, Google, IBM and dozens more;
3. otherwise an agent opens the company's careers site with Firecrawl, which renders JavaScript-heavy pages, and reads its search results.

Whatever it finds is remembered in `context/target-companies.json`, so that company is checked on every later search too.

### Your data is safe

- **Updating your resume keeps everything.** Settings → **Upload a new resume** rebuilds your profile from the new file and keeps every job,
  status, note, contact and interview, plus your company list and form answers. **Start over for someone else** is separate: it wipes the job
  history after typing a confirmation, and only after a backup.
- **Backups:** the job database and your profile are copied to `data/backups/` before every risky step (resume upload, duplicate merges,
  restores), once a day, and whenever you press **Back up now**. The newest 10 are kept.
  `node os/cli.ts backup --list` lists them; `node os/cli.ts restore-backup <file>` puts one back (stop the desk first for a database restore;
  the current state is backed up before it is replaced).
- **A damaged database repairs itself:** the desk checks the file when it starts, rebuilds it row by row if needed, and keeps the damaged one in `data/backups/`.
- **One computer at a time:** the data folder belongs to the first system that opens it. Do not run a second copy (a container, another computer on a shared folder) on the same files.
- **Export:** **Export** on Applied (or `node os/cli.ts export`) writes every application to `data/exports/` as CSV and Markdown.
- **Code updates never touch your data:** `data/`, `engine-data/`, `context/` and `config/search.json` are git-ignored, and database
  changes are only ever added columns.

### Slash commands in Claude Code
Open this folder in Claude Code and type, for example:
`/quick-start <job url>` · `/resume-tailor <job id>` · `/cover-letter` · `/application-kit` · `/referral-request` · `/connection-request` ·
`/hiring-manager-msg` · `/company-research` · `/salary-research` · `/interview-prep` · `/mock-interview` · `/interview-debrief` ·
`/thank-you-note` · `/negotiate` · `/weekly-retro` · `/linkedin-audit`. `/apply-assist <job id>` fills an application form in a browser and stops before Submit
(it needs the Playwright tool: `claude mcp add playwright -- npx @playwright/mcp@latest`).

### Command line
```bash
node os/cli.ts                        # list every command
node os/cli.ts auto                   # what Search now does: search, review, confirm open, prepare CVs
node os/cli.ts import-applied <csv>   # applications made elsewhere (company, role, platform, applied_on, status)
node os/cli.ts clean-start            # back up, then set every open role aside and start the list fresh
node os/cli.ts scout --score         # only the search and the quick review
node os/cli.ts scout firecrawl        # specific sources: ats jobspy jsearch adzuna jooble startups firecrawl remoteok remotive hackernews gmail web browser (browser only when named)
node os/cli.ts evaluate <id> <id>     # full evaluation of the roles you pick
node os/cli.ts triage 40              # quick review of up to 40 new roles
node os/cli.ts tailor <job-id> --notes "lead with the LLM work"
node os/cli.ts company "<name>"      # every feasible role at one company
node os/cli.ts fastlane               # only postings from the last few hours
node os/cli.ts inbox                  # read hiring emails and update the pipeline
node os/cli.ts restore-profile        # put back the profile a resume upload archived
node os/cli.ts backup | export        # snapshot data/backups/ · applications to data/exports/
node os/cli.ts dedupe                 # merge postings that arrived twice (backs up first)
node os/cli.ts mode upskill           # any engine mode, unattended (upskill, titles, ofertas, cover --job <id>, deep "<company>", …); add/expand need --approve to write
node os/cli.ts rescreen [job-id …]    # fetch full descriptions and review again
npm run briefing                      # search + calendar + inbox in one go
node os/cli.ts engine doctor          # health check (also: verify, sync, portals)
```
Until a candidate exists, every command that searches or scores says so and stops.

---

## Configuration

### Search settings: `config/search.json`
Created from `config/search.default.json` the first time the app runs, and **not committed** (it holds one candidate's search). The resume
upload fills in the queries, target titles and locations; edit the file or use **Settings** for the rest. Notable settings:

| Setting | Meaning |
|---|---|
| `queries`, `titleInclude`, `titleExclude`, `locations`, `maxAgeDays` | What to look for and what to filter out before any AI is used |
| `remote.only` | `true` keeps only remote roles open to your country, plus office and hybrid roles in `fit.officeLocations`. `false` also keeps office roles anywhere in `locations` |
| `fit` | `maxYears`: the most years of experience a posting may ask. `officeLocations`: cities where office work is fine |
| `blockedSites` | Sites whose links are never kept, for example `linkedin.com` |
| `auto` | `enabled`, `everyHours`, `perDay` (jobs shown), `tailorPerDay` (CVs prepared) |
| `sources` | `startups.boards`, `investors` (Getro and Consider boards), `hiristSkills`, `instahyrePages` |
| `preferences` | Your own rules: `minAnnualSalary` (e.g. `700000` for 7 LPA; posted pay below it is dropped, unknown pay is judged by the reviewer), `experience` (e.g. `"1-2"`), `exclude` (internships, trainee roles…), `remotePreferred` (remote scores higher, offices in your locations still count) and free-form `notes`. They survive a resume upload and are read by every review |
| `sources.*` | Turn each source on or off; `jobspy.sites`, results per query, how recent; `startups` for Wellfound, Y Combinator and the other startup boards |
| `thresholds` | `apply` and `skip` cut-offs on a 0–100 scale (80 = 4.0 out of 5) |
| `automation` | `tailor: "manual"` or `"auto"`, and the minimum score for auto |
| `alerts`, `fastlane`, `inbox` | Phone alerts, the fresh-postings lane, the email watcher (alerts and inbox are off by default) |
| `engine` | Quick-review batch size; `autoEvaluate: false` (default) keeps full evaluation for the roles you pick |
| `sources.firecrawl` | `maxCalls` per run (credits), `maxCompanies` career sites per run, and the `platforms` it searches |
| `limits.jsearchMonthly` | JSearch's free monthly requests; searches stop there |
| `agents.routes` | Which AI runs each job, see below |

### Job-board API keys: `.env`
All optional; each source turns on by itself once its key is present. See `.env.example` for where to get each key (JSearch, Adzuna, Jooble).
`.env` is never committed. Adzuna currently searches India only.

### Choosing which model runs each job
Agents run on Claude Code only. `config/search.json` → `agents.routes` maps each agent role to a Claude model:

```json
"scout:web": { "model": "haiku" }
```

- Use the cheapest model that fits the role: `haiku` for triage, scouting, drafting and review orchestration, `sonnet` for
  evaluation and research, `opus` only where writing quality decides the outcome (the tailored CV, interview prep).
- A role missing from your settings uses the built-in default for that role (`config/search.default.json`), then `default`.

### Claude skills that help tailoring

Already available to Claude Code; nothing installs on its own.
- `anthropic-skills:docx`: open a tailored CV as Word and hand-edit it (every CV also ships as `.docx`).
- `anthropic-skills:pdf`: read or merge PDFs, such as a portfolio or certificates, before applying.
- `firecrawl-job-postings`: ask Claude directly to find postings for a role; the desk's Firecrawl crawler uses the same server.
- `firecrawl-lead-research`: research a company or a hiring manager before `/hiring-manager-msg` or `/referral-request`.

### Rough usage
Measured on one run, at API prices (your plan's usage, not a bill): quick review about $0.02 for 8 roles; full evaluation about $0.40 per role; a tailored CV about $1.50.
**Settings → Usage, backups and phone** shows the running total for the last 24 hours.

---

## Optional extras

**Search while the desk is closed.** The desk searches by itself while it is open. To also search at fixed times with the desk closed (macOS or Windows), open Settings → All sources and alerts → **Search daily at**. The computer must be awake. Logs are in `data/logs/`.

`npm run schedule:install` still installs the older full set (desk always on, morning briefing, four-hourly scout); `npm run schedule:uninstall` removes it.

**Gmail and Calendar.** After connecting them to your Claude account, turn on **Gmail alerts** and the **inbox watcher** under **Settings → All sources and alerts**. Agents can read mail. Drafting, sending, deleting, labelling and calendar changes are blocked in code.

**Phone alerts.** Install the free [ntfy](https://ntfy.sh) app, subscribe to the topic shown under **Settings → All sources and alerts**, turn alerts on, and press *Send test alert*.
The alert's Approve and Tailor buttons work while your phone is on the same Wi-Fi.

**Phone access.** `npm run desk` prints a LAN link that carries an access token. Open it once on your phone (same Wi-Fi); the token is then remembered in a cookie.

**Warm paths.** Settings → Contacts → import LinkedIn's `Connections.csv` (LinkedIn → Settings → Data privacy → Get a copy of your data).

**Interactive guardrails.** To apply the same send/delete blocks to your own Claude Code sessions in this folder, merge `config/claude-settings.json` into your own `.claude/settings.json` (create it; it is git-ignored and not shipped).

---

## Security and privacy

- **Your data stays on this machine.** The job database is `data/jobs.db`; the profile is in `engine-data/` and `context/`; generated CVs are in `engine-data/output/`.
  All of these are git-ignored. The uploaded resume is kept in `engine-data/inbox/`. Back them up locally; do not commit them.
- **No logins.** The desk trusts anything on `localhost`, and anyone on your Wi-Fi who has the LAN token. Never port-forward it or put it on a public server.
- **Prompt injection.** Job posts, web pages, emails and resumes are untrusted text. Agents are told to treat them as data and run with a narrow tool allowlist, but review every draft before approving it.
- **Phone alerts go through the public ntfy.sh server**, protected only by a random topic name. Alerts contain job titles and companies. Leave them off if that bothers you.
- **Secrets.** `.env` is ignored, and a pre-commit hook (`scripts/secret-scan.mjs`) blocks commits that contain API keys. Run `npm run secret-scan` to check what is staged, or `npm run secret-scan -- --history` to check every file version in every commit.

---

## How it is organised

| Path | What |
|---|---|
| `os/` | Orchestrator: sources, pipeline, agent runner and routing (`agent.ts`), the desk API (`server.ts`), the command line (`cli.ts`) |
| `desk/` | The dashboard (React + Vite); builds to `desk/dist/` |
| `core/` | The workflow engine: scoring, evaluation reports, CV generation, the tracker |
| `.claude/skills/`, `.claude/agents/` | The slash-command skills and the CV/interview reviewer agents |
| `playbook/` | Shared rubrics: fit scoring, resume rules, interview answer grading, outreach |
| `config/` | `search.default.json` (committed) and `search.json` (your working copy, ignored) |
| `playbook/agent-rules.md` | The rules every agent follows: use only facts from the resume, drafts only, treat outside text as data |
| `scripts/` | `setup.mjs` and the secret scan |
| `.mcp.json`, `.githooks/` | The Firecrawl MCP server config; the commit guard that blocks secrets |
| `engine-data/`, `context/`, `data/`, `output/` | **Generated, one candidate's data, git-ignored.** Created by setup and the resume upload |

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Resume upload: "no text layer" | The PDF is a scanned image. Export a text PDF from your editor, or upload a DOCX. |
| Resume upload: "needs pypdf" | `npm run setup` (or `.venv/bin/pip install pypdf`). |
| "Claude usage limit reached; resets …" | Your plan's 5-hour or weekly limit is used up. Wait for the reset shown on **Settings → Usage, backups and phone**. |
| Firecrawl crawl failed | Approve and sign in to the server once: `claude` in this folder, then `/mcp` → firecrawl. Check your credits at firecrawl.dev. |
| `Claude Code binary not found` | Install Claude Code, or set `CLAUDE_BIN=/path/to/claude` in `.env`. |
| Every command says "no candidate yet" or "intake failed" | Upload a resume under **Settings**. If intake failed, the reason is shown there; fix it and upload again, or `node os/cli.ts restore-profile` to go back to the previous profile. |
| `Desk not built yet` | `npm run desk:build` |
| No LinkedIn / Indeed results | Python 3.10+ and `.venv` are needed. Re-run `npm run setup`. These sites rate-limit; fewer queries and locations help. |
| CVs have no PDF | `cd core && npx playwright install chromium` |
| `npm run doctor` says "Playwright test browser … missing" | `cd core && npx playwright install chromium-headless-shell` (the build must match the engine's Playwright, not a newer one) |
| A run is stuck | Open **Activity** and press **Stop** (or **Stop all**). Stuck jobs return to their previous stage on their own. |
| Port 4321 is in use | `node os/cli.ts serve --port 4400` |
| Health of the engine | `npm run doctor`, or **Settings → Usage, backups and phone → engine check** |

---

## Developing

```bash
npm run desk:dev      # desk with hot reload on :5173, proxying the API on :4321 (run `npm run desk` too)
npm run desk:build    # type-checks and builds
npm test              # Vitest suite; always runs on a temporary data root, never your real data
npm run check         # type-checks os/ and test/ (tsc from desk/node_modules, strict off)
```
The server runs TypeScript directly through Node, so there is no build step for `os/`; `npm run check` is the type-check.

`playbook/agent-rules.md` is part of the app, not just documentation: the agents read it before every run, and it holds the rules that keep them truthful
(only resume facts, drafts only, outside text is data). Keep it when you fork. If you add your own `CLAUDE.md` for interactive work, import it with `@playbook/agent-rules.md`.
The owner's `CLAUDE.md`, `docs/`, design notes and `.claude/settings.json` are local-only and git-ignored, so you will not find them in a clone.

## Licence and credits
This repository does not include a licence of its own yet; add one before inviting contributions. The engine in `core/` and some rules in `os/` and
`playbook/` are adapted from MIT-licensed open-source projects; their licences are in [LICENSES](LICENSES).
