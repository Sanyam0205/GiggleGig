// Runs before the desk opens the database: a damaged file is set aside and rebuilt into a new one, table by table.
// It imports nothing that opens the database itself, so it can swap the file safely.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const open = (path: string, readOnly = false) => new DatabaseSync(path, { readOnly });

/** SQLite's own check: 'ok', or the first problems it found. A file it cannot even open counts as damaged. */
export function checkDb(path: string): string {
  try {
    const d = open(path);
    try { return (d.prepare('PRAGMA integrity_check(5)').all() as { integrity_check: string }[]).map((r) => r.integrity_check).join('; '); } finally { d.close(); }
  } catch (e: any) { return e.message; }
}

/** Run logs only: worth copying when readable, never worth failing for. */
const DISPOSABLE = new Set(['runs', 'events']);

export interface Rebuilt { tables: Record<string, { rows: number; lost: number }> }

/** Copies every table row by row into a new file. A row that cannot be read is skipped and counted. */
export function rebuildDb(from: string, to: string): Rebuilt {
  if (existsSync(to)) throw new Error(`${to} already exists`);
  const src = open(from);
  const dst = open(to);
  const tables: Rebuilt['tables'] = {};
  try {
    dst.exec('PRAGMA foreign_keys = OFF');
    const schema = src.prepare(`SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'`).all() as { type: string; name: string; sql: string }[];
    for (const t of schema.filter((s) => s.type === 'table')) {
      dst.exec(t.sql);
      const cols = (src.prepare(`PRAGMA table_info("${t.name}")`).all() as { name: string }[]).map((c) => c.name);
      const put = dst.prepare(`INSERT OR IGNORE INTO "${t.name}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      const stat = (tables[t.name] = { rows: 0, lost: 0 });
      // Run logs in a damaged file can hold another table's rows, and nothing depends on them: start them empty.
      if (DISPOSABLE.has(t.name)) continue;
      const max = (() => { try { return Number((src.prepare(`SELECT MAX(rowid) m FROM "${t.name}"`).get() as { m: number }).m ?? 0); } catch { return 0; } })();
      const one = src.prepare(`SELECT * FROM "${t.name}" WHERE rowid = ?`);
      const ids = (() => { try { return (src.prepare(`SELECT rowid r FROM "${t.name}"`).all() as { r: number }[]).map((x) => x.r); } catch { return Array.from({ length: max }, (_, i) => i + 1); } })();
      dst.exec('BEGIN');
      for (const id of ids) {
        try {
          const row = one.get(id) as Record<string, any> | undefined;
          if (!row) continue;
          put.run(...cols.map((c) => row[c]));
          stat.rows++;
        } catch { stat.lost++; }
      }
      dst.exec('COMMIT');
    }
    for (const i of schema.filter((s) => s.type === 'index')) dst.exec(i.sql);
  } finally { src.close(); dst.close(); }
  const after = checkDb(to);
  if (after !== 'ok') throw new Error(`the rebuilt database is not sound: ${after}`);
  return { tables };
}

/** Checks the database; when it is damaged, keeps the damaged file in data/backups/ and puts a rebuilt one in its place. */
export function heal(path: string): (Rebuilt & { kept: string }) | null {
  if (!existsSync(path) || checkDb(path) === 'ok') return null;
  const dir = join(dirname(path), 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fresh = join(dirname(path), `.rebuilt-${stamp}.db`);
  let result: Rebuilt;
  try { result = rebuildDb(path, fresh); } catch (e) { rmSync(fresh, { force: true }); throw e; }
  const kept = join(dir, `damaged-${stamp}.db`);
  renameSync(path, kept);
  for (const s of ['-wal', '-shm']) if (existsSync(path + s)) renameSync(path + s, kept + s);
  renameSync(fresh, path);
  return { ...result, kept };
}
