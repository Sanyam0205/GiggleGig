// Prove every os/ module parses and loads (on the temp data root). Types are checked separately by `npm run check` (G-13).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

describe('the os/ type-check stays wired up (npm run check)', () => {
  it('runs tsc on os/ and test/ with the type-stripping rules Node needs', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts.check).toMatch(/typescript\/bin\/tsc -p \./);
    const ts = JSON.parse(readFileSync(join(ROOT, 'tsconfig.json'), 'utf8'));
    expect(ts.include).toEqual(expect.arrayContaining(['os/**/*.ts', 'test/**/*.ts']));
    expect(ts.compilerOptions).toMatchObject({ noEmit: true, erasableSyntaxOnly: true, types: ['node'] });
  });
});
