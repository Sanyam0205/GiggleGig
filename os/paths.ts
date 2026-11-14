import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isWindows, pythonNames, venvPython, which } from './platform.ts';

export const ROOT = resolve(import.meta.dirname, '..');

// API keys live in .env (gitignored); see .env.example. A redirected data root (the test suite) never reads the real
// .env, so a test can never spend the user's API credits or reach a real account.
if (!process.env.GIGGLEGIG_DATA_ROOT && existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
// Everything one candidate owns (data/, context/, engine-data/, output/, config/search.json) lives under DATA_ROOT.
// It is the repository itself unless GIGGLEGIG_DATA_ROOT points elsewhere; the test suite always points it at a temp folder.
export const DATA_ROOT = process.env.GIGGLEGIG_DATA_ROOT ? resolve(process.env.GIGGLEGIG_DATA_ROOT) : ROOT;
export const DATA_DIR = join(DATA_ROOT, 'data');
// JOBSOS_DB points only the database at another file (demo data). It does not move candidate files.
// A redirected data root always wins, so a test can never open the real database through a stray JOBSOS_DB.
export const DB_PATH = (!process.env.GIGGLEGIG_DATA_ROOT && process.env.JOBSOS_DB) || join(DATA_DIR, 'jobs.db');
export const CONTEXT_DIR = join(DATA_ROOT, 'context');
/** Tracked defaults (search.default.json) stay in the repository. */
export const CONFIG_DIR = join(ROOT, 'config');
/** The working settings file belongs to the candidate. */
export const LIVE_CONFIG_DIR = join(DATA_ROOT, 'config');
export const OUTPUT_DIR = join(DATA_ROOT, 'output');
export const JOBS_OUT = join(OUTPUT_DIR, 'jobs');
export const DESK_DIR = join(ROOT, 'desk');

/** Claude Code binary: $CLAUDE_BIN, PATH, the native install, then the newest editor-bundled copy. */
export function findClaude(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const onPath = which('claude');
  if (onPath) return onPath;
  const exe = isWindows ? 'claude.exe' : 'claude';
  // The native installer puts it in ~/.local/bin on every platform (%USERPROFILE%\.local\bin on Windows).
  for (const p of [join(homedir(), '.local', 'bin', exe), join(homedir(), '.claude', 'local', exe)]) {
    if (existsSync(p)) return p;
  }
  const bundled: string[] = [];
  for (const dir of ['.vscode/extensions', '.cursor/extensions']) {
    const base = join(homedir(), dir);
    if (!existsSync(base)) continue;
    for (const ext of readdirSync(base)) {
      const bin = join(base, ext, 'resources', 'native-binary', exe);
      if (ext.startsWith('anthropic.claude-code') && existsSync(bin)) bundled.push(bin);
    }
  }
  bundled.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (bundled[0]) return bundled[0];
  throw new Error(isWindows
    ? 'Claude Code not found. Set CLAUDE_BIN or install it: irm https://claude.ai/install.ps1 | iex'
    : 'Claude Code binary not found. Set CLAUDE_BIN or install: curl -fsSL https://claude.ai/install.sh | bash');
}

/** Python >= 3.10 for JobSpy and resume text extraction: $PYTHON_BIN, the project venv, then PATH. */
export function findPython(): string | null {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  const venv = venvPython(ROOT);
  if (existsSync(venv)) return venv;
  for (const name of pythonNames()) {
    const p = which(name);
    if (p) return p;
  }
  return null;
}
