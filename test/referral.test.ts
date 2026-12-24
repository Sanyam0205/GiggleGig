// Referral desk: search links name the company, drafts carry only resume facts, and logging an ask only queues a slip (nothing is sent).
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultSearch } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { logReferralAsk, referralDraft, referralKit, referralLinks } from '../os/referral.ts';

describe('referral desk', () => {
  beforeEach(() => { db.exec('DELETE FROM queue; DELETE FROM contacts; DELETE FROM job_history; DELETE FROM jobs;'); });
  const mk = () => {
    ingest([{ source: 'remoteok', company: 'Acme Corp', title: 'Backend Engineer', url: 'https://example.test/jobs/r1', remote: true, location: 'Remote' }],
      { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] });
    return (db.prepare('SELECT id FROM jobs').get() as any).id as string;
  };

  it('builds people-search links for the company', () => {
    const links = referralLinks('Acme Corp', 'Senior Backend Engineer', 'Remote');
    expect(links.length).toBeGreaterThanOrEqual(5);
    expect(links[0].url).toContain('Acme%20Corp');
    expect(links.every((l) => l.url.startsWith('https://'))).toBe(true);
  });

  it('keeps the connection note within LinkedIn\'s 300 characters and invents no facts', () => {
    const d = referralDraft({ company: 'Acme Corp', title: 'Backend Engineer', apply_url: 'https://x.test/1' }, 'Priya Rao', { name: 'A B', title: 'Engineer', employer: 'Foo', since: 'Jul 2025' });
    expect(d.connectionNote.length).toBeLessThanOrEqual(300);
    expect(d.ask).toContain('Priya');
    expect(d.ask).toContain('[one relevant project');
    expect(d.ask).toContain('https://x.test/1');
  });

  it('queues a pending referral slip with nudges, creates the contact once, and sends nothing', () => {
    const id = mk();
    const a = logReferralAsk(id, { name: 'Priya Rao', linkedin: 'https://www.linkedin.com/in/priya' });
    const b = logReferralAsk(id, { name: 'Priya Rao', linkedin: 'https://www.linkedin.com/in/priya' });
    expect(a.contactId).toBe(b.contactId);
    const q = db.prepare(`SELECT status, body FROM queue WHERE id = ?`).get(a.queueId) as any;
    expect(q.status).toBe('pending');
    expect(JSON.parse(q.body).sequence.next.map((n: any) => n.afterDays)).toEqual([4, 9]);
    expect(referralKit(id).asks.length).toBe(2);
  });

  it('rejects a non-LinkedIn profile link', () => {
    expect(() => logReferralAsk(mk(), { name: 'Priya Rao', linkedin: 'https://evil.test/in/priya' })).toThrow(/linkedin/i);
  });

  it('a job that has ended is never written as the current one', () => {
    const d = referralDraft({ company: 'Acme Corp', title: 'Backend Engineer' }, 'Priya', { name: 'A B', title: 'Engineer', employer: 'Foo', since: 'Jul 2025', ended: 'Nov 2026' });
    expect(d.ask).toContain('until Nov 2026 Engineer at Foo');
    expect(d.ask).not.toContain('since');
  });
});
