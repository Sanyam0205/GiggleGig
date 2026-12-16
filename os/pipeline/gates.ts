// Things in a posting that may rule the candidate out, with the reason, for the role's page. Computed when the role is
// opened, from what the profile states: a blank profile field raises nothing. These inform; they never skip a role.
import { existsSync, readFileSync } from 'node:fs';
import { loadSearch, type SearchConfig } from '../config.ts';
import { ENGINE_FILES, yaml } from '../engine/paths.ts';

export interface Gate { gate: 'eligibility' | 'language' | 'deal-breaker'; reason: string }
type Job = { title?: string | null; company?: string | null; description?: string | null };
type Profile = { location?: { needs_sponsorship?: boolean } } | null;

const NO_SPONSOR = /\b(?:(?:unable|not able) to|can(?:not|['’]t)|do(?:es)? not|don['’]t|will not|won['’]t)\s+(?:currently\s+)?(?:offer|provide|support)?\s*(?:visa\s+|employment\s+|immigration\s+)?sponsor|\bno\s+(?:visa\s+)?sponsorship\b|\bsponsorship\s+is\s+not\s+(?:available|offered|provided)\b|\bwithout\s+(?:the\s+need\s+for\s+)?(?:visa\s+|employer\s+)?sponsorship\b/i;
const CLEARANCE = /\b(?:active\s+)?(?:security|secret|top secret|TS\/SCI)\s+clearance\s+(?:is\s+)?required\b|\brequires?\s+(?:an?\s+)?(?:active\s+)?(?:security\s+)?clearance\b|\bmust\s+be\s+an?\s+[\w. ]{2,20}\s+citizen\b/i;
const LANGUAGES = ['German', 'French', 'Spanish', 'Portuguese', 'Italian', 'Dutch', 'Polish', 'Japanese', 'Korean', 'Mandarin', 'Cantonese', 'Arabic', 'Hebrew', 'Turkish', 'Russian', 'Swedish', 'Danish', 'Norwegian', 'Finnish'];

const quote = (m: RegExpExecArray) => `"${m[0].replace(/\s+/g, ' ').trim()}"`;

export function gatesFor(job: Job, cfg: SearchConfig, profile: Profile): Gate[] {
  const text = job.description ?? '';
  const out: Gate[] = [];
  const sponsor = profile?.location?.needs_sponsorship ? NO_SPONSOR.exec(text) : null;
  if (sponsor) out.push({ gate: 'eligibility', reason: `You need visa sponsorship, and the posting says ${quote(sponsor)}.` });
  const clearance = CLEARANCE.exec(text);
  if (clearance) out.push({ gate: 'eligibility', reason: `The posting asks for ${quote(clearance)}. Check that you qualify.` });
  const speaks = (cfg.preferences?.languages ?? []).map((l) => l.toLowerCase());
  if (speaks.length) {
    for (const lang of LANGUAGES) {
      if (speaks.includes(lang.toLowerCase())) continue;
      const m = new RegExp(`\\b(?:fluent|fluency|native|proficient|proficiency|business[- ]level)\\s+(?:in\\s+)?${lang}\\b|\\b${lang}\\s+(?:is\\s+)?(?:required|mandatory|a must)\\b|\\b${lang}[- ]speaking\\b`, 'i').exec(text);
      if (m) out.push({ gate: 'language', reason: `The posting asks for ${lang} (${quote(m)}), which is not in your languages.` });
    }
  }
  const head = `${job.title ?? ''} ${job.company ?? ''}`.toLowerCase();
  for (const term of cfg.preferences?.exclude ?? []) {
    if (term.trim() && head.includes(term.trim().toLowerCase())) out.push({ gate: 'deal-breaker', reason: `The title or company matches "${term.trim()}", which you excluded.` });
  }
  return out;
}

export function jobGates(job: Job): Gate[] {
  let profile: Profile = null;
  try { if (existsSync(ENGINE_FILES.profile)) profile = yaml.load(readFileSync(ENGINE_FILES.profile, 'utf8')); } catch { /* an unreadable profile raises no eligibility gate */ }
  return gatesFor(job, loadSearch(), profile);
}
