// Status transitions: evaluation buckets, slip decisions, the Gmail draft states, and the tracker mirror both ways.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// No engine script and no agent ever runs in tests.
vi.mock('../os/engine/run.ts', async (original) => ({
  ...(await original<typeof import('../os/engine/run.ts')>()),
  engineScript: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })),
}));
vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => ({ runId: 1, ok: false, text: '', error: 'not mocked for this test' })),
}));

import { runAgent } from '../os/agent.ts';
import { db, setJobStatus } from '../os/db.ts';
import { applyEmails, attachable, downloadUrl, draftPreview, emailApplication, gmailComposeUrl } from '../os/drafts.ts';
import { ENGINE_FILES } from '../os/engine/paths.ts';
import { JOBS_OUT } from '../os/paths.ts';
import { bucketFor } from '../os/engine/reports.ts';
import { engineScript } from '../os/engine/run.ts';
import { syncFromTracker } from '../os/engine/sync.ts';
import { promoteDue } from '../os/pipeline/tailor.ts';
import { decide, reap } from '../os/server.ts';
import { acknowledgeGmail, addContact, addManualJob, addQueue, gmailAcknowledged, STAGES } from '../os/store.ts';

let n = 0;
const newJob = () => addManualJob(`https://example.test/job/${++n}`, 'A job description.', 'Example Co', 'Engineer');
const jobStatus = (id: string) => (db.prepare('SELECT status FROM jobs WHERE id = ?').get(id) as any).status as string;
const slip = (id: number) => { const q = db.prepare('SELECT * FROM queue WHERE id = ?').get(id) as any; return { ...q, body: JSON.parse(q.body) }; };
const history = (id: string) => (db.prepare('SELECT status, note FROM job_history WHERE job_id = ? ORDER BY id').all(id) as any[]);

beforeEach(() => { vi.mocked(runAgent).mockReset(); vi.mocked(engineScript).mockClear(); });

describe('statuses', () => {
  it('has exactly the 17 desk statuses', () => {
    expect(STAGES).toHaveLength(17);
    expect(new Set(STAGES).size).toBe(17);
  });

  it('buckets an evaluation by decision and score', () => {
    expect(bucketFor('Skip', 4.8)).toBe('skipped');
    expect(bucketFor('Apply', 3.0)).toBe('shortlisted');
    expect(bucketFor(undefined, 4.0)).toBe('shortlisted');
    expect(bucketFor('Consider', 3.7)).toBe('needs-referral');
    expect(bucketFor('Consider', 3.4)).toBe('skipped');
    expect(bucketFor(undefined, undefined)).toBe('skipped');
  });

  it('records every status move in the history', () => {
    const id = newJob();
    setJobStatus(id, 'shortlisted', 'picked');
    setJobStatus(id, 'tailoring');
    expect(history(id)).toEqual([{ status: 'shortlisted', note: 'picked' }, { status: 'tailoring', note: null }]);
    expect(jobStatus(id)).toBe('tailoring');
  });
});

