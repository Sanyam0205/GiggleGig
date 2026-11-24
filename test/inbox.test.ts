// Hiring email is external content: what it may do to a job's status is limited (G-39).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(),
}));
vi.mock('../os/notify.ts', async (original) => ({ ...(await original<typeof import('../os/notify.ts')>()), push: vi.fn(async () => undefined) }));

import { runAgent } from '../os/agent.ts';
import { saveSearch } from '../os/config.ts';
import { db, setJobStatus } from '../os/db.ts';
import { emailMove, watchInbox } from '../os/pipeline/inbox.ts';
import { decide } from '../os/server.ts';
import { acknowledgeGmail, addManualJob } from '../os/store.ts';

let n = 0;
const job = (company: string, title: string, status: string) => {
  const id = addManualJob(`https://example.test/inbox/${++n}`, 'A job description.', company, title);
  setJobStatus(id, status);
  return id;
};
const statusOf = (id: string) => (db.prepare('SELECT status FROM jobs WHERE id = ?').get(id) as any).status as string;
const confirmSlips = (id: string) => db.prepare(`SELECT id, status, body FROM queue WHERE kind = 'status-change' AND job_id = ?`).all(id) as any[];
const inboxSays = (...events: object[]) => vi.mocked(runAgent).mockResolvedValueOnce({ runId: 1, ok: true, text: '', data: { events } } as any);
let thread = 0;
const email = (company: string, kind: string, role?: string) => ({ threadId: `t${++thread}`, company, kind, role, summary: `${kind} from ${company}` });

beforeEach(() => {
  vi.mocked(runAgent).mockReset();
  saveSearch((c) => { c.inbox = { ...c.inbox, enabled: true }; });
  acknowledgeGmail();
});

describe('emailMove', () => {
  it('moves an applied-for job forward on its own', () => {
    expect(emailMove('applied', 'interview')).toEqual({ target: 'interviewing', how: 'auto' });
    expect(emailMove('applied', 'assessment')).toEqual({ target: 'interviewing', how: 'auto' });
  });
  it('asks first for rejections, offers, and anything on a job not yet applied for', () => {
    expect(emailMove('interviewing', 'rejection').how).toBe('confirm');
    expect(emailMove('interviewing', 'offer').how).toBe('confirm');
    expect(emailMove('approved', 'application-received')).toEqual({ target: 'applied', how: 'confirm' });
    expect(emailMove('awaiting-approval', 'interview').how).toBe('confirm');
  });
  it('never moves backwards, and ignores kinds that carry no status', () => {
    expect(emailMove('offer', 'interview').how).toBe('none');
    expect(emailMove('interviewing', 'application-received').how).toBe('none');
    expect(emailMove('applied', 'recruiter-reply').how).toBe('none');
    expect(emailMove('offer', 'offer').how).toBe('none');
  });
});

describe('watching the inbox', () => {
  it('applies a forward move and records the interview', async () => {
    const id = job('Alpha Co', 'Engineer', 'applied');
    inboxSays(email('Alpha Co', 'interview'));
    await watchInbox();
    expect(statusOf(id)).toBe('interviewing');
    expect(db.prepare('SELECT round FROM interviews WHERE job_id = ?').all(id)).toEqual([{ round: 'interview' }]);
  });

  it('turns a rejection into a slip; the job moves only when the user approves it', async () => {
    const id = job('Beta Co', 'Engineer', 'interviewing');
    inboxSays(email('Beta Co', 'rejection'));
    await watchInbox();
    expect(statusOf(id)).toBe('interviewing');
    const [slip] = confirmSlips(id);
    expect(JSON.parse(slip.body).jobStatus).toBe('rejected');
    expect(decide(slip.id, 'approve')).toEqual({ status: 'done' });
    expect(statusOf(id)).toBe('rejected');
  });

  it('a rejected confirmation slip leaves the job as it was', async () => {
    const id = job('Gamma Co', 'Engineer', 'interviewing');
    inboxSays(email('Gamma Co', 'offer'));
    await watchInbox();
    decide(confirmSlips(id)[0].id, 'reject');
    expect(statusOf(id)).toBe('interviewing');
  });

  it('never moves an offer back to interviewing', async () => {
    const id = job('Delta Co', 'Engineer', 'offer');
    inboxSays(email('Delta Co', 'interview'));
    await watchInbox();
    expect(statusOf(id)).toBe('offer');
    expect(confirmSlips(id)).toHaveLength(0);
  });

  it('asks before marking a job applied that the user has not marked applied', async () => {
    const id = job('Epsilon Co', 'Engineer', 'awaiting-approval');
    inboxSays(email('Epsilon Co', 'application-received'));
    await watchInbox();
    expect(statusOf(id)).toBe('awaiting-approval');
    expect(confirmSlips(id)).toHaveLength(1);
  });

  it('with several roles at a company and none named, moves nothing; a named role is matched', async () => {
    const a = job('Zeta Co', 'Backend Engineer', 'applied');
    const b = job('Zeta Co', 'Data Analyst', 'applied');
    inboxSays(email('Zeta Co', 'interview'));
    await watchInbox();
    expect([statusOf(a), statusOf(b)]).toEqual(['applied', 'applied']);
    inboxSays(email('Zeta Co', 'interview', 'Data Analyst'));
    await watchInbox();
    expect([statusOf(a), statusOf(b)]).toEqual(['applied', 'interviewing']);
  });

  it('handles a thread seen twice once, and opens one slip per pending change', async () => {
    const id = job('Eta Co', 'Engineer', 'interviewing');
    const e = email('Eta Co', 'rejection');
    inboxSays(e);
    await watchInbox();
    inboxSays(e, { ...e, threadId: 'another-thread' });
    await watchInbox();
    expect(confirmSlips(id)).toHaveLength(1);
  });
});
