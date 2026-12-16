#!/usr/bin/env node
// One-command install: `npm run setup`. Safe to run again; every step skips what is already done.
// Installs dependencies, builds the desk, creates the Python environment for JobSpy, and lays out the (empty) candidate folders.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core');
const DATA = join(ROOT, 'engine-data');
const say = (m) => console.log(`\n▸ ${m}`);
const warn = (m) => console.log(`  ! ${m}`);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
const quiet = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });

// 1. Node
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 23 || (major === 23 && minor < 6)) {
  console.error(`Node ${process.versions.node} is too old. Install Node 23.6 or newer (https://nodejs.org), then run this again.`);
  process.exit(1);
}

// The platform helpers are TypeScript; this Node runs them directly (checked above).
const { isWindows, which, venvPython, pythonNames, gitBash } = await import('../os/platform.ts');
const onPath = (bin) => Boolean(which(bin));
// npm is a batch shim on Windows, which Node cannot start without a shell: run npm's own script with this Node instead.
const npm = (args, opts = {}) => (process.env.npm_execpath
  ? run(process.execPath, [process.env.npm_execpath, ...args], opts)
  : run('npm', args, { ...opts, shell: isWindows }));

// 3. Dependencies. The engine's install also downloads the Chromium its PDF renderer uses.
say('Installing engine dependencies (includes Chromium for PDF output; a few minutes the first time)');
if (npm(['install', '--no-audit', '--no-fund'], { cwd: ENGINE }).status !== 0) process.exit(1);
say('Installing and building the desk');
if (npm(['--prefix', 'desk', 'install', '--no-audit', '--no-fund']).status !== 0) process.exit(1);
if (npm(['--prefix', 'desk', 'run', 'build']).status !== 0) process.exit(1);
say('Installing the test runner');
if (npm(['install', '--no-audit', '--no-fund']).status !== 0) warn('Could not install the test runner; `npm test` will not work until `npm install` succeeds.');

// 4. Python for JobSpy (LinkedIn / Indeed / Naukri / Glassdoor / Google Jobs). Optional.
say('Python environment for JobSpy (optional)');
const py = pythonNames().find((b) => {
  if (!onPath(b)) return false;
  const v = quiet(which(b), ['-c', 'import sys; print(sys.version_info >= (3, 10))']);
  return v.status === 0 && v.stdout.trim() === 'True';
});
const venv = venvPython(ROOT);
if (!py) warn('Python 3.10+ not found. JobSpy sources and PDF/DOCX resume uploads are skipped; everything else works. Install Python 3.10+ and run this again.');
else if (existsSync(venv)) console.log('  .venv already present');
else if (run(which(py), ['-m', 'venv', '.venv']).status !== 0 || run(venv, ['-m', 'pip', 'install', '--quiet', '-r', 'requirements.txt']).status !== 0) {
  warn('Could not set up the Python environment. JobSpy sources are skipped; everything else works.');
}

// 5. Settings and the empty candidate workspace (filled by the first resume upload)
say('Creating local settings and empty candidate folders');
if (!existsSync(join(ROOT, '.env'))) { copyFileSync(join(ROOT, '.env.example'), join(ROOT, '.env')); console.log('  .env created (job-board API keys are optional)'); }
for (const d of ['context', 'engine-data/data', 'engine-data/inbox', 'engine-data/modes', 'engine-data/config', 'output', 'data']) mkdirSync(join(ROOT, d), { recursive: true });
const marker = join(ENGINE, '.gigglegig-engine-data');
if (!existsSync(marker)) writeFileSync(marker, '../engine-data\n');
const tracker = join(DATA, 'data/applications.md');
if (!existsSync(tracker)) {
  writeFileSync(tracker, '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n');
}
const pipeline = join(DATA, 'data/pipeline.md');
if (!existsSync(pipeline)) writeFileSync(pipeline, '# Pipeline — Pending URLs\n\n## Pending\n\n## Processed\n');
// The engine copies its blank profile templates into engine-data; the resume upload fills them in.
const init = quiet(process.execPath, ['doctor.mjs', '--json', '--init-templates'], { cwd: ENGINE, env: { ...process.env, GG_ENGINE_ROOT: DATA } });
if (init.status !== 0 && !init.stdout.includes('onboardingNeeded')) warn(`Template setup reported a problem: ${(init.stderr || init.stdout).trim().split('\n').slice(-2).join(' ')}`);

// 6. Commit guard: blocks secrets
if (existsSync(join(ROOT, '.git'))) quiet('git', ['config', 'core.hooksPath', '.githooks']);

// 7. Agent CLIs
say('Checking the agent CLI');
const exe = isWindows ? 'claude.exe' : 'claude';
const claude = process.env.CLAUDE_BIN || which('claude') || [join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.local', 'bin', exe)].find((p) => existsSync(p));
console.log(claude ? '  Claude Code: found' : '  ! Claude Code: NOT found. Install it (https://claude.com/claude-code) and sign in; the agents need it.');
if (claude) {
  // Only the signed-in flag is read, never the account details. Signed out may exit non-zero; stdout still says so.
  const auth = quiet(claude, ['auth', 'status', '--json'], { shell: isWindows && /\.(cmd|bat)$/i.test(claude) });
  let signedIn = null;
  try { signedIn = JSON.parse(auth.stdout).loggedIn === true; } catch { /* older Claude Code */ }
  console.log(signedIn || process.env.ANTHROPIC_API_KEY ? '  Claude Code: signed in' : '  ! Claude Code: not signed in. Run `claude` in a terminal and sign in before using the desk.');
}
if (isWindows) console.log(gitBash() ? '  Git for Windows: found' : '  ! Git for Windows: NOT found. The agents need its Git Bash; install it from https://git-scm.com/download/win.');

console.log(`\n✓ Setup finished.\n\nNext:\n  npm run desk         # then open http://localhost:4321\n  Today shows a Getting started list; GUIDE.md explains each step.\n`);
