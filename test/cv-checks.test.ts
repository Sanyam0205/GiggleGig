// CV checks: page count and text layer from real PDF files, contact details, and phrases lifted from the posting.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCv, judgePdf, phraseLifts } from '../os/cv-checks.ts';
import { findPython } from '../os/paths.ts';

const LINE = 'A generic line of resume text that is long enough to count as content';

describe('judgePdf', () => {
  it('blocks a PDF with no text layer and a CV over one page', () => {
    expect(judgePdf([''], '').block).toMatch(/no readable text layer/);
    expect(judgePdf([LINE, LINE, LINE], '').block).toMatch(/3 pages/);
    expect(judgePdf([`${LINE}\nExperience`, LINE], '').warnings).toEqual(['the heading "Experience" is stranded at the bottom of a page']);
  });

  it('warns about a contact detail that is on the CV but not in the PDF text', () => {
    const html = 'sample@example.test · github.com/sample-person';
    expect(judgePdf([`${LINE} sample@example.test`], html).warnings).toEqual(["the profile link on the CV cannot be read from the PDF's text"]);
    expect(judgePdf([`${LINE} sample@example.test github.com/sample-person`], html).warnings).toEqual([]);
  });
});

describe('phraseLifts', () => {
  const posting = 'You will translate the business needs of our clients into reliable data solutions every day. Python, SQL.';
  it('finds a run copied from the posting', () => {
    expect(phraseLifts('I translate the business needs of our clients into reliable data solutions.', posting, '')).toEqual(['translate the business needs of our clients into reliable data solutions']);
  });
  it('leaves keywords, short overlaps, and the candidate\'s own wording alone', () => {
    expect(phraseLifts('Built reliable data solutions in Python and SQL.', posting, '')).toEqual([]);
    const own = 'I translate the business needs of our clients into reliable data solutions.';
    expect(phraseLifts(own, posting, own)).toEqual([]);
  });
});

/** A minimal real PDF with one line of text per page. */
function pdf(pages: number) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < pages; i++) {
    const s = `BT /F1 10 Tf 20 700 Td (${LINE}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

let pypdf = true;
try { execFileSync(findPython() ?? 'python3', ['-I', '-c', 'import pypdf'], { stdio: 'ignore' }); } catch { pypdf = false; }

describe.skipIf(!pypdf)('checkCv on real files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gigglegig-cv-'));
  const file = (n: number) => { const p = join(dir, `${n}.pdf`); writeFileSync(p, pdf(n)); return p; };
  it('passes one page and fails three', () => {
    expect(checkCv(file(1), null, null)).toEqual({ block: null, warnings: [] });
    expect(checkCv(file(3), null, null).block).toMatch(/3 pages/);
  });
  it('warns instead of blocking when the file cannot be checked', () => {
    const bad = join(dir, 'bad.pdf'); writeFileSync(bad, 'not a pdf');
    expect(checkCv(bad, null, null)).toEqual({ block: null, warnings: ['the PDF checks did not run (Python with pypdf is needed: npm run setup)'] });
  });
});
