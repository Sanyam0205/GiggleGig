// New candidate: build the profile from the resume, prove it is usable, point the search at it, then start searching.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { startRun } from '../agent.ts';
import { loadSearch, saveSearch } from '../config.ts';
import { COUNTRY_SOURCES, countryCode } from '../locale.ts';
import { setCandidateState } from '../db.ts';
import { ENGINE_DATA, ENGINE_FILES } from '../engine/paths.ts';
import { syncPortals } from '../engine/portals.ts';
import { engineScript } from '../engine/run.ts';
import { push } from '../notify.ts';
import { CONTEXT_DIR } from '../paths.ts';
import { runSkill } from './tailor.ts';

const REQUIRED = [ENGINE_FILES.cv, ENGINE_FILES.profile, join(ENGINE_DATA, 'modes/_brief.md'), join(ENGINE_DATA, 'modes/_profile.md'), join(CONTEXT_DIR, 'base-resume.json')];

/** What is wrong with the profile the setup agent left behind, or null when the search can rely on it. */
async function problemWith(since: number): Promise<string | null> {
  const stale = REQUIRED.filter((f) => !existsSync(f) || statSync(f).mtimeMs < since - 20);
  if (stale.length) return `not written: ${stale.map((f) => `${basename(dirname(f))}/${basename(f)}`).join(', ')}`;
  if (readFileSync(ENGINE_FILES.cv, 'utf8').trim().length < 200) return 'cv.md is nearly empty';
  const cfg = loadSearch();
  if (!cfg.queries.length || !cfg.titleInclude.length) return 'no search queries or target titles were derived from the resume';
  const profile = await engineScript('validate-profile.mjs', [], { timeoutMs: 60_000 });
  if (profile.code !== 0) return `profile.yml is invalid: ${(profile.stdout + profile.stderr).trim().split('\n').slice(-2).join(' ').slice(0, 240)}`;
  const doctor = await engineScript('doctor.mjs', ['--json'], { timeoutMs: 60_000 });
  if (doctor.json?.onboardingNeeded) return `still missing: ${doctor.json.missing?.join(', ')}`;
  return null;
}

/** A new candidate's country may have its own job boards and alert senders: add them to the neutral defaults once. */
export function addCountrySources() {
  const extra = COUNTRY_SOURCES[countryCode(loadSearch().preferences?.country) ?? ''];
  if (!extra) return;
  const plus = (list: string[] | undefined, more: string[]) => [...new Set([...(list ?? []), ...more])];
  saveSearch((c) => {
    c.sources.jobspy.sites = plus(c.sources.jobspy.sites, extra.jobspySites);
    c.sources.startups.boards = plus(c.sources.startups.boards, extra.boards);
    if (c.sources.firecrawl) c.sources.firecrawl.platforms = plus(c.sources.firecrawl.platforms, extra.firecrawlPlatforms);
    c.sources.gmailAlerts.senders = plus(c.sources.gmailAlerts.senders, extra.alertSenders);
  });
}

export async function intake(file: string, update = false): Promise<{ ok: boolean; error?: string }> {
  const run = startRun('intake');
  setCandidateState('intake');
  const since = Date.now();
  const fail = (why: string) => {
    setCandidateState('failed', why);
    run.finish('intake failed', why);
    void push('Resume intake failed', why, { tags: ['warning'] });
    return { ok: false, error: why };
  };

  const r = await runSkill('setup-context', update
    ? `${file}\n\nThis is an updated resume for the same candidate: rebuild the profile from it, but keep context/target-companies.json and the answers in context/qa-master.md that the resume does not contradict.`
    : file);
  if (!r.ok) return fail(r.error ?? 'the setup agent failed');
  const problem = await problemWith(since);
  if (problem) return fail(problem);

  if (!update) addCountrySources();
  const portals = syncPortals();
  setCandidateState('ready');
  run.log(`Profile ready: ${loadSearch().queries.length} queries and ${portals.companies} company boards. Press Search now on Jobs to look for roles.`);
  run.finish('profile built');
  return { ok: true };
}
