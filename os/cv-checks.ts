// Deterministic checks on a finished CV, after the fact gate: what an applicant tracking system can read out of the PDF,
// and whether the wording is lifted from the posting (playbook/echo-traps.md).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINE_FILES } from './engine/paths.ts';
import { findPython, ROOT } from './paths.ts';
import { isWindows } from './platform.ts';
import { htmlToText } from './sources/types.ts';

export interface CvCheck { block: string | null; warnings: string[] }

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const CONTACTS: [string, RegExp][] = [
  ['email address', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['phone number', /\+?\d[\d\s().-]{8,}\d/g],
  ['profile link', /(?:linkedin\.com\/in|github\.com)\/[\w.-]+/gi],
];
const HEADING = /^(experience|work experience|employment|education|skills|technical skills|projects|certifications|summary|achievements)$/i;

export function judgePdf(pages: string[], sourceText: string): CvCheck {
  const text = pages.join('\n');
  if (text.trim().length < 40) return { block: 'the CV PDF has no readable text layer: an applicant tracking system would see a blank page', warnings: [] };
  if (pages.length > 1) return { block: `the CV PDF is ${pages.length} pages; it must fit on one`, warnings: pages.slice(0, -1).flatMap((p) => {
    const last = p.trim().split('\n').pop()?.trim() ?? '';
    return HEADING.test(last) ? [`the heading "${last}" is stranded at the bottom of a page`] : [];
  }) };
  const warnings: string[] = [];
  for (const [what, re] of CONTACTS) {
    for (const value of new Set(sourceText.match(re) ?? [])) {
      if (!squash(text).includes(squash(value))) warnings.push(`the ${what} on the CV cannot be read from the PDF's text`);
    }
  }
  return { block: null, warnings };
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
// Longer than the five words a human reviewer would flag: a code check cannot tell a tool list from a sentence.
const LIFT = 8;

/** Sentences' worth of text the CV shares with the posting and that is not in the candidate's own CV source. */
export function phraseLifts(cvText: string, posting: string, ownText: string, max = 5): string[] {
  const grams = (w: string[]) => new Set(w.slice(0, Math.max(0, w.length - LIFT + 1)).map((_, i) => w.slice(i, i + LIFT).join(' ')));
  const theirs = grams(words(posting)), own = grams(words(ownText));
  const w = words(cvText), out: string[] = [];
  for (let i = 0; i + LIFT <= w.length && out.length < max; i++) {
    const hit = (k: number) => { const g = w.slice(k, k + LIFT).join(' '); return theirs.has(g) && !own.has(g); };
    if (!hit(i)) continue;
    let end = i;
    while (end + 1 + LIFT <= w.length && hit(end + 1)) end++;
    out.push(w.slice(i, end + LIFT).join(' '));
    i = end + LIFT - 1;
  }
  return out;
}

export function checkCv(pdf: string | null, html: string | null, posting: string | null): CvCheck {
  const cvText = html && existsSync(html) ? htmlToText(readFileSync(html, 'utf8')) : '';
  let result: CvCheck = { block: null, warnings: [] };
  if (pdf && existsSync(pdf)) {
    try {
      const out = execFileSync(findPython() ?? (isWindows ? 'python' : 'python3'), ['-I', join(ROOT, 'os/check_pdf.py'), pdf], { encoding: 'utf8', timeout: 30_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      result = judgePdf(JSON.parse(out).pages, cvText);
    } catch {
      // Python is optional in setup, so a checker that cannot run warns and does not block.
      result.warnings.push('the PDF checks did not run (Python with pypdf is needed: npm run setup)');
    }
  }
  if (cvText && posting) {
    const own = existsSync(ENGINE_FILES.cv) ? readFileSync(ENGINE_FILES.cv, 'utf8') : '';
    for (const l of phraseLifts(cvText, posting, own)) result.warnings.push(`copied from the posting: "${l}"`);
  }
  return result;
}
