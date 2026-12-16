// The desk's HTTP guards and a few routes, on a real server bound to localhost.
import { createServer, request, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultSearch } from '../os/config.ts';
import { db } from '../os/db.ts';
import { ingest } from '../os/pipeline/ingest.ts';
import { serve } from '../os/server.ts';

let server: Server;
let port: number;

interface Reply { status: number; body: string }
function call(path: string, o: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  return new Promise<Reply>((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers, timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode ?? 0, body }));
    });
    req.on('timeout', () => req.destroy(new Error('no answer')));
    req.on('error', fail);
    req.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
}

beforeAll(async () => {
  // The desk's timers are not under test and would outlive the database.
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as any);
  port = await new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => { const p = (probe.address() as any).port; probe.close(() => done(p)); });
  });
  server = serve(port);
  await new Promise((done) => server.once('listening', done));
  ingest([{ source: 'remoteok', company: 'Acme Corp', title: 'Backend Engineer', url: 'https://example.test/jobs/s1', remote: true }],
    { ...defaultSearch(), titleInclude: ['engineer'], titleExclude: [], locations: [] });
});
afterAll(() => { server.close(); vi.restoreAllMocks(); });

const jobId = () => (db.prepare('SELECT id FROM jobs').get() as any).id as string;
const status = () => (db.prepare('SELECT status FROM jobs').get() as any).status as string;

describe('request guards', () => {
  it('turns away a foreign Host header', async () => {
    expect((await call('/api/stages', { headers: { host: 'evil.test' } })).status).toBe(421);
  });

  it('refuses a cross-site POST, including an opaque origin, and keeps serving', async () => {
    for (const origin of ['https://evil.test', 'null']) {
      expect((await call(`/api/jobs/${jobId()}/status`, { method: 'POST', headers: { origin }, body: { status: 'skipped' } })).status).toBe(403);
    }
    expect(status()).toBe('sourced');
    expect((await call('/api/stages')).status).toBe(200);
  });

  it('answers a request line it cannot parse, and keeps serving', async () => {
    expect((await call('//')).status).toBe(400);
    expect((await call('/api/stages')).status).toBe(200);
  });

  it('serves no file outside the artifact folders, and survives a malformed path', async () => {
    for (const path of ['/files/..%2f..%2fconfig%2fsearch.json', '/files/engine/..%2fconfig%2fprofile.yml', '/files/%E0%A4%A', '/files/engine/%E0%A4%A']) {
      expect((await call(path)).status, path).toBe(404);
    }
    expect((await call('/api/nothing')).status).toBe(404);
  });
});

describe('routes', () => {
  it('lists jobs, changes a status only to a known stage, and reports a bad id as an error', async () => {
    expect(JSON.parse((await call('/api/jobs')).body)).toHaveLength(1);
    const bad = await call(`/api/jobs/${jobId()}/status`, { method: 'POST', body: { status: 'hired-by-magic' } });
    expect(bad.status).toBe(400);
    expect(status()).toBe('sourced');
    const own = { origin: `http://localhost:${port}`, host: `localhost:${port}` };
    expect((await call(`/api/jobs/${jobId()}/status`, { method: 'POST', headers: own, body: { status: 'skipped' } })).status).toBe(200);
    expect(status()).toBe('skipped');
    expect((await call('/api/queue/999')).status).toBe(400);
  });
});

describe('first run', () => {
  it('lists what is left before the first search, and serves the guide', async () => {
    const before = process.env.CLAUDE_BIN;
    process.env.CLAUDE_BIN = '/nonexistent/claude';
    try {
      const s = JSON.parse((await call('/api/setup?fresh=1')).body);
      expect(s.steps.map((x: any) => x.key)).toEqual(['claude', 'resume', 'facts', 'search']);
      expect(s.steps[0]).toMatchObject({ done: false });
      expect(s.done).toBe(false);
    } finally { if (before === undefined) delete process.env.CLAUDE_BIN; else process.env.CLAUDE_BIN = before; }
    const g = JSON.parse((await call('/api/guide')).body);
    expect(g.text).toMatch(/^# GiggleGig user guide/);
    expect(g.text).toMatch(/It drafts; you decide and send/);
  });
});