describe('slip decisions', () => {
  it('approve → approved, done → applied', () => {
    const id = newJob();
    const q = addQueue('application', id, 'Engineer · Example Co', { applyUrl: 'https://example.test/apply' });
    expect(decide(q, 'approve')).toEqual({ status: 'approved' });
    expect([slip(q).status, jobStatus(id)]).toEqual(['approved', 'approved']);
    decide(q, 'done');
    expect([slip(q).status, jobStatus(id)]).toEqual(['done', 'applied']);
  });

  it('reject skips the job', () => {
    const id = newJob();
    const q = addQueue('application', id, 't', {});
    decide(q, 'reject');
    expect([slip(q).status, jobStatus(id)]).toEqual(['rejected', 'skipped']);
  });

  it('a finished referral schedules its follow-ups and warms the contact', () => {
    const id = newJob();
    const contact = addContact('Example Co', 'Sam Example');
    const q = addQueue('referral', id, 'Referral ask', { channel: 'linkedin', body: 'hi', sequence: { step: 1, next: [{ afterDays: 4, body: 'nudge 1' }, { afterDays: 9, body: 'nudge 2' }] } }, { contactId: contact });
    decide(q, 'approve');
    decide(q, 'done');
    expect(jobStatus(id)).toBe('referral-pending');
    const followups = db.prepare(`SELECT status, due_at FROM queue WHERE kind = 'followup' AND job_id = ?`).all(id) as any[];
    expect(followups).toHaveLength(2);
    expect(followups.every((f) => f.status === 'scheduled' && f.due_at)).toBe(true);
    expect((db.prepare('SELECT relationship FROM contacts WHERE id = ?').get(contact) as any).relationship).toBe('requested');
  });

  it('releases a scheduled follow-up only when it is due', () => {
    const due = addQueue('followup', null, 'due', {}, { dueAt: '2000-01-01 00:00:00' });
    const later = addQueue('followup', null, 'later', {}, { dueAt: '2999-01-01 00:00:00' });
    promoteDue();
    expect([slip(due).status, slip(later).status]).toEqual(['pending', 'scheduled']);
  });

  it('rejects an unknown action', () => {
    expect(() => decide(addQueue('email', null, 't', {}), 'send')).toThrow(/unknown action/);
  });

  it('a second "done" fails instead of scheduling the follow-ups twice (G-38)', () => {
    const id = newJob();
    const q = addQueue('referral', id, 'Referral ask', { body: 'hi', sequence: { next: [{ afterDays: 4, body: 'nudge' }] } });
    decide(q, 'approve');
    decide(q, 'done');
    expect(() => decide(q, 'done')).toThrow(/already done/);
    expect(db.prepare(`SELECT COUNT(*) n FROM queue WHERE kind = 'followup' AND job_id = ?`).get(id)).toEqual({ n: 1 });
  });

  it('a rejected slip cannot be approved, so its skipped job stays skipped', () => {
    const id = newJob();
    const q = addQueue('application', id, 't', {});
    decide(q, 'reject');
    expect(() => decide(q, 'approve')).toThrow(/already rejected/);
    expect(jobStatus(id)).toBe('skipped');
  });

  it('an application must be approved before it is marked applied; follow-ups and referrals need not be', () => {
    const id = newJob();
    const app = addQueue('application', id, 't', {});
    expect(() => decide(app, 'done')).toThrow(/already pending; cannot done/);
    expect(jobStatus(id)).not.toBe('applied');
    expect(decide(addQueue('followup', null, 'f', { body: 'x' }), 'done')).toEqual({ status: 'done' });
    expect(decide(addQueue('referral', newJob(), 'r', { body: 'x' }), 'done')).toEqual({ status: 'done' });
    expect(() => decide(addQueue('email', null, 'e', { body: 'x' }), 'done')).toThrow(/cannot done/);
  });

  it('the desk\'s "I sent it: mark sent" closes a pending email slip of any kind, but never an application', () => {
    for (const kind of ['email', 'thank-you', 'hiring-manager'] as const) {
      expect(decide(addQueue(kind, null, kind, { channel: 'email', to: 'a@example.test', body: 'x' }), 'done')).toEqual({ status: 'done' });
    }
    const id = newJob();
    expect(() => decide(addQueue('application', id, 'a', { channel: 'email' }), 'done')).toThrow(/cannot done/);
    expect(jobStatus(id)).not.toBe('applied');
  });

  it('accepts only message-text edits, and only on an open slip (G-40)', () => {
    const q = addQueue('email', null, 'e', { to: 'a@example.test', body: 'old' });
    expect(() => decide(q, 'approve', { to: 'attacker@example.test' })).toThrow(/only the message text/);
    expect(() => decide(q, 'approve', { body: 42 })).toThrow(/only the message text/);
    expect(slip(q)).toMatchObject({ status: 'pending', body: { to: 'a@example.test', body: 'old' } });
    decide(q, 'approve', { body: 'new' });
    expect(slip(q).body).toEqual({ to: 'a@example.test', body: 'new' });
    decide(q, 'done');
    expect(() => decide(q, 'reject', { body: 'late' })).toThrow(/already done/);
    expect(slip(q).body.body).toBe('new');
  });
});

