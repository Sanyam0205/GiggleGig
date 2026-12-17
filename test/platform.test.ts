// Windows support, exercised on any machine by passing the platform explicitly.
import { describe, expect, it } from 'vitest';
import { missingBuilds, nodeCheck } from '../os/doctor.ts';
import { browserCandidates, gitBash, killTreeCommand, launcher, pythonNames, tarBin, urlPath, venvPython, which } from '../os/platform.ts';
import { backendFor, jobEnv, jobs, plist, searchJob, setSearchTimes, taskScript, taskXml } from '../os/schedule.ts';

const WIN_ENV = {
  PATH: 'C:\\Windows\\System32;C:\\Users\\me\\.local\\bin;C:\\Users\\me\\AppData\\Roaming\\npm',
  PATHEXT: '.COM;.EXE;.BAT;.CMD', SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
};
const files = (...present: string[]) => (p: string) => present.includes(p);

describe('finding programs', () => {
  it('finds claude.exe on a Windows PATH by trying PATHEXT endings', () => {
    expect(which('claude', WIN_ENV, 'win32', files('C:\\Users\\me\\.local\\bin\\claude.exe'))).toBe('C:\\Users\\me\\.local\\bin\\claude.exe');
  });
  it('finds an npm .cmd shim when that is all there is', () => {
    expect(which('claude', WIN_ENV, 'win32', files('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd'))).toBe('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd');
  });
  it('searches a Unix PATH without endings', () => {
    expect(which('claude', { PATH: '/usr/bin:/home/me/.local/bin' }, 'linux', files('/home/me/.local/bin/claude'))).toBe('/home/me/.local/bin/claude');
    expect(which('claude', { PATH: '/usr/bin' }, 'linux', files())).toBeNull();
  });
});

describe('starting programs without a shell', () => {
  const shim = '@ECHO off\r\nSETLOCAL\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
  it('unwraps an npm .cmd shim to node + its script', () => {
    const l = launcher('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd', 'win32', () => shim);
    expect(l.file).toBe(process.execPath);
    expect(l.prefix).toEqual(['C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js']);
  });
  it('starts an .exe, and anything on Unix, directly', () => {
    expect(launcher('C:\\Users\\me\\.local\\bin\\claude.exe', 'win32')).toEqual({ file: 'C:\\Users\\me\\.local\\bin\\claude.exe', prefix: [] });
    expect(launcher('/usr/local/bin/claude', 'darwin')).toEqual({ file: '/usr/local/bin/claude', prefix: [] });
  });
  it('refuses a batch file it cannot unwrap instead of using a shell', () => {
    expect(() => launcher('C:\\tools\\claude.cmd', 'win32', () => '@echo off\r\necho hi\r\n')).toThrow(/CLAUDE_BIN/);
  });
});

describe('stopping programs', () => {
  it('kills a process tree by PID on Windows, never by program name', () => {
    expect(killTreeCommand(4242, 'win32')).toEqual({ file: 'taskkill', args: ['/PID', '4242', '/T', '/F'] });
    expect(JSON.stringify(killTreeCommand(4242, 'win32'))).not.toMatch(/\/IM/i);
  });
  it('uses process-group signals on Unix and rejects nonsense PIDs', () => {
    expect(killTreeCommand(4242, 'darwin')).toBeNull();
    for (const bad of [0, -1, 1.5, NaN]) expect(() => killTreeCommand(bad, 'win32')).toThrow(/refusing/);
  });
});

