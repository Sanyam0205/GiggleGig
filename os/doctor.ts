// `npm run doctor`: is this machine ready to run the app? Platform checks first, then the engine's own doctor.
// Read-only: it looks for programs and files, never at candidate data.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ENGINE_DIR } from './engine/paths.ts';
import { engineScript } from './engine/run.ts';
import { DESK_DIR, findClaude, findPython } from './paths.ts';
import { browserCandidates, gitBash, PLATFORM, type Platform, launcher } from './platform.ts';
import { backendFor } from './schedule.ts';

export interface Check { name: string; ok: boolean; required: boolean; detail: string }

const attempt = <T>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };

/** Node must run .ts files directly (23.6+) and ship node:sqlite. */
export function nodeCheck(version = process.versions.node): Check {
  const [major, minor] = version.split('.').map(Number);
  const ok = major > 23 || (major === 23 && minor >= 6);
  return { name: 'Node.js', ok, required: true, detail: ok ? version : `${version} is too old: install Node 23.6 or newer` };
}

type BrowserList = { browsers: { name: string; revision: string }[] };
const BUILD_DIR: Record<string, string> = { chromium: 'chromium', 'chromium-headless-shell': 'chromium_headless_shell' };

/** Which Chromium builds the engine's Playwright wants that its cache lacks. A different build of the same browser does not count. */
export function missingBuilds(list: BrowserList, cacheEntries: string[]): { name: string; dir: string }[] {
  return list.browsers.filter((b) => BUILD_DIR[b.name])
    .map((b) => ({ name: b.name, dir: `${BUILD_DIR[b.name]}-${b.revision}` }))
    .filter((b) => !cacheEntries.includes(b.dir));
}

