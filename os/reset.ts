import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { retryBusy } from './platform.ts';
import { db } from './db.ts';
import { ENGINE_DATA } from './engine/paths.ts';
import { CONTEXT_DIR, DATA_DIR, JOBS_OUT, OUTPUT_DIR } from './paths.ts';

// Every file the setup skill rebuilds. Kept out of the agent's way, not deleted, so a mistaken upload is recoverable.
const CANDIDATE_FILES = [
  join(ENGINE_DATA, 'cv.md'), join(ENGINE_DATA, 'article-digest.md'), join(ENGINE_DATA, 'voice-dna.md'),
  join(ENGINE_DATA, 'config/profile.yml'), join(ENGINE_DATA, 'config/cv-facts.json'),
  join(ENGINE_DATA, 'modes/_profile.md'), join(ENGINE_DATA, 'modes/_brief.md'), join(ENGINE_DATA, 'modes/_custom.md'),
  join(ENGINE_DATA, 'interview-prep/story-bank.md'),
  join(CONTEXT_DIR, 'base-resume.json'), join(CONTEXT_DIR, 'experience-library.md'), join(CONTEXT_DIR, 'career-plan.md'),
  join(CONTEXT_DIR, 'qa-master.md'), join(CONTEXT_DIR, 'target-companies.json'),
];

// A resume update keeps these in place (copied to the archive, not moved): your company list and form answers are not on a resume.
const KEPT_ON_UPDATE = [join(CONTEXT_DIR, 'target-companies.json'), join(CONTEXT_DIR, 'qa-master.md')];

function archiveCandidate(keep: string[] = []) {
  const dir = join(DATA_DIR, 'previous-candidate', new Date().toISOString().replace(/[:.]/g, '-'));
  for (const file of CANDIDATE_FILES.filter(existsSync)) {
    const to = join(dir, file.slice(file.startsWith(ENGINE_DATA) ? ENGINE_DATA.length + 1 : CONTEXT_DIR.length + 1).split(sep).join('__'));
    mkdirSync(dir, { recursive: true });
    if (keep.includes(file)) copyFileSync(file, to);
    else retryBusy(() => renameSync(file, to));
  }
}

/** Same person, new resume: rebuild the profile, keep every job, status, note, contact and interview. */
export function resetProfile() {
  archiveCandidate(KEPT_ON_UPDATE);
  rmSync(join(ENGINE_DATA, 'inbox'), { recursive: true, force: true });
  mkdirSync(join(ENGINE_DATA, 'inbox'), { recursive: true });
}

const QUARANTINE = join(DATA_DIR, 'quarantine');

/**
 * Everything on disk that still describes the previous candidate after a "new candidate" reset: backups (including the one
 * taken a moment ago), the archived profile, and research written for them. It is moved out of the way, not deleted, so a
 * mistaken reset is recoverable; "Purge previous candidate" on the desk deletes it.
 */
