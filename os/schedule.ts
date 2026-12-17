// The optional local schedule: the desk server stays up, the briefing runs at 07:00, scouts refresh every 4 hours,
// the watcher runs every 30 minutes and the fast lane on its own interval. One job list, three backends:
// macOS launchd, Windows Task Scheduler, or none (other systems). Nothing is scheduled until `schedule install` is run.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path, { join } from 'node:path';
import { loadSearch, saveSearch } from './config.ts';
import { DATA_DIR, findClaude, findPython, ROOT } from './paths.ts';
import { PLATFORM, type Platform } from './platform.ts';

export interface Job { label: string; args: string[]; when: { calendar?: { Hour: number; Minute: number }[]; interval?: number; keepAlive?: boolean } }

/** The same five jobs on every platform. */
export function jobs(fastlaneMinutes = 90): Job[] {
  return [
    { label: 'os.gigglegig.desk', args: ['serve'], when: { keepAlive: true } },
    { label: 'os.gigglegig.briefing', args: ['briefing'], when: { calendar: [{ Hour: 7, Minute: 0 }] } },
    // Scout only; the fast lane and the morning briefing score what it finds, so plan usage stays predictable.
    { label: 'os.gigglegig.scout', args: ['scout', 'ats', 'jobspy', 'jsearch', 'adzuna', 'jooble', 'startups', 'firecrawl', 'firecrawlApi', 'atsSearch', 'rendered', 'remoteok', 'remotive', 'gmail'], when: { interval: 4 * 3600 } },
    { label: 'os.gigglegig.watch', args: ['watch'], when: { interval: 1800 } },
    { label: 'os.gigglegig.fastlane', args: ['fastlane'], when: { interval: fastlaneMinutes * 60 } },
  ];
}

/** What the desk's Search button does (scan + quick review), at the times of day the user picked. */
export function searchJob(times: string[]): Job {
  return { label: 'os.gigglegig.search', args: ['scout', '--score'], when: { calendar: times.map((t) => ({ Hour: Number(t.slice(0, 2)), Minute: Number(t.slice(3)) })) } };
}

/** Installs or, with no times, removes the daily search. It touches that one job only, never the other five. */
export function setSearchTimes(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 24 || !input.every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Times must look like 09:30.');
  const times = [...new Set(input as string[])].sort();
  const backend = backendFor();
  if (backend.name === 'none') throw new Error('Scheduling is available on macOS and Windows only.');
  if (times.length) { mkdirSync(LOGS, { recursive: true }); backend.install([searchJob(times)]); }
  else backend.uninstall([searchJob([])]);
  saveSearch((c) => { c.searchTimes = times; });
  return times;
}

export function searchSchedule() {
  const backend = backendFor();
  return { supported: backend.name !== 'none', times: backend.installed(searchJob([])) ? loadSearch().searchTimes ?? [] : [] };
}

/**
 * Environment for a scheduled job. Every job except the desk server is marked as scheduled: a scheduled run may scan,
 * score and prepare inside the app, but it must never create a Gmail draft, open an application or log in anywhere.
 */
export function jobEnv(job: Job, base: Record<string, string>): Record<string, string> {
  return job.when.keepAlive ? base : { ...base, GIGGLEGIG_SCHEDULED: '1' };
}

const LOGS = join(DATA_DIR, 'logs');
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Backend {
  name: 'launchd' | 'taskscheduler' | 'none';
  install(list: Job[]): string;
  uninstall(list: Job[]): string;
  installed(job: Job): boolean;
}

// ── macOS ────────────────────────────────────────────────────────────────
const AGENTS = join(homedir(), 'Library/LaunchAgents');

export function plist(job: Job, env: Record<string, string>, node = process.execPath, root = ROOT, logs = LOGS) {
  const when = job.when.keepAlive
    ? '<key>KeepAlive</key><true/><key>RunAtLoad</key><true/>'
    : job.when.calendar
      ? `<key>StartCalendarInterval</key><array>${job.when.calendar.map((t) => `<dict><key>Hour</key><integer>${t.Hour}</integer><key>Minute</key><integer>${t.Minute}</integer></dict>`).join('')}</array>`
      : `<key>StartInterval</key><integer>${job.when.interval}</integer>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${job.label}</string>
  <key>ProgramArguments</key><array>
    <string>${xml(node)}</string><string>${xml(join(root, 'os/cli.ts'))}</string>
    ${job.args.map((a) => `<string>${xml(a)}</string>`).join('')}
  </array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>EnvironmentVariables</key><dict>${Object.entries(jobEnv(job, env)).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict>
  ${when}
  <key>StandardOutPath</key><string>${xml(join(logs, job.label + '.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logs, job.label + '.log'))}</string>
</dict></plist>
`;
}

function launchctl(...args: string[]) {
  try { execFileSync('/bin/launchctl', args, { stdio: 'ignore' }); } catch { /* not loaded */ }
}

