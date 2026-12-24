# GiggleGig user guide

GiggleGig finds roles that fit you, reviews them, and drafts a tailored CV and cover letter for the ones you pick. **It drafts; you decide and send.** It runs on your own computer, with your own Claude Code sign-in and your own data. Nobody else sees it, and it has no accounts.

## Before you start

You need a Mac or Windows PC, [Node.js](https://nodejs.org) 23.6 or newer, and [Claude Code](https://claude.com/claude-code), signed in. Python 3.10 or newer is optional: without it, PDF and Word resume uploads and the JobSpy job boards are skipped. On Windows you also need [Git for Windows](https://git-scm.com/download/win).

1. In a terminal, in the GiggleGig folder: `npm run setup`. It installs everything and builds the desk. Run it again any time; it skips what is done.
2. Run `claude` once in a terminal and sign in, if you have not already.
3. Start the desk: `npm run desk`, then open the address it prints (`http://localhost:4321`).

`npm run doctor` checks everything (Node, Claude Code and its sign-in, Python, the browser) and says what to fix.

## Your first search

**Jobs** shows a "Getting started" list until these are done:

1. **Claude Code signed in.** The agents that review roles and write drafts run through it.
2. **Your resume.** In **Settings**, press **Upload a new resume** (PDF, Word, text or Markdown, up to 5 MB). GiggleGig builds your profile from it in a few minutes. Every CV it writes later is checked against it.
3. **What the resume does not say.** Settings asks for the facts it will not guess: your country, your currency, your level.
4. **Search.** Press the button. After this first time it searches by itself while the desk is open.

## Every day

Open **Jobs**. You see at most ten. Each fits your rules, was read in full and was open when last checked.

- **Apply** checks the posting once more, opens it, and asks whether you applied. Press **Yes, I applied** and it moves to Applied. If the page says the job is closed, press **It was closed**.
- **Tailor CV** writes a one-page CV for that role in about 10 minutes. For the best one or two a day it is already there: **See your CV**.
- **Not for me** asks why. The next reviews learn from your answer.
- **Show maybes** lists open roles that are a weaker fit.

A job's title opens the full description, a deeper evaluation, a cover letter, drafted form answers and a referral message.

**Applied** shows what needs you: messages to send, and applications with no reply for 60 days. Use **Update…** when you hear back.

## Settings

- **Works by itself:** automatic search on or off, how often, how many jobs to show, how many CVs to prepare a day.
- **Your rules:** the most years a job may ask, the lowest pay, the cities where office work is fine, job titles to search for and to avoid.
- **Where it looks:** every board and what it gave you.
- **More:** single sources and alerts, ways to grow your profile, contacts, usage, backups and phone access.

## What it will never do

- Send an email or a message, create a Gmail draft, submit an application, accept an invitation or change your calendar. It prepares drafts; you copy and send them yourself.
- Invent experience. Everything it writes must be backed by your resume.
- Send your resume or profile to any website. Only job and company addresses leave your computer, plus what Claude Code itself sends to Claude.
- Search or review before your profile is ready.

## Your data

Everything stays in the GiggleGig folder on your computer: the job database in `data/`, your profile in `context/` and `engine-data/`, drafts in `output/`. A backup is taken every day and before every risky step; ten are kept in `data/backups/`. Settings → Usage, backups and phone has **Back up now** and **Export applications**.

**Upload a new resume** keeps your jobs and applications. **Start over for someone else** clears them (after a backup) and starts over with someone else's resume.

The desk answers only on this computer. **Phone access** (Settings → Usage, backups and phone) lets your phone on the same Wi-Fi open it with a private link. Do not open it to the internet: the link is not a password.

## When something goes wrong

- The desk says it is not built: run `npm run setup`.
- Jobs says your Claude sign-in expired: open Terminal, run `claude`, type `/login`, then press **I signed in**.
- The desk says the folder belongs to another system: a second copy (such as a container) tried to use the same files. Run only one.
- An agent run fails at once: run `npm run doctor`; Claude Code may be signed out or at its usage limit (Settings → Usage, backups and phone shows the limit).
- A source finds nothing: Settings → All sources and alerts shows each source's last result and error.
- Every agent run is in **Activity** (bottom of the rail), step by step, with **Stop**.

## Help & About

This guide is also in the desk under **Help**. GiggleGig is open-source software that runs entirely on your computer. Its licences are in the `LICENSES` file in the GiggleGig folder.
