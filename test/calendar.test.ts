// Calendar sync: off until asked for, links interviews to roles in play, never moves a role backwards, preps what is near.
import { describe, expect, it, vi } from 'vitest';

let reply: { ok: boolean; data?: { interviews: any[] }; error?: string } = { ok: true, data: { interviews: [] } };
vi.mock('../os/agent.ts', async (original) => ({
  ...(await original<typeof import('../os/agent.ts')>()),
  runAgent: vi.fn(async () => reply),
}));
vi.mock('../os/pipeline/tailor.ts', async (original) => ({
  ...(await original<typeof import('../os/pipeline/tailor.ts')>()),
  runSkill: vi.fn(async () => ({ ok: true })),
}));

import { defaultSearch, saveSearch } from '../os/config.ts';
import { db, setJobStatus } from '../os/db.ts';
import { syncInterviews } from '../os/pipeline/calendar.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { runSkill } from '../os/pipeline/tailor.ts';
import { acknowledgeGmail } from '../os/store.ts';

const cfg = { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] };
const add = (company: string, status: string) => {
  ingest([{ source: 'remoteok', company, title: 'Backend Engineer', url: `https://example.test/${encodeURIComponent(company)}`, remote: true }], cfg);
  setJobStatus((db.prepare('SELECT id FROM jobs WHERE company = ?').get(company) as any).id, status);
};
const status = (company: string) => (db.prepare('SELECT status FROM jobs WHERE company = ?').get(company) as any).status as string;
const soon = () => new Date(Date.now() + 12 * 3600_000).toISOString();
const event = (calendarId: string, company: string, start = soon()) => ({ calendarId, company, round: 'hr', start });

describe('calendar sync', () => {
  it('does nothing while off, or before the Google account is confirmed', async () => {
    expect(await syncInterviews()).toMatchObject({ found: 0, skipped: expect.stringContaining('off') });
    saveSearch((c) => { c.calendar = { enabled: true }; });
    expect((await syncInterviews()).skipped).toBeTruthy();
    acknowledgeGmail();
  });

  it('moves a role in play to interviewing, leaves closed and offer roles alone, and preps what is linked', async () => {
    add('Applied Co', 'applied'); add('Offer Co', 'offer'); add('Rejected Co', 'rejected');
    reply = { ok: true, data: { interviews: [event('a', 'Applied Co'), event('b', 'Offer Co'), event('c', 'Rejected Co'), event('d', 'Stranger Co')] } };

    expect(await syncInterviews()).toMatchObject({ found: 4 });
    expect([status('Applied Co'), status('Offer Co'), status('Rejected Co')]).toEqual(['interviewing', 'offer', 'rejected']);
    expect(db.prepare('SELECT COUNT(*) n FROM interviews WHERE job_id IS NULL').get()).toEqual({ n: 2 });
    expect(runSkill).toHaveBeenCalledTimes(2);

    // The same event moved to a new time updates the row instead of adding one.
    const later = new Date(Date.now() + 100 * 3600_000).toISOString();
    reply = { ok: true, data: { interviews: [event('a', 'Applied Co', later)] } };
    await syncInterviews();
    expect(db.prepare('SELECT COUNT(*) n FROM interviews').get()).toEqual({ n: 4 });
    expect((db.prepare(`SELECT scheduled_at FROM interviews WHERE calendar_id = 'a'`).get() as any).scheduled_at).toBe(later);
  });

  it('records a failed scan and changes nothing', async () => {
    add('Second Co', 'applied');
    reply = { ok: false, error: 'no calendar tool' };
    expect(await syncInterviews()).toEqual({ found: 0 });
    expect(status('Second Co')).toBe('applied');
    expect(db.prepare('SELECT status FROM runs ORDER BY id DESC LIMIT 1').get()).toEqual({ status: 'failed' });
  });
});
