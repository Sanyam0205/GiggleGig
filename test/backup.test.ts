// Restoring a backup must give the old state back, even when it is the oldest one kept, and leave a way to undo.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { backup, listBackups, restoreBackup } from '../os/backup.ts';
import { db, kvSet } from '../os/db.ts';
import { CONTEXT_DIR, DATA_DIR, DB_PATH } from '../os/paths.ts';

const note = join(CONTEXT_DIR, 'career-plan.md');

describe('backup restore', () => {
  it('refuses a backup that does not exist', () => {
    expect(() => restoreBackup('jobs-nope.db')).toThrow(/no backup/);
  });

  it('puts the profile back from the oldest of the ten kept backups', () => {
    mkdirSync(CONTEXT_DIR, { recursive: true });
    writeFileSync(note, 'first\n');
    const dir = join(DATA_DIR, 'backups');
    const oldest = join(dir, 'profile-1000-oldest.tgz');
    copyFileSync(backup('made').profile!, oldest);
    // Nine newer ones, so the oldest is the first to be pruned when the restore takes its safety backup.
    for (let i = 0; i < 9; i++) writeFileSync(join(dir, `profile-2000-${i}.tgz`), '');
    writeFileSync(note, 'second\n');

    const r = restoreBackup(oldest);
    expect(readFileSync(note, 'utf8')).toBe('first\n');
    expect(existsSync(r.safety.profile!)).toBe(true);
    expect(listBackups().some((f) => f.includes('before-restore'))).toBe(true);
  });

  // Last: restoring the database closes this process's connection.
  it('puts the database back, with a safety copy of what it replaced', () => {
    kvSet('marker', 'first');
    const made = backup('db-case');
    kvSet('marker', 'second');

    const r = restoreBackup(made.db);
    const read = (file: string) => {
      const d = new DatabaseSync(file, { readOnly: true });
      const v = (d.prepare(`SELECT value FROM kv WHERE key = 'marker'`).get() as any).value;
      d.close();
      return v;
    };
    expect(read(DB_PATH)).toBe('first');
    expect(read(r.safety.db)).toBe('second');
    expect(() => db.prepare('SELECT 1').get()).toThrow();
  });
});
