// One computer at a time. SQLite's locks do not cross a container or a network share: two systems writing the same file is what
// damaged the database in December 2026 (a Docker copy and the Mac). The first system to open a data folder owns it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const machineId = () => `${process.platform}:${homedir()}`;

/** Why this system may not open the data folder, or null. Records this system when no one owns the folder yet. */
export function claimFolder(dataDir: string, me = machineId()): string | null {
  const file = join(dataDir, '.machine');
  const owner = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (!owner) { writeFileSync(file, me + '\n'); return null; }
  if (owner === me) return null;
  return `This data folder belongs to another system (${owner}). Two systems writing the same database damage it, so nothing was opened. `
    + `If you moved the folder to this computer for good, delete ${file} and start again.`;
}
