import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, openSync, readdirSync, readFileSync, writeSync, closeSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkDb, heal } from '../os/heal.ts';
import { claimFolder } from '../os/machine.ts';

const make = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gigglegig-heal-'));
  const path = join(dir, 'jobs.db');
  const d = new DatabaseSync(path);
  d.exec('CREATE TABLE jobs (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE runs (id INTEGER PRIMARY KEY, summary TEXT); CREATE INDEX t ON jobs(title)');
  const j = d.prepare('INSERT INTO jobs VALUES (?, ?)'); const r = d.prepare('INSERT INTO runs (summary) VALUES (?)');
  for (let i = 0; i < 300; i++) j.run(`j${i}`, `Role ${i}`);
  for (let i = 0; i < 3000; i++) r.run('x'.repeat(200));
  const root = (d.prepare(`SELECT rootpage p FROM sqlite_master WHERE name = 'runs'`).get() as { p: number }).p;
  const size = (d.prepare('PRAGMA page_size').get() as { page_size: number }).page_size;
  d.close();
  return { dir, path, at: (root - 1) * size };
};

it('leaves a sound database alone', () => { const { path } = make(); expect(checkDb(path)).toBe('ok'); expect(heal(path)).toBeNull(); });

it('rebuilds a damaged one, keeps every job and sets the damaged file aside', () => {
  const { dir, path, at } = make();
  const f = openSync(path, 'r+'); writeSync(f, Buffer.alloc(200, 0xff), 0, 200, at); closeSync(f);
  expect(checkDb(path)).not.toBe('ok');
  const r = heal(path)!;
  expect(r.tables.jobs).toEqual({ rows: 300, lost: 0 });
  expect(checkDb(path)).toBe('ok');
  expect(existsSync(r.kept)).toBe(true);
  expect(readdirSync(dir).sort()).toEqual(['backups', 'jobs.db']);
});

it('one system owns a data folder', () => {
  const { dir } = make();
  expect(claimFolder(dir, 'darwin:/Users/a')).toBeNull();
  expect(claimFolder(dir, 'darwin:/Users/a')).toBeNull();
  expect(claimFolder(dir, 'linux:/root')).toMatch(/another system/);
  expect(readFileSync(join(dir, '.machine'), 'utf8').trim()).toBe('darwin:/Users/a');
  writeFileSync(join(dir, '.machine'), '');
  expect(claimFolder(dir, 'linux:/root')).toBeNull();
});