function quarantinePrevious() {
  const to = join(QUARANTINE, new Date().toISOString().replace(/[:.]/g, '-'));
  const moves: [string, string][] = [
    [join(DATA_DIR, 'backups'), join(to, 'backups')],
    [join(DATA_DIR, 'previous-candidate'), join(to, 'previous-candidate')],
    [join(DATA_DIR, 'exports'), join(to, 'exports')],
    [join(DATA_DIR, 'browser'), join(to, 'browser')],
    [join(OUTPUT_DIR, 'companies'), join(to, 'output/companies')],
    [join(OUTPUT_DIR, 'salary'), join(to, 'output/salary')],
    [join(OUTPUT_DIR, 'linkedin-audit.md'), join(to, 'output/linkedin-audit.md')],
  ];
  for (const [from, dest] of moves) {
    if (!existsSync(from)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    retryBusy(() => renameSync(from, dest));
  }
  return to;
}

/** What "Purge previous candidate" would delete: one folder per earlier reset. */
export function quarantined() {
  return existsSync(QUARANTINE) ? readdirSync(QUARANTINE).filter((f) => statSync(join(QUARANTINE, f)).isDirectory()).sort() : [];
}

/** Permanently delete every previous candidate's quarantined data. The desk asks for a typed confirmation first. */
export function purgeQuarantine() {
  const folders = quarantined();
  retryBusy(() => rmSync(QUARANTINE, { recursive: true, force: true }));
  return { purged: folders.length };
}

/** A different candidate: remove all job tracking and generated work, keeping app settings and source code. Back up first. */
export function resetCandidateWorkspace() {
  db.exec('PRAGMA secure_delete = ON');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`DELETE FROM queue; DELETE FROM interviews; DELETE FROM inbox_seen; DELETE FROM job_history;
      DELETE FROM jobs; DELETE FROM events; DELETE FROM runs; DELETE FROM contacts; DELETE FROM kv WHERE key = 'engine_update';`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  // The Gmail acknowledgement and the browser profile belong to the previous candidate: the next one starts fresh.
  db.prepare("DELETE FROM kv WHERE key IN ('gmail_ack', 'browser_profile')").run();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
  archiveCandidate();

  for (const path of [
    JOBS_OUT, join(OUTPUT_DIR, 'base'),
    join(ENGINE_DATA, 'reports'), join(ENGINE_DATA, 'output'), join(ENGINE_DATA, 'jds'),
    join(ENGINE_DATA, 'batch'), join(ENGINE_DATA, 'inbox'),
  ]) rmSync(path, { recursive: true, force: true });
  rmSync(join(ENGINE_DATA, 'portals.yml.template-backup'), { force: true });

  const data = join(ENGINE_DATA, 'data');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'applications.md'), '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n');
  for (const name of ['status-log.tsv', 'pipeline.md', 'scan-history.tsv', 'pdf-index.tsv', 'blacklist.md']) {
    rmSync(join(data, name), { force: true });
  }
  writeFileSync(join(data, 'pipeline.md'), '# Pipeline — Pending URLs\n\nPaste job URLs below as `- [ ] {url}` then run the scout.\n\n## Pending\n\n## Processed\n');
  writeFileSync(join(data, 'blacklist.md'), '# Candidate Blacklist\n\n| Company | Scope | Reason | Added |\n|---------|-------|--------|-------|\n');
  mkdirSync(join(ENGINE_DATA, 'inbox'), { recursive: true });
  return { quarantine: quarantinePrevious() };
}

/** Undo the profile half of a reset: put the newest (or a named) archived profile back. Jobs and history are not restored. */
export function restoreCandidate(stamp?: string) {
  // After a "new candidate" reset the archive sits in the newest quarantine folder.
  const newestQuarantine = quarantined().at(-1);
  const base = [join(DATA_DIR, 'previous-candidate'), newestQuarantine && join(QUARANTINE, newestQuarantine, 'previous-candidate')]
    .find((d): d is string => Boolean(d) && existsSync(d as string) && readdirSync(d as string).length > 0) ?? join(DATA_DIR, 'previous-candidate');
  const dir = stamp ? join(base, stamp) : join(base, existsSync(base) ? readdirSync(base).sort().at(-1) ?? '' : '');
  if (!existsSync(dir) || dir === base) throw new Error('no archived profile to restore');
  const restored: string[] = [];
  for (const file of CANDIDATE_FILES) {
    const root = file.startsWith(ENGINE_DATA) ? ENGINE_DATA : CONTEXT_DIR;
    const from = join(dir, file.slice(root.length + 1).split(sep).join('__'));
    if (!existsSync(from)) continue;
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(from, file);
    restored.push(file.slice(file.startsWith(ENGINE_DATA) ? ENGINE_DATA.length - 'engine-data'.length : CONTEXT_DIR.length - 'context'.length));
  }
  return { from: dir, restored };
}
