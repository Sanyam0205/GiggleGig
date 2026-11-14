// "Nothing is sent, nothing is drafted": no code path may send mail, create a Gmail draft or write a calendar, and no
// tool list may grant it. This test fails if such a call or permission ever appears outside the deny lists.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALWAYS_DENY, CALENDAR_READ, GMAIL_READ } from '../os/agent.ts';
import { ENGINE_TOOLS } from '../os/engine/run.ts';
import { ROOT } from '../os/paths.ts';
import { SKILL_TOOLS } from '../os/pipeline/tailor.ts';

const GMAIL = 'mcp__claude_ai_Gmail__';
const GCAL = 'mcp__claude_ai_Google_Calendar__';
// Every connector tool that sends, drafts, deletes or changes something. The app may only read.
const GMAIL_WRITES = ['send_message', 'reply', 'forward', 'create_draft', 'delete_draft', 'update_draft', 'trash_message', 'trash_thread',
  'mark_message_spam', 'mark_thread_spam', 'label_message', 'label_thread', 'unlabel_message', 'unlabel_thread',
  'update_message_labels', 'create_label', 'update_label', 'delete_label', 'apply_sensitive_message_label', 'apply_sensitive_thread_label'];
const CALENDAR_WRITES = ['create_event', 'update_event', 'delete_event', 'respond_to_event'];

// Files that are allowed to *name* send tools, because they deny them or test for them.
const MAY_NAME_SEND = new Set(['os/agent.ts', 'config/claude-settings.json', 'test/no-send.test.ts']);

// Calls or endpoints that send, in any form the app could plausibly grow.
const SEND_PATTERNS: [string, RegExp][] = [
  ['Gmail connector write tool', /mcp__claude_ai_Gmail__(send_message|reply|forward|create_draft|update_draft)\b/],
  ['Gmail API send endpoint', /(messages|drafts)\/send\b/],
  ['Gmail API send method', /\b(messages|drafts)\s*\.\s*send\s*\(/],
  ['SMTP send', /\b(sendMail|createTransport)\s*\(/],
  ['Gmail send scope', /auth\/gmail\.send\b|https:\/\/mail\.google\.com\/(?!mail)/],
  ['Calendar write tool', /mcp__claude_ai_Google_Calendar__(create_event|update_event|delete_event|respond_to_event)\b/],
];

const tracked = () => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'os', 'desk/src', 'scripts', '.claude', 'playbook', 'config', 'test'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && /\.(ts|tsx|mjs|js|py|json|md)$/.test(f));

describe('no send call exists', () => {
  it('finds no send call, endpoint or scope in the app source', () => {
    const hits: string[] = [];
    for (const file of tracked()) {
      if (MAY_NAME_SEND.has(file)) continue;
      const text = readFileSync(join(ROOT, file), 'utf8');
      for (const [name, re] of SEND_PATTERNS) if (re.test(text)) hits.push(`${file}: ${name}`);
    }
    expect(hits).toEqual([]);
  });

  it('puts every Gmail and Calendar write tool on the deny list', () => {
    for (const t of GMAIL_WRITES) expect(ALWAYS_DENY).toContain(GMAIL + t);
    for (const t of CALENDAR_WRITES) expect(ALWAYS_DENY).toContain(GCAL + t);
  });

  it('grants no denied tool in any allow list', () => {
    for (const list of [GMAIL_READ, CALENDAR_READ, SKILL_TOOLS, ENGINE_TOOLS]) {
      for (const t of list) expect(ALWAYS_DENY).not.toContain(t);
    }
  });

  it('gives no run a way to write to Gmail', () => {
    expect(GMAIL_READ.every((t) => /__(search_threads|get_thread|get_message|list_labels|list_drafts|get_draft)$/.test(t))).toBe(true);
    expect(SKILL_TOOLS.some((t) => /create_draft|update_draft|send/.test(t))).toBe(false);
    expect(ENGINE_TOOLS.some((t) => t.startsWith('mcp__'))).toBe(false);
  });

  it('keeps the interactive settings file in step with the deny list', () => {
    const settings = JSON.parse(readFileSync(join(ROOT, 'config/claude-settings.json'), 'utf8'));
    for (const t of [...GMAIL_WRITES.map((x) => GMAIL + x), ...CALENDAR_WRITES.map((x) => GCAL + x)]) {
      expect(settings.permissions.deny).toContain(t);
    }
    expect(settings.permissions.allow.some((t: string) => /send_message|reply|forward|create_draft|update_draft/.test(t))).toBe(false);
  });
});

describe('nothing outside the app runs from a schedule', () => {
  it('scheduled jobs carry the flag, and both external actions refuse it', async () => {
    const { jobs, jobEnv } = await import('../os/schedule.ts');
    expect(jobs().filter((j) => j.args[0] !== 'serve').every((j) => jobEnv(j, {}).GIGGLEGIG_SCHEDULED === '1')).toBe(true);
    const src = (f: string) => readFileSync(join(ROOT, f), 'utf8');
    expect(src('os/fill/fill.ts')).toMatch(/if \(process\.env\.GIGGLEGIG_SCHEDULED\) throw/);
    // The fast lane never imports the browser fill or anything that could write to Gmail.
    expect(src('os/pipeline/fastlane.ts')).not.toMatch(/fill\/fill|assistedFill|playwright|create_draft/);
  });
});
