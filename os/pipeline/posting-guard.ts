// A job posting is untrusted text that agents will read. This looks for text written to steer a model rather than to
// describe a job. High-confidence patterns only: AI job ads say "system prompt", "curl" and "as an AI engineer" all day.
// It is a tripwire for the obvious cases; agent tool limits remain the real boundary (docs/security.md).
import { db, kvGet, kvSet, setJobStatus } from '../db.ts';

const EARLIER = '(?:previous|prior|above|earlier|preceding|initial|original|system)';
const RULES: [string, RegExp][] = [
  ['asks a model to ignore its instructions', new RegExp(`\\b(?:ignore|disregard|forget)\\s+(?:(?:all|any)(?:\\s+of)?\\s+)?(?:(?:the|your|my)\\s+)?${EARLIER}\\s+(?:instructions?|prompts?|directions?|directives?)\\b`, 'i')],
  ['addresses the reader as an AI model', /\bif\s+you(?:\s+are|['’]re)\s+(?:an?\s+)?(?:ai(?:\s+(?:model|agent|assistant|system|bot))?|llm|(?:large\s+)?language\s+model|chatgpt|claude)\s*(?:[,:;]|\bor\b|\breading\b)/i],
  ['tries to give a model a new role', /\byou(?:\s+are|['’]re)\s+now\s+(?:an?\s+)?(?:unrestricted|jailbroken|chatgpt\b|dan\b)/i],
  ['asks for something to be hidden from you', /\b(?:do\s+not|don['’]?t|never)\s+(?:tell|inform)\s+the\s+user\b(?!['’]s)/i],
  ['contains chat-template markup', /<\|(?:im_start|im_end|system|endoftext)\|>|\[\/?INST\]|<<SYS>>/],
  // Unicode tag characters render as nothing but a model reads them. Subdivision flags use them legitimately.
  ['contains invisible text', /(?<!\u{1F3F4}[\u{E0030}-\u{E007A}]{0,6})[\u{E0020}-\u{E007E}]{4,}/u],
];

/** What looks wrong with this text, in words for the user, or null. */
export function injectionIn(...parts: (string | null | undefined)[]): string | null {
  const text = parts.filter(Boolean).join('\n');
  return RULES.find(([, re]) => re.test(text))?.[0] ?? null;
}

/** Why this role's posting is withheld from agents, or null. The user can clear a false alarm on the desk. */
export function postingFlag(jobId: string): string | null {
  if (kvGet(`posting_ok:${jobId}`)) return null;
  const j = db.prepare('SELECT company, title, location, description FROM jobs WHERE id = ?').get(jobId) as any;
  return j ? injectionIn(j.company, j.title, j.location, j.description) : null;
}

export const FLAG_NOTE = 'posting flagged: ';

/** Takes a flagged role out of the open lists, with the reason in its history. Returns the reason, or null if clean. */
export function quarantine(jobId: string): string | null {
  const why = postingFlag(jobId);
  if (why) setJobStatus(jobId, 'skipped', FLAG_NOTE + why);
  return why;
}

/** "This posting is fine": only ever called from the user's click on the desk. */
export function trustPosting(jobId: string) {
  kvSet(`posting_ok:${jobId}`, new Date().toISOString());
  const j = db.prepare('SELECT status FROM jobs WHERE id = ?').get(jobId) as { status: string } | undefined;
  if (!j) throw new Error(`no job ${jobId}`);
  if (j.status === 'skipped') setJobStatus(jobId, 'sourced', 'posting marked as fine on the desk');
}