/** Playwright comes from the engine's dependencies; its browsers live in Playwright's own cache, one folder per build. */
function playwrightChecks(plat: Platform): Check[] {
  const req = createRequire(join(ENGINE_DIR, 'package.json'));
  const pkg = attempt(() => req('playwright/package.json') as { version: string });
  // browsers.json is not in playwright-core's exports map, so read it next to its package.json.
  const list = attempt(() => JSON.parse(readFileSync(join(dirname(req.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8')) as BrowserList);
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH
    ?? (plat === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'ms-playwright') : plat === 'darwin' ? join(homedir(), 'Library/Caches/ms-playwright') : join(homedir(), '.cache/ms-playwright'));
  const missing = list ? missingBuilds(list, existsSync(cache) ? readdirSync(cache) : []) : [];
  const chromium = Boolean(list) && !missing.some((m) => m.name === 'chromium');
  const shell = missing.find((m) => m.name === 'chromium-headless-shell');
  const chrome = browserCandidates().find((b) => existsSync(b));
  return [{
    name: 'Playwright (from the engine)', ok: Boolean(pkg) && (chromium || Boolean(chrome)), required: false,
    detail: !pkg ? 'not installed: run npm run setup'
      : `${pkg.version}; ${chromium ? 'its Chromium build is downloaded' : `Chromium build ${missing.find((m) => m.name === 'chromium')?.dir ?? '?'} missing`}; ${chrome ? 'installed browser found' : 'no installed Chrome/Edge found'}`,
  }, {
    // Assisted fill can use installed Chrome, but the test suite launches Playwright's own headless build.
    name: 'Playwright test browser', ok: Boolean(pkg) && Boolean(list) && !shell, required: false,
    detail: !pkg || !list ? 'engine Playwright not installed: run npm run setup'
      : shell ? `${shell.dir} missing (test/fill.test.ts cannot run): cd ${ENGINE_DIR} && npx playwright install chromium-headless-shell` : `${pkg.version} headless build present`,
  }];
}

function longPathsCheck(): Check {
  const out = attempt(() => execFileSync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem', '/v', 'LongPathsEnabled'], { encoding: 'utf8', windowsHide: true }));
  const ok = /LongPathsEnabled\s+REG_DWORD\s+0x1/i.test(out ?? '');
  return { name: 'Windows long paths', ok, required: false, detail: ok ? 'enabled' : 'not enabled: Python packages and deep job folders can exceed 260 characters. Enable "LongPathsEnabled" (Windows settings → For developers, or Group Policy).' };
}

/** Reads `claude auth status --json`. Only the signed-in flag and method are kept, never the account's email or organisation. */
export function signInFrom(stdout: string, env: NodeJS.ProcessEnv = process.env): Check {
  let s: { loggedIn?: boolean; authMethod?: string } = {};
  try { s = JSON.parse(stdout); } catch { /* an old Claude Code without `auth status`: reported below */ }
  const ok = s.loggedIn === true || Boolean(env.ANTHROPIC_API_KEY);
  const detail = s.loggedIn ? `signed in (${s.authMethod ?? 'account'})` : env.ANTHROPIC_API_KEY ? 'using ANTHROPIC_API_KEY'
    : typeof s.loggedIn === 'boolean' ? 'not signed in: open a terminal, run `claude`, and sign in' : 'could not read the sign-in state: update Claude Code, run `claude`, and sign in';
  return { name: 'Claude Code sign-in', ok, required: true, detail };
}

export function claudeSignIn(bin: string): Check {
  const start = launcher(bin);
  // Signed out may exit non-zero; the JSON on stdout still says so.
  return signInFrom(spawnSync(start.file, [...start.prefix, 'auth', 'status', '--json'], { encoding: 'utf8', timeout: 15_000, windowsHide: true }).stdout ?? '');
}

export async function platformChecks(plat: Platform = PLATFORM): Promise<Check[]> {
  const claude = attempt(findClaude);
  const python = findPython();
  const sqlite = await import('node:sqlite').then(() => true, () => false);
  const checks: Check[] = [
    nodeCheck(),
    { name: 'SQLite (node:sqlite)', ok: sqlite, required: true, detail: sqlite ? 'built in' : 'missing from this Node build' },
    { name: 'Claude Code', ok: Boolean(claude), required: true, detail: claude ?? 'not found: install it and sign in, or set CLAUDE_BIN' },
    ...(claude ? [claudeSignIn(claude)] : []),
    { name: 'Python 3.10+', ok: Boolean(python), required: false, detail: python ?? 'not found: JobSpy sources and PDF/DOCX resume uploads are skipped' },
    { name: 'Desk built', ok: existsSync(join(DESK_DIR, 'dist', 'index.html')), required: true, detail: existsSync(join(DESK_DIR, 'dist', 'index.html')) ? 'desk/dist' : 'run npm run desk:build' },
    { name: 'Engine', ok: existsSync(join(ENGINE_DIR, 'package.json')), required: true, detail: existsSync(join(ENGINE_DIR, 'package.json')) ? 'present' : 'missing: run npm run setup' },
    ...playwrightChecks(plat),
    { name: 'Scheduler', ok: true, required: false, detail: backendFor(plat).name === 'none' ? 'none on this system (run the desk and briefing yourself)' : backendFor(plat).name },
  ];
  if (plat === 'win32') {
    const bash = gitBash();
    // The agents' permission rules are written for Bash. Without Git Bash, Claude Code falls back to PowerShell and they cannot run the app's CLI.
    checks.push({ name: 'Git for Windows (Git Bash)', ok: Boolean(bash), required: true, detail: bash ?? 'not found: install Git for Windows; agent runs need its Git Bash' });
    checks.push(longPathsCheck());
  }
  return checks;
}

export async function doctor() {
  const platform = await platformChecks();
  const engine = existsSync(join(ENGINE_DIR, 'doctor.mjs')) ? (await engineScript('doctor.mjs', ['--json'], { timeoutMs: 60_000 })).json ?? null : null;
  return { ok: platform.every((c) => c.ok || !c.required), platform: PLATFORM, checks: platform, engine };
}
