// Everything that differs between macOS/Linux and Windows lives here: finding programs, starting them, stopping them,
// and turning file paths into URL paths. Functions take the platform as a last argument so tests can exercise the
// Windows branches on any machine.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export type Platform = 'win32' | 'darwin' | 'linux' | string;
export const PLATFORM: Platform = process.env.GIGGLEGIG_PLATFORM ?? process.platform;
export const isWindows = PLATFORM === 'win32';

const pathFor = (plat: Platform) => (plat === 'win32' ? path.win32 : path.posix);
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Find a program on PATH without shelling out to `which` or `where`. On Windows it tries each PATHEXT ending. */
export function which(cmd: string, env: NodeJS.ProcessEnv = process.env, plat: Platform = PLATFORM, exists: (p: string) => boolean = isFile): string | null {
  const p = pathFor(plat);
  const dirs = (env.PATH ?? env.Path ?? '').split(plat === 'win32' ? ';' : ':').filter(Boolean);
  const endings = plat === 'win32' ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean)] : [''];
  for (const dir of dirs) {
    for (const end of endings) {
      const full = p.join(dir, cmd + (cmd.toLowerCase().endsWith(end.toLowerCase()) ? '' : end));
      if (exists(full)) return full;
    }
  }
  return null;
}

/**
 * What to actually start for a program. Node cannot start a `.cmd`/`.bat` shim without a shell, and we never use a
 * shell (arguments would need escaping), so an npm shim is unwrapped to `node <its script>`.
 */
export function launcher(bin: string, plat: Platform = PLATFORM, read: (p: string) => string = (p) => readFileSync(p, 'utf8')): { file: string; prefix: string[] } {
  if (plat !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return { file: bin, prefix: [] };
  let shim = '';
  try { shim = read(bin); } catch { /* fall through to the error below */ }
  // npm shims contain: "%dp0%\node_modules\<pkg>\<entry>.js" (or %~dp0\…)
  const m = /"%(?:~dp0|dp0%)\\?([^"]+?\.(?:js|mjs|cjs))"/i.exec(shim);
  if (!m) throw new Error(`${bin} is a batch shim this app cannot start directly. Point CLAUDE_BIN at claude.exe (native install: %USERPROFILE%\\.local\\bin\\claude.exe).`);
  return { file: process.execPath, prefix: [path.win32.join(path.win32.dirname(bin), m[1])] };
}

/** Is this process still running? */
export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === 'EPERM'; }
}

/** The command that ends one process and everything it started. Always by PID, never by program name. */
export function killTreeCommand(pid: number, plat: Platform = PLATFORM): { file: string; args: string[] } | null {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`refusing to kill pid ${pid}`);
  return plat === 'win32' ? { file: 'taskkill', args: ['/PID', String(pid), '/T', '/F'] } : null;
}

/** End a process and its children. Unix: the process group we started it in, then the process itself. */
export function killTree(pid: number, plat: Platform = PLATFORM) {
  const cmd = killTreeCommand(pid, plat);
  if (cmd) {
    try { execFileSync(cmd.file, cmd.args, { stdio: 'ignore', windowsHide: true }); } catch { /* already gone */ }
    return;
  }
  for (const target of [-pid, pid]) {
    try { process.kill(target, 'SIGTERM'); } catch { /* not a group leader / already gone */ }
  }
}

/** Options for a child that must outlive a request and be stoppable as a tree. */
export const detached = { detached: true, windowsHide: true } as const;

/** `tar` for backups. Windows 10 (1803+) ships one in System32; it is named by full path so PATH cannot swap it. */
export function tarBin(plat: Platform = PLATFORM, env: NodeJS.ProcessEnv = process.env): string {
  return plat === 'win32' ? path.win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
}

/** Where a virtual environment keeps its interpreter. */
export function venvPython(root: string, plat: Platform = PLATFORM): string {
  const p = pathFor(plat);
  return plat === 'win32' ? p.join(root, '.venv', 'Scripts', 'python.exe') : p.join(root, '.venv', 'bin', 'python');
}

/** Interpreter names to try on PATH, best first. */
export function pythonNames(plat: Platform = PLATFORM): string[] {
  return plat === 'win32' ? ['python', 'python3'] : ['python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3'];
}

/** A file path as the path part of a URL: forward slashes on every platform. */
export function urlPath(p: string, plat: Platform = PLATFORM): string {
  return plat === 'win32' ? p.replace(/\\/g, '/') : p;
}

/** Windows keeps files locked for a moment after a program closes them. Retry a rename/remove a few times before giving up. */
export function retryBusy<T>(fn: () => T, tries = 5): T {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e: any) {
      if (i >= tries - 1 || !['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'].includes(e?.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150 * (i + 1));
    }
  }
}

/** Git for Windows' bash, which Claude Code needs for the app's `Bash(...)` permission rules to apply. */
export function gitBash(env: NodeJS.ProcessEnv = process.env, plat: Platform = PLATFORM, exists: (p: string) => boolean = existsSync): string | null {
  if (plat !== 'win32') return null;
  const candidates = [env.CLAUDE_CODE_GIT_BASH_PATH, which('bash', env, plat, exists),
    ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs')]
      .filter(Boolean).map((d) => path.win32.join(d!, 'Git', 'bin', 'bash.exe'))];
  return candidates.find((c): c is string => Boolean(c) && exists(c!)) ?? null;
}

/** Where an installed Chromium-family browser usually is, best first. $CHROME_BIN wins. */
export function browserCandidates(env: NodeJS.ProcessEnv = process.env, plat: Platform = PLATFORM): string[] {
  const w = path.win32;
  const win = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [
    w.join(d!, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    w.join(d!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    w.join(d!, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  ]);
  const mac = ['Google Chrome', 'Brave Browser', 'Microsoft Edge', 'Chromium'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const linux = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return [env.CHROME_BIN, ...(plat === 'win32' ? win : plat === 'darwin' ? mac : linux)].filter(Boolean) as string[];
}
