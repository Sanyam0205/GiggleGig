# GiggleGig user guide

GiggleGig finds roles that fit you, reviews them, and drafts a tailored CV and cover letter for the ones you pick. **It drafts; you decide and send.** It runs on your own computer, with your own Claude Code sign-in and your own data. Nobody else sees it, and it has no accounts.

## Before you start

You need a Mac or Windows PC, [Node.js](https://nodejs.org) 23.6 or newer, and [Claude Code](https://claude.com/claude-code), signed in. Python 3.10 or newer is optional: without it, PDF and Word resume uploads and the JobSpy job boards are skipped. On Windows you also need [Git for Windows](https://git-scm.com/download/win).

1. In a terminal, in the GiggleGig folder: `npm run setup`. It installs everything and builds the desk. Run it again any time; it skips what is done.
2. Run `claude` once in a terminal and sign in, if you have not already.
3. Start the desk: `npm run desk`, then open the address it prints (`http://localhost:4321`).

`npm run doctor` checks everything (Node, Claude Code and its sign-in, Python, the browser) and says what to fix.

## Your first search

**Today** shows a "Getting started" list until these are done:

1. **Claude Code signed in.** The agents that review roles and write drafts run through it.
2. **Your resume.** On **Profile**, press **Update resume** and choose your resume (PDF, Word, text or Markdown, up to 5 MB). GiggleGig builds your profile from it in a few minutes. Every CV it writes later is fact-checked against this resume.
3. **What the resume does not say.** "Needs you" on Profile asks for the facts it will not guess: your country, your currency, your level. Until you answer, the features that need them stay off.
4. **Search.** Press **Search everything now** on Find (or Search on Today or Review). Roles appear as each source finishes, and each gets a quick review.

## Every day

- **Review**: every role worth a look, best fit first. Read the full description and the checks beside it. **Evaluate** writes a full report (requirement by requirement, pay, red flags, a verdict). **Change status…** moves a role yourself, for example to applied when you applied on your own; **Open full sheet** shows everything about it. A repost whose page shows an old date is skipped for you. A role is marked **Closes in 3d** when its posting gives a deadline within a week, and **Applied here before** when you already applied to another role at that company. Today asks you about applications with no reply in 60 days, and a role at interview stage has a **Check for red flags** box. A role shows "Check eligibility" or "Check language" when the posting asks for something you may not have. A posting that tries to give instructions to the agents is held back until you have read it.
- **Tailor CV** writes a one-page CV for that role from your resume. Three reviewers check it and one revision fixes what they flag. It waits on **Today** for your approval, with any warnings (page count, a phrase copied from the posting).
- **Apply yourself.** Approving opens the apply page. You apply, then press **Mark applied**. GiggleGig keeps an exact copy of the CV, letter and posting you sent.
- **Cover letter**: on a role, the **Cover letter** tab asks you a few questions, then drafts the letter.
- **Applications**: everything you acted on, by stage, with interview prep and **Compare offers**.

## Grow your profile

On Profile → Resume & preferences:

- **How you work and how you write.** A few lines on how you like to work, and a sample of your own writing. Reviews use the first for team fit; letters match the voice of the second.
- **Find skills your resume leaves out** and **Add a project or article** show a proposal first. Nothing changes until you press **Approve and add to my profile**, and a backup is taken first.
- **What to learn next**, **Is this course worth it?**, **Is this side project worth it?** give advice only.
- On Find, **Also try these titles** suggests job titles your search misses.

## Sources

Profile → Sources & alerts lists every source with what it found. Switch sources on or off there. Optional extras:

- **Job-board API keys** in the `.env` file (JSearch, Adzuna, Jooble, Firecrawl).
- **Alert emails** from Gmail, read-only, once you confirm the Google account is yours.
- **Boards read in a browser window**, for boards that block the other sources. Paste the address of a search you ran on the board. **Read now** opens a visible window that is never signed in, reads one or two pages slowly, and stops at any sign-in page or CAPTCHA. The board's terms may forbid this; a block on your connection is your risk, so each board is off until you switch it on.

## What it will never do

- Send an email or a message, create a Gmail draft, submit an application, accept an invitation or change your calendar. It prepares drafts; you copy and send them yourself.
- Invent experience. Everything it writes must be backed by your resume.
- Send your resume or profile to any website. Only job and company addresses leave your computer, plus what Claude Code itself sends to Claude.
- Search or review before your profile is ready.

## Your data

Everything stays in the GiggleGig folder on your computer: the job database in `data/`, your profile in `context/` and `engine-data/`, drafts in `output/`. A backup is taken before every risky step (a new resume, a profile addition, a merge); ten are kept in `data/backups/`. Profile → Usage & data has **Back up now** and **Export applications**.

**Update resume** keeps your jobs and applications. **Start a new candidate** clears them (after a backup) and starts over with someone else's resume.

The desk answers only on this computer. **Phone access** (Profile → Usage & data) lets your phone on the same Wi-Fi open it with a private link. Do not open it to the internet: the link is not a password.

## When something goes wrong

- The desk says it is not built: run `npm run setup`.
- An agent run fails at once: run `npm run doctor`; Claude Code may be signed out or at its usage limit (Profile → Usage & data shows the limit).
- A source finds nothing: Profile → Sources & alerts shows each source's last result and error.
- Every agent run is in **Agents** (bottom of the rail), step by step, with **Stop**.

## Help & About

This guide is also in the desk under **Help**. GiggleGig is open-source software that runs entirely on your computer. Its licences are in the `LICENSES` file in the GiggleGig folder.