const launchd: Backend = {
  name: 'launchd',
  install(list) {
    const uid = String(process.getuid?.() ?? 501);
    const env: Record<string, string> = {
      PATH: `${join(homedir(), '.local/bin')}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
      CLAUDE_BIN: findClaude(),
      HOME: homedir(),
    };
    const py = findPython();
    if (py) env.PYTHON_BIN = py;
    mkdirSync(AGENTS, { recursive: true });
    for (const job of list) {
      const file = join(AGENTS, `${job.label}.plist`);
      launchctl('bootout', `gui/${uid}`, file);
      writeFileSync(file, plist(job, env));
      launchctl('bootstrap', `gui/${uid}`, file);
    }
    return `Installed ${list.length} launchd jobs. Logs: ${LOGS}. The Mac must be awake at 07:00 (System Settings → Battery → Options to schedule wake).`;
  },
  uninstall(list) {
    const uid = String(process.getuid?.() ?? 501);
    for (const job of list) {
      const file = join(AGENTS, `${job.label}.plist`);
      launchctl('bootout', `gui/${uid}`, file);
      if (existsSync(file)) unlinkSync(file);
    }
    return 'Removed all GiggleGig launchd jobs.';
  },
  installed: (job) => existsSync(join(AGENTS, `${job.label}.plist`)),
};

// ── Windows ──────────────────────────────────────────────────────────────
const TASK_DIR = join(DATA_DIR, 'schedule');
const taskName = (job: Job) => `GiggleGig\\${job.label}`;

/** A small batch file per job: Task Scheduler cannot set environment variables or redirect output itself. */
export function taskScript(job: Job, env: Record<string, string>, node = process.execPath, root = ROOT, logs = LOGS) {
  const w = path.win32;
  const set = Object.entries(jobEnv(job, env)).map(([k, v]) => `set "${k}=${v}"`).join('\r\n');
  return `@echo off\r\n${set}\r\ncd /d "${root}"\r\n"${node}" "${w.join(root, 'os', 'cli.ts')}" ${job.args.join(' ')} >> "${w.join(logs, job.label + '.log')}" 2>&1\r\n`;
}

/** Task Scheduler definition. The desk starts at logon and restarts if it stops; the others run on their timers. */
export function taskXml(job: Job, script: string) {
  const start = '2026-01-01T07:00:00';
  const trigger = job.when.keepAlive
    ? '<LogonTrigger><Enabled>true</Enabled></LogonTrigger>'
    : job.when.calendar
      ? job.when.calendar.map((t) => `<CalendarTrigger><StartBoundary>2026-01-01T${String(t.Hour).padStart(2, '0')}:${String(t.Minute).padStart(2, '0')}:00</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>`).join('')
      : `<TimeTrigger><Repetition><Interval>PT${Math.round(job.when.interval! / 60)}M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>${start}</StartBoundary><Enabled>true</Enabled></TimeTrigger>`;
  const restart = job.when.keepAlive ? '<RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>' : '';
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>GiggleGig ${xml(job.args.join(' '))}</Description></RegistrationInfo>
  <Triggers>${trigger}</Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Hidden>true</Hidden>
    ${restart}
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(script)}</Command></Exec></Actions>
</Task>
`;
}

function schtasks(...args: string[]) {
  execFileSync('schtasks', args, { stdio: 'ignore', windowsHide: true });
}

const taskscheduler: Backend = {
  name: 'taskscheduler',
  install(list) {
    const env: Record<string, string> = { CLAUDE_BIN: findClaude() };
    const py = findPython();
    if (py) env.PYTHON_BIN = py;
    mkdirSync(TASK_DIR, { recursive: true });
    mkdirSync(LOGS, { recursive: true });
    for (const job of list) {
      const script = join(TASK_DIR, `${job.label}.cmd`);
      const def = join(TASK_DIR, `${job.label}.xml`);
      writeFileSync(script, taskScript(job, env));
      // Task Scheduler reads UTF-16 with a byte-order mark.
      writeFileSync(def, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(taskXml(job, script), 'utf16le')]));
      schtasks('/Create', '/F', '/TN', taskName(job), '/XML', def);
    }
    return `Installed ${list.length} scheduled tasks under "GiggleGig" in Task Scheduler. Logs: ${LOGS}. The PC must be on and you must be signed in.`;
  },
  uninstall(list) {
    for (const job of list) {
      try { schtasks('/Delete', '/F', '/TN', taskName(job)); } catch { /* not installed */ }
      for (const ext of ['cmd', 'xml']) { const f = join(TASK_DIR, `${job.label}.${ext}`); if (existsSync(f)) unlinkSync(f); }
    }
    return 'Removed all GiggleGig scheduled tasks.';
  },
  installed: (job) => existsSync(join(TASK_DIR, `${job.label}.xml`)),
};

// ── anything else ────────────────────────────────────────────────────────
const none: Backend = {
  name: 'none',
  install: () => 'No scheduler is supported on this system. Run `npm run desk` and `npm run briefing` yourself, or add them to your own scheduler.',
  uninstall: () => 'Nothing to remove: no scheduler is supported on this system.',
  installed: () => false,
};

export function backendFor(plat: Platform = PLATFORM): Backend {
  return plat === 'darwin' ? launchd : plat === 'win32' ? taskscheduler : none;
}

export function schedule(action: string) {
  const backend = backendFor();
  const list = jobs(loadSearch().fastlane?.everyMinutes ?? 90);
  if (action === 'install') { mkdirSync(LOGS, { recursive: true }); return backend.install(list); }
  if (action === 'uninstall') return backend.uninstall([...list, searchJob([])]);
  return [...list, searchJob(loadSearch().searchTimes ?? [])].map((j) => ({ job: j.label, backend: backend.name, installed: backend.installed(j), runs: j.args.join(' ') }));
}