describe('paths and tools', () => {
  it('names Windows tar by full path and plain tar elsewhere', () => {
    expect(tarBin('win32', WIN_ENV)).toBe('C:\\Windows\\System32\\tar.exe');
    expect(tarBin('darwin')).toBe('tar');
  });
  it('knows where a venv keeps Python on each platform', () => {
    expect(venvPython('C:\\app', 'win32')).toBe('C:\\app\\.venv\\Scripts\\python.exe');
    expect(venvPython('/app', 'linux')).toBe('/app/.venv/bin/python');
    expect(pythonNames('win32')).toContain('python');
  });
  it('turns Windows paths into URL paths', () => {
    expect(urlPath('output\\2026\\cv.pdf', 'win32')).toBe('output/2026/cv.pdf');
    expect(urlPath('output/2026/cv.pdf', 'darwin')).toBe('output/2026/cv.pdf');
  });
  it('finds Git Bash and installed browsers in the usual Windows places', () => {
    const bash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    expect(gitBash(WIN_ENV, 'win32', files(bash))).toBe(bash);
    expect(gitBash(WIN_ENV, 'win32', files())).toBeNull();
    expect(gitBash({}, 'darwin')).toBeNull();
    expect(browserCandidates(WIN_ENV, 'win32')).toContain('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  });
  it('requires Node 23.6 or newer', () => {
    expect(nodeCheck('23.6.0').ok).toBe(true);
    expect(nodeCheck('26.13.0').ok).toBe(true);
    expect(nodeCheck('22.18.0').ok).toBe(false);
    expect(nodeCheck('23.5.0').ok).toBe(false);
  });
});

describe('scheduler', () => {
  const list = jobs(90);
  it('keeps the same five jobs on every platform', () => {
    expect(list.map((j) => j.args[0])).toEqual(['serve', 'briefing', 'scout', 'watch', 'fastlane']);
    expect([backendFor('darwin').name, backendFor('win32').name, backendFor('linux').name]).toEqual(['launchd', 'taskscheduler', 'none']);
  });
  it('marks every job except the desk server as scheduled', () => {
    expect(list.map((j) => 'GIGGLEGIG_SCHEDULED' in jobEnv(j, {}))).toEqual([false, true, true, true, true]);
  });
  it('writes launchd plists with the right triggers', () => {
    expect(plist(list[0], {}, '/n/node', '/app', '/app/logs')).toContain('<key>KeepAlive</key><true/>');
    expect(plist(list[1], {}, '/n/node', '/app', '/app/logs')).toContain('<key>Hour</key><integer>7</integer>');
    expect(plist(list[2], {}, '/n/node', '/app', '/app/logs')).toContain('<key>StartInterval</key><integer>14400</integer>');
    expect(plist(list[1], {}, '/n/node', '/app', '/app/logs')).toContain('<key>GIGGLEGIG_SCHEDULED</key><string>1</string>');
  });
  it('writes Task Scheduler definitions with the right triggers', () => {
    expect(taskXml(list[0], 'C:\\app\\data\\schedule\\desk.cmd')).toMatch(/<LogonTrigger>.*<RestartOnFailure>/s);
    expect(taskXml(list[1], 'x.cmd')).toContain('T07:00:00');
    expect(taskXml(list[2], 'x.cmd')).toContain('<Interval>PT240M</Interval>');
    expect(taskXml(list[3], 'x.cmd')).toContain('<Interval>PT30M</Interval>');
    expect(taskXml(list[4], 'x.cmd')).toContain('<Interval>PT90M</Interval>');
    expect(taskXml(list[1], 'x.cmd')).toContain('<RunLevel>LeastPrivilege</RunLevel>');
  });
  it('writes the daily search job with one trigger per chosen time', () => {
    const job = searchJob(['09:30', '18:05']);
    expect(jobEnv(job, {}).GIGGLEGIG_SCHEDULED).toBe('1');
    expect(plist(job, {}, '/n/node', '/app', '/app/logs')).toContain('<array><dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict><dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>5</integer></dict></array>');
    expect(taskXml(job, 'x.cmd').match(/<CalendarTrigger>/g)).toHaveLength(2);
    expect(taskXml(job, 'x.cmd')).toContain('T18:05:00');
  });
  it('refuses times that are not HH:MM before touching the system scheduler', () => {
    for (const bad of [['25:00'], ['9am'], ['09:00; rm'], 'nope', [7]]) expect(() => setSearchTimes(bad)).toThrow(/09:30/);
  });
  it('writes a Windows job script that sets the environment and logs output', () => {
    const script = taskScript(list[1], { CLAUDE_BIN: 'C:\\Users\\me\\.local\\bin\\claude.exe' }, 'C:\\node\\node.exe', 'C:\\app', 'C:\\app\\data\\logs');
    expect(script).toContain('set "GIGGLEGIG_SCHEDULED=1"');
    expect(script).toContain('"C:\\node\\node.exe" "C:\\app\\os\\cli.ts" briefing >> "C:\\app\\data\\logs\\os.gigglegig.briefing.log" 2>&1');
    expect(script.split('\r\n').length).toBeGreaterThan(3);
  });
});

describe('doctor: Playwright browser builds', () => {
  const list = { browsers: [{ name: 'chromium', revision: '1248' }, { name: 'chromium-headless-shell', revision: '1248' }, { name: 'firefox', revision: '1500' }] };
  it('reports the exact builds the engine wants when only a newer build is cached', () => {
    expect(missingBuilds(list, ['chromium-1255', 'chromium_headless_shell-1255', 'ffmpeg-1013']).map((m) => m.dir))
      .toEqual(['chromium-1248', 'chromium_headless_shell-1248']);
  });
  it('is satisfied by the matching builds and ignores other browsers', () => {
    expect(missingBuilds(list, ['chromium-1248', 'chromium_headless_shell-1248'])).toEqual([]);
  });
});
