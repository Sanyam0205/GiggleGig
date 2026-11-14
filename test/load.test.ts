// There is no type-check for os/, so at least prove every module parses and loads (on the temp data root).
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../os/paths.ts';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'os'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f.endsWith('.ts'));

describe('every os/ module loads', () => {
  // cli.ts runs a command when imported, so it is syntax-checked by Node itself instead.
  for (const f of files.filter((x) => x !== 'os/cli.ts')) {
    it(f, async () => { await expect(import(pathToFileURL(join(ROOT, f)).href)).resolves.toBeTruthy(); });
  }
  it('os/cli.ts (and everything it imports) starts under Node', () => {
    const out = execFileSync(process.execPath, [join(ROOT, 'os/cli.ts')], { cwd: ROOT, encoding: 'utf8' });
    expect(out).toMatch(/^usage: node os\/cli\.ts/);
  });
});
