// The hands-off loop: find roles, drop what does not fit, review what is left, confirm it is still open, prepare a CV for the best,
// and hand over a short list. It prepares and never applies: nothing here sends, submits or signs in anywhere.
import { claudeSignIn } from '../doctor.ts';
import { clearSignedOut, signedOut, startRun } from '../agent.ts';
import { backup } from '../backup.ts';
import { loadSearch, type SearchConfig } from '../config.ts';
import { db, kvGet, kvSet, withLock } from '../db.ts';
import { findClaude } from '../paths.ts';
import { push } from '../notify.ts';
import { gmailAcknowledged } from '../store.ts';
import { stillOpen } from './jd.ts';
import { search } from './search.ts';
import { promoteDue, tailor } from './tailor.ts';

export const AUTO = { enabled: true, everyHours: 6, perDay: 10, tailorPerDay: 2 };
export const autoSettings = (cfg: SearchConfig = loadSearch()) => ({ ...AUTO, ...cfg.auto });

const FRESH_DAYS = 7;
/** A strong match may be older than a week. */
const STRONG = 90;
const OPEN_HOURS = 24;

const BORN = `datetime(COALESCE(j.posted_at, j.first_seen))`;
const WAITING = `j.status IN ('sourced','shortlisted','needs-referral')`;
const IN_HAND = `j.status IN ('evaluating','tailoring','awaiting-approval','approved')`;
const LIVE = `j.live_state = 'open' AND j.live_at > datetime('now', '-${OPEN_HOURS} hours')`;
const FRESH = `(${BORN} > datetime('now', '-${FRESH_DAYS} days') OR j.fit_score >= ${STRONG})`;
const PASS = `(json_extract(j.triage, '$.verdict') = 'PASS' OR j.decision IN ('Apply', 'Consider'))`;
const ORDER = `j.status IN ('awaiting-approval','approved') DESC, j.fit_score DESC, ${BORN} DESC`;

/** Ids for the Jobs screen. `today`: at most `perDay` roles that pass every rule. `maybe`: open roles just under the line. */
export function feedIds(perDay = autoSettings().perDay) {
  const ids = (where: string, limit: number) => (db.prepare(`SELECT j.id FROM jobs j WHERE ${where} ORDER BY ${ORDER} LIMIT ?`).all(limit) as { id: string }[]).map((r) => r.id);
  const one = (where: string) => (db.prepare(`SELECT COUNT(*) n FROM jobs j WHERE ${where}`).get() as { n: number }).n;
  const today = ids(`${IN_HAND} OR (${WAITING} AND ${PASS} AND ${LIVE} AND ${FRESH})`, perDay);
  const maybe = ids(`${WAITING} AND json_extract(j.triage, '$.verdict') = 'MARGINAL' AND j.jd_status = 'full' AND ${LIVE} AND ${FRESH}`, perDay);
  return {
    today, maybe,
    more: Math.max(0, one(`${IN_HAND} OR (${WAITING} AND ${PASS} AND ${LIVE} AND ${FRESH})`) - today.length),
    unreviewed: one(`j.status = 'sourced' AND j.triage IS NULL AND j.report_num IS NULL AND COALESCE(j.jd_status, '') NOT IN ('partial', 'missing')`),
    unconfirmed: one(`${WAITING} AND ${PASS} AND ${FRESH} AND NOT (${LIVE})`),
  };
}

/** Roles that would be on the list but were last seen open too long ago: check them again. */
export async function confirmOpen(log: (s: string) => void) {
  const ids = (db.prepare(`SELECT j.id FROM jobs j WHERE (${WAITING} OR j.status IN ('awaiting-approval','approved'))
      AND (json_extract(j.triage, '$.verdict') IN ('PASS', 'MARGINAL') OR j.decision IS NOT NULL OR j.status IN ('awaiting-approval','approved')) AND ${FRESH}
      AND (j.live_at IS NULL OR j.live_at < datetime('now', '-12 hours')) ORDER BY ${ORDER} LIMIT 60`).all() as { id: string }[]).map((r) => r.id);
  if (ids.length) await stillOpen(ids, log);
  return ids.length;
}