describe('email slips are prepared for the user to send by hand', () => {
  const email = { channel: 'email', to: 'recruiter@example.test', subject: 'Hello there & welcome', body: 'A short note.\nSecond line.' };

  it('prepares the text, a Gmail compose link and the files, and never runs an agent', () => {
    const q = addQueue('thank-you', null, 'Thank-you', email);
    const p = draftPreview(q);
    expect(p).toMatchObject({ to: 'recruiter@example.test', subject: 'Hello there & welcome', body: 'A short note.\nSecond line.', problems: [] });
    const url = new URL(gmailComposeUrl(p));
    expect(url.origin + url.pathname).toBe('https://mail.google.com/mail/');
    expect(Object.fromEntries(url.searchParams)).toEqual({ view: 'cm', fs: '1', to: 'recruiter@example.test', su: 'Hello there & welcome', body: 'A short note.\nSecond line.' });
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('approve and "mark sent" move an email slip like any other; nothing reaches Gmail', () => {
    const q = addQueue('email', null, 'Email', email);
    expect(decide(q, 'approve')).toEqual({ status: 'approved' });
    decide(q, 'done');
    expect(slip(q).status).toBe('done');
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('says what is missing instead of guessing', () => {
    expect(draftPreview(addQueue('email', null, 'Email', { ...email, to: 'not an address', body: ' ' })).problems).toEqual([
      'No valid recipient address. Add one before creating the draft.', 'The message body is empty.']);
  });

  it('finds the address a posting gives for applying, and prepares a slip with the tailored CV', () => {
    expect(applyEmails({ description: 'To apply, send your CV to Jobs@Example.test. Questions: privacy@example.test', apply_url: 'mailto:hr@example.test?subject=Hi' }).sort())
      .toEqual(['hr@example.test', 'jobs@example.test']);
    expect(applyEmails({ description: 'We are a team of 12. Contact press@example.test for interviews with media.' })).toEqual([]);
    const id = newJob();
    mkdirSync(join(JOBS_OUT, id), { recursive: true });
    writeFileSync(join(JOBS_OUT, id, 'resume.pdf'), '%PDF-1.4 test');
    writeFileSync(join(JOBS_OUT, id, 'cover-letter.md'), '# Cover letter\n\nDear team, **I** would like to apply.');
    const q = emailApplication(id, 'jobs@example.test');
    expect(slip(q)).toMatchObject({ kind: 'email', status: 'pending' });
    expect(slip(q).body).toMatchObject({ channel: 'email', to: 'jobs@example.test', subject: 'Application: Engineer', body: 'Dear team, I would like to apply.', attachments: [`jobs/${id}/resume.pdf`] });
    expect(draftPreview(q).attachments.map((a) => a.name)).toEqual(['resume.pdf']);
    expect(attachable(q)).toContain(`jobs/${id}/resume.pdf`);
    expect(downloadUrl(`jobs/${id}/resume.pdf`)).toBe(`/files/jobs/${id}/resume.pdf`);
    expect(downloadUrl('engine/output/cv-001.pdf')).toBe('/files/engine/output/cv-001.pdf');
    expect(() => emailApplication(id, 'nobody')).toThrow(/valid address/);
  });

  it('never offers a file outside the job folder', () => {
    const p = draftPreview(addQueue('email', newJob(), 'Email', { ...email, attachments: ['../../data/jobs.db', 'jobs/../../.env'] }));
    expect(p.attachments).toEqual([]);
    expect(p.problems.filter((x) => /Cannot attach/.test(x))).toHaveLength(2);
  });

  it('confirms the Google account once per candidate (needed to read mail and calendar)', () => {
    expect(gmailAcknowledged().acknowledged).toBe(false);
    acknowledgeGmail();
    expect(gmailAcknowledged().acknowledged).toBe(true);
  });
});

describe('tracker mirror', () => {
  const withReport = (num: string) => {
    const id = newJob();
    db.prepare(`UPDATE jobs SET report_num = ?, engine_status = 'Evaluated', status = 'shortlisted' WHERE id = ?`).run(num, id);
    return id;
  };

  it('desk → tracker: a status move on an evaluated job updates its tracker row', () => {
    const id = withReport('041');
    setJobStatus(id, 'interviewing', 'phone screen');
    expect(engineScript).toHaveBeenCalledWith('set-status.mjs', ['--report', '041', 'Interview', '--note', 'phone screen']);
    setJobStatus(id, 'referred'); // not mirrored
    expect(vi.mocked(engineScript).mock.calls.filter((c) => c[0] === 'set-status.mjs')).toHaveLength(1);
  });

  it('tracker → desk: tracker states map onto desk statuses', () => {
    const cases: [string, string, string][] = [['042', 'Applied', 'applied'], ['043', 'Interview', 'interviewing'], ['044', 'Offer', 'offer'],
      ['045', 'Hired', 'accepted'], ['046', 'Rejected', 'rejected'], ['047', 'Discarded', 'withdrawn'], ['048', 'SKIP', 'skipped'], ['049', 'Evaluated', 'shortlisted']];
    const ids = cases.map(([num]) => withReport(num));
    mkdirSync(dirname(ENGINE_FILES.tracker), { recursive: true });
    writeFileSync(ENGINE_FILES.tracker, ['# Applications Tracker', '', '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|',
      ...cases.map(([num, state], i) => `| ${i + 1} | 2026-01-01 | Example Co | Engineer | 4.2/5 | ${state} | ❌ | [${num}](reports/${num}-example.md) | |`)].join('\n') + '\n');
    syncFromTracker();
    expect(ids.map(jobStatus)).toEqual(cases.map((c) => c[2]));
  });
});
