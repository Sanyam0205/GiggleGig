// Assisted fill against a local mock application form, in a real headless browser. Nothing leaves the machine:
// every request is answered by the test. Proves: profile fields filled, CV attached, sensitive fields left blank,
// values never logged, and the form is never submitted or clicked.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../os/agent.ts', async (o) => ({ ...(await o<typeof import('../os/agent.ts')>()), runAgent: vi.fn(async () => { throw new Error('no agent in this test'); }) }));

import { db } from '../os/db.ts';
import { ENGINE_DIR, ENGINE_FILES } from '../os/engine/paths.ts';
import { classifyField, profileValues, stopReason } from '../os/fill/fields.ts';
import { assistedFill, fillPage, fillPlan, providerOf } from '../os/fill/fill.ts';
import { JOBS_OUT } from '../os/paths.ts';
import { addManualJob, addQueue } from '../os/store.ts';

const FORM = readFileSync(join(import.meta.dirname, 'fixtures/mock-application.html'), 'utf8');
const APPLY = 'https://jobs.example-health.test/apply/123';
const PROFILE = 'candidate:\n  full_name: "Alex Test Example"\n  email: "alex.example@example.test"\n  phone: "+1 555 0100"\n  linkedin: "linkedin.com/in/alex-example"\nlocation:\n  city: "Toronto"\n  country: "Canada"\n';
const { chromium } = createRequire(join(ENGINE_DIR, 'package.json'))('playwright');
let browser: any;
const hits: string[] = [];

/** Answer every request in the page from the test: the form, its submit and click beacons, nothing else. */
async function serve(context: any, html = FORM) {
  await context.route('**/*', (route: any) => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/__')) { hits.push(u.pathname); return route.fulfill({ status: 204 }); }
    return route.fulfill({ status: 200, contentType: 'text/html', body: html });
  });
}

beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser?.close(); });

describe('field classification', () => {
  it('leaves every sensitive question to the user', () => {
    for (const label of ['Are you legally authorized to work in the US?', 'Do you require visa sponsorship?', 'Desired salary', 'Expected CTC', 'Notice period',
      'Are you willing to relocate?', 'Gender', 'Race/Ethnicity', 'Veteran status', 'Disability status', 'Criminal convictions', 'Date of birth',
      'Nationality', 'Password', 'I certify that the information is true', 'How did you hear about us?']) {
      expect([label, classifyField({ label }).kind]).toEqual([label, 'sensitive']);
    }
  });
  it('recognises contact fields and the CV upload', () => {
    expect(classifyField({ label: 'First Name' })).toEqual({ kind: 'profile', key: 'firstName' });
    expect(classifyField({ label: '', automationId: 'legalNameSection_lastName' })).toEqual({ kind: 'profile', key: 'lastName' });
    expect(classifyField({ label: 'Mobile', type: 'tel' })).toEqual({ kind: 'profile', key: 'phone' });
    expect(classifyField({ label: 'Resume/CV', type: 'file' })).toEqual({ kind: 'resume' });
    expect(classifyField({ label: 'Cover letter', type: 'file' })).toEqual({ kind: 'unknown' });
    expect(classifyField({ label: 'Why do you want to work here?' })).toEqual({ kind: 'unknown' });
  });
  it('takes values only from the profile, and nothing it does not state', () => {
    expect(profileValues({ candidate: { full_name: 'Alex Test Example', email: 'a@example.test', linkedin: 'linkedin.com/in/a' } }))
      .toEqual({ fullName: 'Alex Test Example', firstName: 'Alex Test', lastName: 'Example', email: 'a@example.test', linkedin: 'https://linkedin.com/in/a' });
    expect(profileValues({})).toEqual({});
  });
  it('knows when to stop', () => {
    const none = { captcha: false, password: false, otp: false, submitButton: false };
    expect(stopReason('', { ...none, captcha: true })).toBe('captcha');
    expect(stopReason('An account already exists for this email', none)).toBe('duplicate-account');
    expect(stopReason('Your session has expired', none)).toBe('session-expired');
    expect(stopReason('', { ...none, otp: true })).toBe('one-time-code');
    expect(stopReason('', { ...none, password: true })).toBe('sign-in');
    expect(stopReason('', { ...none, submitButton: true })).toBe('review-page');
    expect(stopReason('Tell us about yourself', none)).toBeNull();
    expect([providerOf('https://acme.wd5.myworkdayjobs.com/x'), providerOf('https://boards.greenhouse.io/acme/jobs/1'), providerOf('https://example.com/jobs')]).toEqual(['workday', 'greenhouse', 'generic']);
  });
});

