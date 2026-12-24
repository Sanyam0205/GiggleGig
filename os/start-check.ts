// Imported first by the CLI, before anything opens the database: starting the desk heals a damaged file.
import { heal } from './heal.ts';
import { claimFolder } from './machine.ts';
import { DATA_DIR, DB_PATH } from './paths.ts';
import { existsSync } from 'node:fs';

const cmd = process.argv[2];
if (cmd === 'serve' && existsSync(DATA_DIR) && !claimFolder(DATA_DIR)) {
  const r = heal(DB_PATH);
  if (r) {
    const lost = Object.values(r.tables).reduce((n, t) => n + t.lost, 0);
    console.log(`The job database was damaged and has been rebuilt: ${r.tables.jobs?.rows ?? 0} jobs kept, ${lost} rows lost. The damaged file is in ${r.kept}`);
  }
}
