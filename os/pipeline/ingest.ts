import { money, sameCurrency } from '../locale.ts';
import { createHash } from 'node:crypto';
import { db, setJobStatus } from '../db.ts';
import type { SearchConfig } from '../config.ts';
import { isJobLink, type RawJob } from '../sources/types.ts';
import { blockedSite, unfit } from './rules.ts';

// When two sources report the same job, trust the one closest to the company.
const SOURCE_RANK = ['boards', 'greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'wellfound', 'ycombinator', 'cutshort', 'instahyre', 'hirist', 'arc', 'accel', 'antler', 'peakxv', 'lightspeed', 'himalayas', 'weworkremotely', 'remoterocketship', 'jsearch', 'jobspy', 'adzuna', 'jooble', 'remoteok', 'remotive', 'hackernews', 'gmail', 'web'];
const rank = (s: string) => {
  const i = SOURCE_RANK.indexOf(s.split(':')[0]);
  return i === -1 ? SOURCE_RANK.length : i;
};

export function normCompany(s: string) {
  return s.toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')                  // "Return Rabbit (by Better)", "Acme (YC W24)"
    .replace(/\s+by\s+.+$/, '')                          // "X by Y"
    .replace(/[,.]|\b(inc|llc|ltd|pvt|private|limited|corp|corporation|co|gmbh|technologies|hq|india)\b/g, '')
    .replace(/\s+/g, ' ').trim();
}

// Parameters that only say where a click came from; two links differing in these are the same posting.
const TRACKING = /^(utm_.*|ref|refid|source|src|gh_src|trk|trackingid|lever-source|lever-origin|via|from|campaign|share|origin)$/i;

/** One key per posting whatever site or tracking link it arrived through: a board's job id where it has one. */
export function urlKey(u?: string | null): string | null {
  if (!u) return null;
  let x: URL;
  try { x = new URL(u); } catch { return null; }
  const host = x.hostname.toLowerCase().replace(/^(www|m|[a-z]{2})\./, '');
  const path = decodeURIComponent(x.pathname);
  let m: RegExpExecArray | null;
  if (host.endsWith('linkedin.com')) {
    const id = /\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/.exec(path)?.[1] ?? x.searchParams.get('currentJobId');
    if (id) return `linkedin:${id}`;
  }
  if (host.endsWith('wellfound.com') && (m = /\/jobs\/(\d+)/.exec(path))) return `wellfound:${m[1]}`;
  if (host.endsWith('lever.co') && (m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(path))) return `lever:${m[1].toLowerCase()}`;
  if (host.endsWith('ashbyhq.com') && (m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(path))) return `ashby:${m[1].toLowerCase()}`;
  const gh = x.searchParams.get('gh_jid') ?? (host.endsWith('greenhouse.io') ? /\/jobs\/(\d+)/.exec(path)?.[1] : null);
  if (gh) return `greenhouse:${gh}`;
  const rest = [...x.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  return `${host}${path.replace(/\/+$/, '').toLowerCase()}${rest.length ? '?' + rest.map(([k, v]) => `${k}=${v}`).join('&') : ''}`;
}

function normTitle(s: string) {
  return s.toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(sr)\b\.?/g, 'senior').replace(/\b(jr)\b\.?/g, 'junior')
    .replace(/\s+[-–]\s+.*$/, '')         // team suffixes vary by source: "Backend Engineer - Payments"
    .replace(/[^a-z0-9+# ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function dedupeKey(j: RawJob) {
  return `${normCompany(j.company)}|${normTitle(j.title)}`;
}

// Not \b: a term may start or end with punctuation (".NET", "C++").
const word = (w: string) => new RegExp(`(?<![a-z0-9])${w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![a-z0-9])`, 'i');

// Remote roles that are open to this candidate even when another region is also named.
const OPEN_REMOTE = /\b(global|worldwide|anywhere|apac|asia|international)\b/i;
const REMOTE_WORDS = /\b(remote|anywhere|worldwide|work from home|wfh)\b/i;
// Stricter wording for a job description, where a bare "remote" often means "remote teams" or "remote debugging".
const REMOTE_JD = /\b(fully remote|100% remote|remote[- ](role|position|job|first|only|work|opportunity)|work from home|wfh)\b/i;

/** The top of a posted range, only when it is in the candidate's own currency. Any other currency, or none stated: unknown. */
export function comparablePay(v: number | undefined, currency: string | undefined, cfg: SearchConfig): number | null {
  return v && sameCurrency(currency, cfg.preferences?.currency) ? v : null;
}

// BeBee / beBee: a board that charges applicants. Matched on the source name and on link hosts, never on a path or the description.
const PAY_TO_APPLY = /\bbee?bee\b/i;
const hostOf = (u?: string) => { try { return new URL(u ?? '').hostname; } catch { return ''; } };
export const isPayToApply = (j: RawJob) => [j.source, hostOf(j.url), hostOf(j.applyUrl)].some((s) => PAY_TO_APPLY.test(s));

/** Cheap deterministic gate so the LLM only scores plausible roles. Returns a reason when filtered out. */
export function prefilter(j: RawJob, cfg: SearchConfig): string | null {
  if (isPayToApply(j)) return 'pay-to-apply board (BeBee)';
  const site = blockedSite([j.applyUrl, j.url], cfg.blockedSites);
  if (site) return `excluded site: ${site}`;
  const title = j.title;
  // An empty list is "not set for this candidate yet", not "nothing qualifies".
  if (cfg.titleInclude.length && !cfg.titleInclude.some((w) => word(w).test(title))) return 'title: no target keyword';
  const ex = cfg.titleExclude.find((w) => word(w).test(title));
  if (ex) return `title: excluded "${ex.trim()}"`;
  const floor = cfg.preferences?.minAnnualSalary;
  const top = floor ? comparablePay(j.salaryMax, j.currency, cfg) : null;
  if (floor && top != null && top < floor) return `pay: top of range ${money(top, j.currency, cfg.preferences?.locale)} a year`;
  if (j.postedAt && cfg.maxAgeDays > 0) {
    const ageDays = (Date.now() - Date.parse(j.postedAt)) / 86_400_000;
    if (ageDays > cfg.maxAgeDays) return `stale: ${Math.round(ageDays)}d old`;
  }
  // The board's own facts and whatever text the listing carries; the full description is checked again once it is read.
  const why = cfg.fit && unfit(j, cfg, false);
  if (why) return why;
  const loc = j.location ?? '';
  if (cfg.fit?.officeLocations?.some((l) => word(l).test(loc))) return null;
  const inPlace = cfg.locations.some((l) => word(l).test(loc));
  const remote = j.workMode === 'remote' || j.remote || REMOTE_WORDS.test(loc);
  // Remote-only search: an office role never reaches the AI. A posting with no location at all is left for triage to read.
  if (cfg.remote.only && loc && !remote && !REMOTE_WORDS.test(title) && !(inPlace && REMOTE_JD.test(j.description ?? ''))) return `not remote: ${loc}`;
  if (!loc || !cfg.locations.length) return null;
  if (inPlace) return null;
  if (remote && cfg.remote.accept) {
    if (OPEN_REMOTE.test(loc)) return null;
    // Bare "Remote" is open; "Remote, Poland" / "Remote - US" is tied to that region.
    const rest = loc.replace(/\b(remote|fully|100%|work from home|wfh|first|only|friendly)\b/gi, '').replace(/[^a-z]/gi, '');
    return rest ? `remote: ${loc}` : null;
  }
  return `location: ${loc}`;
}

export interface IngestStats { seen: number; inserted: number; merged: number; filtered: number }

/** History note of a role retired because no source lists it any more. Listed again, it goes back on the list. */
export const UNSEEN_NOTE = 'posting stale: not listed by any source since';
const UNSEEN_DAYS = 7;
/** History note of a role set aside by `clean-start`. A source that still lists it brings it back, for a new review under today's rules. */
export const SET_ASIDE_NOTE = 'set aside: clean start';

/**
 * Retire open, never-evaluated roles to `skipped`: posted more than `maxAgeDays` ago (an undated one counts from when it was first
 * seen), or, only when `scoutStart` is given, missed by that full scout and listed by no source for UNSEEN_DAYS. Scouts run
 * irregularly, so the unseen rule must never run on the calendar alone: after a two-week gap every role would look unseen.
 */
export function retireStale(cfg: SearchConfig, scoutStart?: string): { aged: number; unseen: number } {
  const age = cfg.maxAgeDays > 0 ? `-${cfg.maxAgeDays} days` : null;   // null makes the age test false
  const rows = db.prepare(`SELECT id, date(posted_at) posted, date(first_seen) first, date(last_seen) last,
      datetime(COALESCE(posted_at, first_seen)) < datetime('now', ?) aged
    FROM jobs WHERE status = 'sourced' AND report_num IS NULL AND (datetime(COALESCE(posted_at, first_seen)) < datetime('now', ?)
      OR (? IS NOT NULL AND last_seen < ? AND last_seen < datetime('now', ?)))`)
    .all(age, age, scoutStart ?? null, scoutStart ?? null, `-${UNSEEN_DAYS} days`) as any[];
  let aged = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      if (r.aged) aged++;
      setJobStatus(r.id, 'skipped', !r.aged ? `${UNSEEN_NOTE} ${r.last}`
        : r.posted ? `posting stale: posted ${r.posted}, over ${cfg.maxAgeDays} days ago`
        : `posting stale: no posting date, first seen ${r.first}, over ${cfg.maxAgeDays} days ago`);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { aged, unseen: rows.length - aged };
}

export function ingest(jobs: RawJob[], cfg: SearchConfig): IngestStats {
  const stats: IngestStats = { seen: jobs.length, inserted: 0, merged: 0, filtered: 0 };
  const find = db.prepare('SELECT id, source, sources, description, apply_url, url, status FROM jobs WHERE dedupe_key = ?');
  const findUrl = db.prepare('SELECT id, source, sources, description, apply_url, url, status FROM jobs WHERE url_key = ?');
  const reopen = db.prepare(`UPDATE jobs SET status = 'sourced', filter_reason = NULL, location = ?, remote = ? WHERE id = ?`);
  const lastNote = db.prepare('SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1');
  const insert = db.prepare(`INSERT INTO jobs (id, dedupe_key, source, sources, company, title, location, remote, url, apply_url,
      description, salary_min, salary_max, currency, posted_at, status, filter_reason, url_key, exp_min, work_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const merge = db.prepare(`UPDATE jobs SET last_seen = datetime('now'), url_key = COALESCE(url_key, ?), sources = ?, source = ?, url = ?, apply_url = ?,
      description = ?, salary_min = COALESCE(salary_min, ?), salary_max = COALESCE(salary_max, ?), currency = COALESCE(currency, ?),
      posted_at = COALESCE(posted_at, ?), exp_min = COALESCE(exp_min, ?), work_mode = COALESCE(work_mode, ?) WHERE id = ?`);

  db.exec('BEGIN');
  try {
    for (const j of jobs) {
      if (!j.company || !j.title) continue;
      // A link that cannot be a posting (a video, a profile) is dropped; with no usable link left there is nothing to apply to.
      if (j.applyUrl && !isJobLink(j.applyUrl)) j.applyUrl = undefined;
      if (j.url && !isJobLink(j.url)) j.url = undefined;
      if (!j.url && !j.applyUrl) { stats.filtered++; continue; }
      const key = dedupeKey(j);
      const keys = [...new Set([urlKey(j.applyUrl), urlKey(j.url)].filter(Boolean) as string[])];
      // The same posting under two company spellings ("Return" / "Return Rabbit (by Better)") shares its link.
      const existing = (keys.map((k) => findUrl.get(k)).find(Boolean) ?? find.get(key)) as any;
      if (existing) {
        const sources = new Set<string>(JSON.parse(existing.sources));
        sources.add(j.source);
        const better = rank(j.source) < rank(existing.source);
        const desc = (j.description?.length ?? 0) > (existing.description?.length ?? 0) ? j.description : existing.description;
        merge.run(keys[0] ?? null, JSON.stringify([...sources]), better ? j.source : existing.source,
          better ? j.url ?? existing.url : existing.url ?? j.url ?? null,
          better ? j.applyUrl ?? existing.apply_url : existing.apply_url ?? j.applyUrl ?? null,
          desc ?? null, j.salaryMin ?? null, j.salaryMax ?? null, j.currency ?? null, j.postedAt ?? null, j.expMin ?? null, j.workMode ?? null, existing.id);
        // Same role, different city: a variant that passes the gate reopens a filtered row.
        if (existing.status === 'filtered' && !prefilter(j, cfg)) {
          reopen.run(j.location ?? null, j.remote ? 1 : 0, existing.id);
          stats.filtered--;
          stats.inserted++;
        }
        // Retired as no longer listed, or set aside by a clean start, and a source lists it now: it is open after all.
        if (existing.status === 'skipped' && !prefilter(j, cfg)) {
          const note = String((lastNote.get(existing.id) as any)?.note ?? '');
          if (note.startsWith(UNSEEN_NOTE) || note === SET_ASIDE_NOTE) {
            if (note === SET_ASIDE_NOTE) db.prepare(`UPDATE jobs SET triage = NULL, fit_score = NULL, jd_status = CASE jd_status WHEN 'full' THEN 'full' END, jd_tries = NULL WHERE id = ? AND report_num IS NULL`).run(existing.id);
            setJobStatus(existing.id, 'sourced', 'listed again: back on the list');
            stats.inserted++;
          }
        }
        stats.merged++;
        continue;
      }
      const reason = prefilter(j, cfg);
      if (reason) stats.filtered++;
      else stats.inserted++;
      const id = createHash('sha1').update(key).digest('hex').slice(0, 12);
      insert.run(id, key, j.source, JSON.stringify([j.source]), j.company.trim(), j.title.trim(), j.location ?? null,
        j.remote ? 1 : 0, j.url ?? null, j.applyUrl ?? j.url ?? null, j.description ?? null,
        j.salaryMin ? Math.round(j.salaryMin) : null, j.salaryMax ? Math.round(j.salaryMax) : null, j.currency ?? null,
        j.postedAt ?? null, reason ? 'filtered' : 'sourced', reason, keys[0] ?? null, j.expMin ?? null, j.workMode ?? null);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return stats;
}
