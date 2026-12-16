// The candidate's work style and a sample of their own writing, typed on Profile. Each lives in a marked section of an
// engine user-layer file: work style in modes/_custom.md (read by every evaluation, so it informs culture fit), the
// writing sample in voice-dna.md (read by every mode that writes letters and messages). A new candidate archives both.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ENGINE_DATA } from './engine/paths.ts';

const FIELDS = {
  workStyle: { file: () => join(ENGINE_DATA, 'modes/_custom.md'), heading: "## Work style (the candidate's own words: use them for culture and team fit, never as experience)" },
  writingSample: { file: () => join(ENGINE_DATA, 'voice-dna.md'), heading: "## A sample of the candidate's own writing (match its voice; never copy its facts into a document)" },
} as const;
type Field = keyof typeof FIELDS;
const mark = (k: Field) => [`<!-- gigglegig:${k} -->`, `<!-- /gigglegig:${k} -->`];

function section(k: Field): string {
  const f = FIELDS[k].file();
  if (!existsSync(f)) return '';
  const [open, close] = mark(k);
  const s = readFileSync(f, 'utf8'), a = s.indexOf(open), b = s.indexOf(close);
  return a === -1 || b < a ? '' : s.slice(a + open.length, b).replace(FIELDS[k].heading, '').trim();
}

export function readStyle() {
  return { workStyle: section('workStyle'), writingSample: section('writingSample') };
}

export function saveStyle(body: Record<string, unknown>) {
  for (const k of Object.keys(FIELDS) as Field[]) {
    if (typeof body[k] !== 'string') continue;
    const text = (body[k] as string).replace(/<!--|-->/g, '').trim().slice(0, 6000);
    const f = FIELDS[k].file();
    const [open, close] = mark(k);
    let s = existsSync(f) ? readFileSync(f, 'utf8') : '';
    const a = s.indexOf(open), b = s.indexOf(close);
    if (a !== -1 && b > a) s = (s.slice(0, a).trimEnd() + '\n' + s.slice(b + close.length).trimStart()).trim() + '\n';
    if (text) s = `${s.trimEnd()}\n\n${open}\n${FIELDS[k].heading}\n\n${text}\n${close}\n`.trimStart();
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
  }
  return readStyle();
}