describe('filling a page', () => {
  it('fills profile fields and the CV, leaves the rest, and never submits or clicks', async () => {
    const context = await browser.newContext();
    await serve(context);
    const page = await context.newPage();
    await page.goto(APPLY);
    const cv = join(JOBS_OUT, 'cv-test.pdf');
    mkdirSync(JOBS_OUT, { recursive: true });
    writeFileSync(cv, '%PDF-1.4 test');
    hits.length = 0;
    const r = await fillPage(page, profileValues({ candidate: { full_name: 'Alex Test Example', email: 'alex.example@example.test', phone: '+1 555 0100', linkedin: 'linkedin.com/in/alex-example' } }), cv);
    const val = (sel: string) => page.inputValue(sel);
    expect([await val('#fn'), await val('#ln'), await val('input[name=email]'), await val('#ph'), await val('#li')])
      .toEqual(['Alex Test', 'Example', 'alex.example@example.test', '+1 555 0100', 'https://linkedin.com/in/alex-example']);
    expect(await page.$eval('#cv', (e: any) => e.files.length)).toBe(1);
    for (const sel of ['#sal', '#visa', '#dis', '#crim', '#hear', '#why']) expect([sel, await val(sel)]).toEqual([sel, '']);
    expect(await val('#pre')).toBe('Kept');
    expect(await page.$eval('#auth', (e: any) => e.value)).toBe('');
    expect(r.stop).toBe('review-page');
    expect(r.left.map((x) => x.reason)).toEqual(expect.arrayContaining(['work authorization', 'salary expectation', 'visa or sponsorship',
      'equal-opportunity / demographic question', 'disability or accommodation', 'criminal history', 'how you heard about the role', 'not something the profile answers']));
    await page.waitForTimeout(300);
    expect(hits).toEqual([]); // no submit, no click
    await context.close();
  });

  it('touches nothing on a CAPTCHA page', async () => {
    const context = await browser.newContext();
    await serve(context, FORM.replace('<form', '<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe><form'));
    const page = await context.newPage();
    await page.goto(APPLY);
    const r = await fillPage(page, { email: 'alex.example@example.test' }, null);
    expect(r).toEqual({ filled: [], left: [], stop: 'captcha' });
    expect(await page.inputValue('input[name=email]')).toBe('');
    await context.close();
  });
});

describe('a whole assisted-fill run', () => {
  const setup = () => {
    mkdirSync(join(ENGINE_FILES.profile, '..'), { recursive: true });
    writeFileSync(ENGINE_FILES.profile, PROFILE);
    const id = addManualJob(APPLY, 'JD', 'Example Health', 'Nurse');
    mkdirSync(join(JOBS_OUT, id), { recursive: true });
    writeFileSync(join(JOBS_OUT, id, 'resume.pdf'), '%PDF-1.4 test');
    const q = addQueue('application', id, 'Nurse · Example Health', { applyUrl: APPLY, pdf: `output/jobs/${id}/resume.pdf` });
    return { id, q };
  };

  it('needs an approved slip, and never runs from a schedule', async () => {
    const { id, q } = setup();
    expect(fillPlan(id).problems).toContain('Approve the application slip first.');
    db.prepare(`UPDATE queue SET status = 'approved' WHERE id = ?`).run(q);
    await expect(assistedFill(id, { approvalId: q + 999 })).rejects.toThrow(/does not belong/);
    process.env.GIGGLEGIG_SCHEDULED = '1';
    try { await expect(assistedFill(id, { approvalId: q })).rejects.toThrow(/never from a schedule/); } finally { delete process.env.GIGGLEGIG_SCHEDULED; }
  });

  it('fills, stops at the review page, logs labels but no values, and never submits', async () => {
    const { id, q } = setup();
    db.prepare(`UPDATE queue SET status = 'approved' WHERE id = ?`).run(q);
    hits.length = 0;
    const log = await assistedFill(id, { approvalId: q, timeoutMs: 2500, launch: async () => { const c = await browser.newContext(); await serve(c); return c; } });
    expect(log.pages[0].filled).toEqual(expect.arrayContaining(['First Name', 'Last Name', 'Email Address', 'Phone Number', 'LinkedIn Profile', 'Resume/CV']));
    expect(log.pages[0].stop).toBe('review-page');
    expect(log.stoppedAt).toBe('time limit (30 minutes)');
    expect(hits).toEqual([]);
    const saved = readFileSync(join(JOBS_OUT, id, 'fill-log.json'), 'utf8');
    for (const secret of ['alex.example@example.test', '555 0100', 'Alex Test', 'alex-example']) expect(saved).not.toContain(secret);
    const events = (db.prepare(`SELECT text FROM events`).all() as any[]).map((e) => e.text).join('\n');
    for (const secret of ['alex.example@example.test', '555 0100', 'alex-example']) expect(events).not.toContain(secret);
    expect(existsSync(join(JOBS_OUT, id, 'fill-log.json'))).toBe(true);
    expect((db.prepare(`SELECT note FROM job_history WHERE job_id = ? ORDER BY id DESC LIMIT 1`).get(id) as any).note).toBe(`assisted fill opened from approved slip #${q}`);
  });
});
