// The all-history scan must find a secret that was committed and later removed. Uses a throwaway git repo.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const script = resolve('scripts/secret-scan.mjs');
const repo = mkdtempSync(join(tmpdir(), 'gg-scan-'));
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...a], { cwd: repo });
const commit = (file: string, text: string) => { writeFileSync(join(repo, file), text); git('add', '-f', file); git('commit', '-qm', file); };
// `--staged --history` is what `npm run secret-scan -- --history` passes.
const scan = () => spawnSync(process.execPath, [script, '--staged', '--history'], { cwd: repo, encoding: 'utf8' });

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe('secret-scan --history', () => {
  it('passes a clean history, then fails on a removed key and a forbidden path without printing the key', () => {
    git('init', '-q');
    commit('a.txt', 'nothing here\n');
    expect(scan().status).toBe(0);

    const key = `AKIA${'Q'.repeat(16)}`;   // built here so this file does not trip the scanner
    commit('a.txt', `id = ${key}\n`);
    commit('.env', 'X=1\n');
    git('rm', '-q', '.env');
    commit('a.txt', 'removed\n');

    const r = scan();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('AWS access key id');
    expect(r.stderr).toContain('.env: path must never be committed');
    expect(r.stderr).not.toContain(key);
  });
});
