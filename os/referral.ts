// Referral desk: for one role, who to ask and what to say. It only drafts: nothing is sent, the slip waits under Applied for the owner.
// Search links open LinkedIn / Google in the owner's own browser; no candidate data goes to a third party.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTEXT_DIR } from './paths.ts';
import { db } from './db.ts';
import { addQueue, getJob } from './store.ts';
import { warmPaths } from './contacts.ts';
import { loadSearch } from './config.ts';

const enc = encodeURIComponent;

export interface ReferralLink { label: string; url: string; why: string }

/** Where to find the right people at a company. Engineers first (they refer), then recruiters and the hiring side. */
export function referralLinks(company: string, title = '', location = ''): ReferralLink[] {
  const co = company.trim();
  // Country comes from the profile, never a constant: a remote role is searched in the candidate's own country.
  const home = loadSearch().preferences?.country ?? '';
  const where = (!location || /remote|anywhere|worldwide/i.test(location) ? home : location.split(/[,/]/)[0].trim()).trim();
  const li = (kw: string) => `https://www.linkedin.com/search/results/people/?keywords=${enc(kw)}&origin=GLOBAL_SEARCH_HEADER`;
  const google = (q: string) => `https://www.google.com/search?q=${enc(q)}`;
  const role = title.replace(/\b(senior|sr|junior|jr|associate)\b/gi, '').replace(/\s+/g, ' ').trim();
  return [
    { label: 'Engineers at the company', url: li(`${co} software engineer`), why: 'Employees refer; engineers on the hiring team carry the most weight.' },
    ...(where ? [{ label: `Engineers in ${where}`, url: li(`${co} software engineer ${where}`), why: 'Same company and country: easier to share a reply and a referral form.' }] : []),
    { label: 'Recruiters and talent team', url: li(`${co} recruiter talent acquisition`), why: 'Fallback when no engineer replies; they know how referrals are filed.' },
    { label: 'Hiring manager for this role', url: li(`${co} engineering manager ${role}`), why: 'A short note to the manager goes straight to the decision-maker.' },
    { label: 'Open-web check (X-ray)', url: google(`site:linkedin.com/in "${co}" "software engineer" ${where}`.trim()), why: 'Finds profiles LinkedIn search hides outside your network.' },
    { label: 'Company referral policy', url: google(`"${co}" employee referral program careers`), why: 'Many MNCs only accept referrals through an internal form filed by an employee.' },
  ];
}

interface Facts { name: string; title: string; employer: string; since: string; ended?: string }
const NO_FACTS: Facts = { name: '', title: '', employer: '', since: '' };

function candidateFacts(): Facts {
  try {
    const p = join(CONTEXT_DIR, 'base-resume.json');
    if (!existsSync(p)) return NO_FACTS;
    const r = JSON.parse(readFileSync(p, 'utf8'));
    const e = (r.experience ?? [])[0] ?? {};
    return { name: r.candidate?.name ?? r.name ?? '', title: e.role ?? r.candidate?.title ?? '', employer: e.company ?? '', ...(([since = '', end = '']) => ({ since, ended: end && !/present|now|current/i.test(end) ? end : undefined }))(String(e.dates ?? '').split(/[-–]/).map((d: string) => d.trim())) };
  } catch { return NO_FACTS; }
}

export interface ReferralDraft { connectionNote: string; ask: string; followup1: string; followup2: string }

/** Plain templates with [brackets] where the owner adds a real detail. Facts come only from the base resume. */
export function referralDraft(job: { company: string; title: string; apply_url?: string | null }, contactName = '[Name]', facts: Facts = candidateFacts()): ReferralDraft {
  const first = contactName.split(' ')[0] || contactName;
  const me = facts.title && facts.employer && facts.ended ? `I'm a software engineer, until ${facts.ended} ${facts.title} at ${facts.employer}`
    : facts.title && facts.employer ? `I'm a ${facts.title} at ${facts.employer}${facts.since ? ` (since ${facts.since})` : ''}` : `I'm ${facts.name || 'a software engineer'}`;
  const link = job.apply_url ? ` ${job.apply_url}` : '';
  const sign = facts.name ? `\n\nThanks,\n${facts.name}` : '\n\nThanks';
  return {
    connectionNote: `Hi ${first}, ${me} and I'm interested in the ${job.title} role at ${job.company}. Would love to connect and hear what the team is like.`.slice(0, 300),
    ask: `Hi ${first}, thanks for connecting. ${me}, and the ${job.title} role at ${job.company} looks like a close match for my work on [one relevant project, one line].${link}\n\nWould you be comfortable referring me? I can send my resume and a two-line summary to make it easy, and it's fine if you'd rather pass.${sign}`,
    followup1: `Hi ${first}, a gentle nudge on my note about the ${job.title} role at ${job.company}. No pressure at all. If a referral isn't possible, a pointer to the right recruiter would help too.${sign}`,
    followup2: `Hi ${first}, last note from me: I'm applying for the ${job.title} role at ${job.company} and will leave it there. Thank you for your time either way.${sign}`,
  };
}

export function referralKit(jobId: string) {
  const job = getJob(jobId);
  if (!job) throw new Error('no such job');
  const asks = db.prepare(`SELECT q.id, q.kind, q.status, q.title, q.due_at, q.created_at, c.name FROM queue q LEFT JOIN contacts c ON c.id = q.contact_id
    WHERE q.kind IN ('referral','followup') AND q.job_id = ? ORDER BY q.id DESC`).all(jobId);
  return { company: job.company, links: referralLinks(job.company, job.title, job.location ?? ''), draft: referralDraft(job), contacts: warmPaths(job.company), asks };
}

/** The owner is asking this person: add the contact (or reuse one) and queue the ask slip, with nudges at day 4 and 9 once it is marked sent. */
export function logReferralAsk(jobId: string, input: { name: string; role?: string; linkedin?: string; email?: string; body?: string }) {
  const job = getJob(jobId);
  if (!job) throw new Error('no such job');
  const name = String(input.name ?? '').trim().slice(0, 80);
  if (name.length < 2) throw new Error("add the person's name");
  const linkedin = input.linkedin?.trim() || null;
  if (linkedin && !/^https:\/\/([a-z0-9-]+\.)?linkedin\.com\//i.test(linkedin)) throw new Error('the LinkedIn link must start with https://www.linkedin.com/');
  const found = db.prepare('SELECT id FROM contacts WHERE (linkedin IS NOT NULL AND linkedin = ?) OR (company = ? AND name = ?)').get(linkedin, job.company, name) as any;
  const contactId = found?.id ?? Number(db.prepare(`INSERT INTO contacts (company, name, role, linkedin, email, relationship) VALUES (?, ?, ?, ?, ?, 'cold')`)
    .run(job.company, name, input.role?.trim() || null, linkedin, input.email?.trim() || null).lastInsertRowid);
  const d = referralDraft(job, name);
  const body = (input.body?.trim() || d.ask).slice(0, 4000);
  const queueId = addQueue('referral', jobId, `Referral ask · ${name} @ ${job.company}`, {
    channel: 'linkedin', to: name, profileUrl: linkedin, body,
    sequence: { step: 1, next: [{ afterDays: 4, body: d.followup1 }, { afterDays: 9, body: d.followup2 }] },
  }, { contactId });
  return { queueId, contactId };
}