/** Is Claude Code signed in? A recorded failure counts until a run works, because `auth status` can call an expired sign-in valid. */
export function signInProblem(): string | null {
  if (signedOut()) return 'Your Claude sign-in expired, so new jobs are not being reviewed.';
  try { const c = claudeSignIn(findClaude()); return c.ok ? null : 'Claude Code is not signed in, so new jobs are not being reviewed.'; } catch { return 'Claude Code is not installed on this computer.'; }
}

export const lastAuto = () => Number(kvGet('auto:last') ?? 0);
export function autoDue(cfg = loadSearch(), now = Date.now()) {
  const a = autoSettings(cfg);
  return a.enabled && now - lastAuto() > a.everyHours * 3_600_000;
}

const preparedToday = () => (db.prepare(`SELECT COUNT(DISTINCT job_id) n FROM job_history WHERE status = 'awaiting-approval' AND date(ts, 'localtime') = date('now', 'localtime')`).get() as { n: number }).n;

/** One round. Runs one at a time across processes; a second caller leaves at once. */
export function auto() {
  return withLock('auto', { busy: true } as Record<string, unknown>, async () => {
    // Marked at the start, so a crash or a closed lid does not make the desk start it over and over.
    kvSet('auto:last', String(Date.now()));
    const cfg = loadSearch();
    const a = autoSettings(cfg);
    const done: Record<string, unknown> = {};
    const step = async (name: string, fn: () => unknown) => { try { done[name] = await fn(); } catch (e: any) { done[name] = `failed: ${e.message ?? e}`; } };
    const day = new Date().toISOString().slice(0, 10);
    if (kvGet('auto:backup') !== day) await step('backup', () => { backup('daily'); kvSet('auto:backup', day); });
    const before = new Set(feedIds(200).today);
    await step('search', () => search());
    const run = startRun('confirm-open');
    await step('confirmed', () => confirmOpen(run.log));
    run.finish(`${done.confirmed} role(s) checked`);
    if (cfg.automation.tailor === 'auto' && !signInProblem()) {
      const left = Math.max(0, a.tailorPerDay - preparedToday());
      const best = left ? (db.prepare(`SELECT id FROM jobs WHERE id IN (SELECT value FROM json_each(?)) AND status IN ('sourced','shortlisted') AND fit_score >= ?
        AND (decision IS NULL OR decision = 'Apply') ORDER BY fit_score DESC LIMIT ?`).all(JSON.stringify(feedIds().today), cfg.automation.autoTailorMin, left) as { id: string }[]).map((r) => r.id) : [];
      if (best.length) await step('tailored', async () => (await tailor(best)).tailored);
    }
    if (cfg.inbox.enabled && gmailAcknowledged().acknowledged && !signInProblem()) await step('inbox', async () => (await import('./inbox.ts')).watchInbox());
    await step('followUps', promoteDue);
    const fresh = feedIds(200).today.filter((id) => !before.has(id)).length;
    done.newRoles = fresh;
    if (fresh) await push('GiggleGig', `${fresh} new job${fresh === 1 ? '' : 's'} worth applying to, checked open today.`, { tags: ['briefcase'] });
    return done;
  });
}

/** What the desk says about the loop: sign-in, when it last ran, whether it runs now. */
export function autoStatus(problem: string | null) {
  const a = autoSettings();
  const last = lastAuto();
  return {
    ...a, tailor: loadSearch().automation.tailor === 'auto', last: last ? new Date(last).toISOString() : null,
    next: a.enabled ? new Date(Math.max(Date.now(), last + a.everyHours * 3_600_000)).toISOString() : null, signIn: problem,
  };
}

/** The user says they signed in again: forget the failure, so the next run may try. */
export function signedInAgain() { clearSignedOut(); return { ok: true }; }

const REASONS = ['too senior', 'wrong skills', 'wrong location', 'pay too low', 'not this company', 'already applied', 'other'] as const;
/** Checks and words a "Not for me" reason. The review reads these notes later (engine/triage.ts). */
export function declineNote(reason: unknown): string {
  const r = String(reason ?? 'other');
  if (!(REASONS as readonly string[]).includes(r)) throw new Error('unknown reason');
  return `not for me: ${r}`;
}
