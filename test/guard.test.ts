// Path and id safety: what the desk server serves, which hosts it answers, and what reaches the queue.
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALWAYS_DENY } from '../os/agent.ts';
import { ENGINE_TOOLS } from '../os/engine/run.ts';
import { hostAllowed, insideDir, isJobId } from '../os/guard.ts';
import { DATA_ROOT, OUTPUT_DIR, ROOT } from '../os/paths.ts';
import { addQueue, QUEUE_KINDS } from '../os/store.ts';

describe('test isolation', () => {
  it('runs on a temporary data root, never the repository', () => {
    expect(process.env.GIGGLEGIG_DATA_ROOT).toBeTruthy();
    expect(DATA_ROOT).not.toBe(ROOT);
    expect(insideDir(OUTPUT_DIR, ROOT)).toBe(false);
  });
});

describe('insideDir', () => {
  const out = join(sep, 'srv', 'output');
  it('accepts the folder and files inside it', () => {
    expect(insideDir(out, out)).toBe(true);
    expect(insideDir(join(out, 'jobs', 'abc', 'resume.pdf'), out)).toBe(true);
  });
  it('rejects a sibling that only shares the prefix', () => {
    expect(insideDir(join(sep, 'srv', 'output-old', 'x.pdf'), out)).toBe(false);
  });
  it('rejects traversal out of the folder', () => {
    expect(insideDir(join(out, '..', 'data', 'jobs.db'), out)).toBe(false);
    expect(insideDir(join(out, 'jobs', '..', '..', '.env'), out)).toBe(false);
  });
});

describe('hostAllowed', () => {
  it('accepts loopback names on the server port', () => {
    for (const h of ['localhost:4321', '127.0.0.1:4321', '[::1]:4321', 'LOCALHOST:4321']) expect(hostAllowed(h, 4321)).toBe(true);
  });
  it('rejects other names, other ports and a missing header', () => {
    for (const h of ['evil.example:4321', 'localhost:9999', 'localhost.evil.example:4321', '192.168.1.5:4321', undefined]) {
      expect(hostAllowed(h, 4321)).toBe(false);
    }
  });
  it('accepts a LAN address only when it is listed', () => {
    expect(hostAllowed('192.168.1.5:4321', 4321, ['192.168.1.5'])).toBe(true);
    expect(hostAllowed('192.168.1.6:4321', 4321, ['192.168.1.5'])).toBe(false);
  });
});

describe('ids and queue kinds', () => {
  it('accepts only 12-character job ids', () => {
    expect(isJobId('0123456789ab')).toBe(true);
    expect(isJobId('co0001000000')).toBe(true);
    for (const bad of ['../../etc', 'abc', '0123456789ab; rm -rf', 12, null, '0123456789AB/..']) expect(isJobId(bad)).toBe(false);
  });
  it('queues every known kind, including hiring-manager, and refuses unknown ones', () => {
    expect(QUEUE_KINDS).toContain('hiring-manager');
    for (const kind of QUEUE_KINDS) expect(addQueue(kind, null, 't', {})).toBeGreaterThan(0);
    expect(() => addQueue('wire-transfer', null, 't', {})).toThrow(/unknown queue kind/);
  });
});

describe('agent permissions', () => {
  it('never lets an engine agent run arbitrary node, cat or the self-updater', () => {
    expect(ENGINE_TOOLS).not.toContain('Bash(node:*)');
    expect(ENGINE_TOOLS).not.toContain('Bash(cat:*)');
    expect(ENGINE_TOOLS.some((t) => t.includes('update-system'))).toBe(false);
    for (const t of ENGINE_TOOLS.filter((x) => x.startsWith('Bash(node '))) expect(t).toMatch(/^Bash\(node [\w./-]+\.mjs:\*\)$/);
  });
  it('denies reading credential files and pushing to git', () => {
    expect(ALWAYS_DENY).toContain('Bash(git push:*)');
    expect(ALWAYS_DENY.some((t) => /^Read\(\/\/.*\.env\)$/.test(t))).toBe(true);
    expect(ALWAYS_DENY.some((t) => t.includes('.ssh'))).toBe(true);
  });
});
