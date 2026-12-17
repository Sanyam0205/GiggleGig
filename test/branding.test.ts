// The product carries one name. Upstream project names live only in LICENSES (merge plan, phase 2).
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('no file in the repo names an upstream project or its author, in its content or its path', () => {
  // Built from parts so this file does not match itself.
  const names = [['career', 'ops'].join('[-_ ]?'), ['ai', 'job', 'search'].join('-'), ['santi', 'fer'].join(''), ['Valder', 'rama'].join(''), ['8pRp', 'HETxa4'].join('')].join('|');
  let content = '';
  try {
    content = execFileSync('git', ['grep', '-IilE', '--untracked', names, '--', '.', ':!LICENSES'], { encoding: 'utf8' });
  } catch (e: any) { if (e.status !== 1) throw e; } // 1: no match
  const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 32e6 })
    .split('\n').filter((p) => new RegExp(names, 'i').test(p) && !p.startsWith('engine/'));
  expect([...content.split('\n').filter(Boolean), ...paths]).toEqual([]);
});
