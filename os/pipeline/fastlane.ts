// The fast lane: a light run every ~90 minutes for postings from the last few hours. Each step is a switch
// (`fastlane.steps`), so anything the desk does by hand inside the app can also run here. It never touches an outside
// account: it does not open a browser, log in, read or write Gmail, or create anything outside the app.
import { FASTLANE_STEPS, loadSearch, loadTargets, type FastlaneSteps } from '../config.ts';
import { db } from '../db.ts';
import { applyEmails, emailApplication } from '../drafts.ts';
import { evaluatePending } from '../engine/evaluate.ts';
import { triage } from '../engine/triage.ts';
import { alertNewMatches } from '../notify.ts';
import { rescreen } from './rescreen.ts';
import { score as legacyScore } from './score.ts';
import { scout } from './scout.ts';
import { runSkill, tailor } from './tailor.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { JOBS_OUT } from '../paths.ts';

export function fastlaneSteps(cfg = loadSearch()): FastlaneSteps {
  return { ...FASTLANE_STEPS, ...(cfg.fastlane.steps ?? {}) };
}

/** Roles whose CV is ready and that still lack the thing a step prepares. Fresh ones first. */
function ready(where: string, max: number): { id: string; apply_url: string | null; url: string | null; description: string | null }[] {
  return db.prepare(`SELECT id, apply_url, url, description FROM jobs WHERE status = 'awaiting-approval' ${where}
    ORDER BY updated_at DESC LIMIT ?`).all(max * 5) as any[];
}

export async function fastlane() {
  const base = loadSearch();
  if (!base.fastlane.enabled) return { skipped: 'fast lane is off' };
  const f = base.fastlane;
  const steps = fastlaneSteps(base);
  const max = Math.max(1, f.maxPerStep ?? 2);
  const done: Record<string, unknown> = {};

  if (steps.search) {
    const cfg = structuredClone(base);
    const widest = base.sources.jobspy.locations[0];   // the candidate's broadest location: this lane trades breadth for freshness
    cfg.queries = base.queries.slice(0, f.queries);
    cfg.sources.jobspy = { ...base.sources.jobspy, hoursOld: f.hoursOld, locations: widest ? [widest] : [], resultsPerQuery: 25 };
    cfg.sources.apis = { ...base.sources.apis, places: base.sources.apis.places.slice(0, 1), jsearchPerRun: f.jsearchCalls, adzunaPerRun: 3, jooblePerRun: 3 };
    const targets = loadTargets().filter((t) => (t.tier ?? 3) <= f.tier);
    done.search = await scout(['ats', 'jobspy', 'jsearch', 'adzuna', 'jooble', 'startups'], { cfg, targets, label: 'fastlane' });
  }
  if (steps.rescreen) done.rescreen = await rescreen();
  if (steps.triage) done.triage = base.engine?.enabled ? await triage() : await legacyScore();
  if (steps.evaluate && base.engine?.enabled) done.evaluate = await evaluatePending(base.engine.evaluateFastlane ?? 3);
  done.alerted = await alertNewMatches();

  if (steps.tailor) {
    const ids = (db.prepare(`SELECT id FROM jobs WHERE status = 'shortlisted' AND fit_score >= ? AND first_seen >= datetime('now', '-6 hours')
      ORDER BY fit_score DESC LIMIT ?`).all(base.automation.autoTailorMin, max) as any[]).map((r) => r.id);
    if (ids.length) done.tailored = (await tailor(ids)).tailored;
  }
  if (steps.applicationKit) {
    const ids = ready('', max).filter((j) => !existsSync(join(JOBS_OUT, j.id, 'application.json'))).slice(0, max).map((j) => j.id);
    for (const id of ids) await runSkill('application-kit', id, { jobId: id });
    done.applicationKits = ids.length;
  }
  if (steps.emailApplication) {
    const has = db.prepare(`SELECT 1 FROM queue WHERE kind = 'email' AND job_id = ? AND json_extract(body, '$.purpose') = 'application'`);
    let n = 0;
    for (const j of ready('', max)) {
      if (n >= max) break;
      const to = applyEmails(j)[0];
      if (!to || has.get(j.id)) continue;
      emailApplication(j.id, to);
      n++;
    }
    done.emailApplications = n;
  }
  return done;
}
