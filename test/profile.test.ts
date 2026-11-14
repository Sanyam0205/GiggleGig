// Everything candidate-specific comes from the profile: no country, currency or level is assumed when it is blank.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultSearch, loadSearch, preferenceRules, profileGaps, saveSearch, type SearchConfig } from '../os/config.ts';
import { ADZUNA, countryCode, countryName, expandCountryCodes, money, sameCurrency } from '../os/locale.ts';
import { ROOT } from '../os/paths.ts';
import { comparablePay, prefilter } from '../os/pipeline/ingest.ts';
import { isLinkedInClosed } from '../os/pipeline/jd.ts';
import { addCountrySources } from '../os/pipeline/intake.ts';

const cfgWith = (patch: Partial<SearchConfig> & { preferences?: SearchConfig['preferences'] }): SearchConfig => ({ ...defaultSearch(), ...patch });
const job = (over: object = {}) => ({ source: 'test', company: 'Example Co', title: 'Engineer', url: 'https://example.test/j', ...over }) as any;

describe('defaults assume nothing about the candidate', () => {
  const d = defaultSearch();
  it('start with no country, currency, level, locations or queries', () => {
    expect(d.preferences).toMatchObject({ country: '', currency: '', seniority: '', locale: '' });
    expect(d.preferences).not.toHaveProperty('usdToInr');
    expect([d.queries, d.locations, d.sources.jobspy.locations, d.sources.apis.places]).toEqual([[], [], [], []]);
    expect(d.sources.jobspy.country).toBe('');
  });
  it('start with no single-country boards', () => {
    expect(d.sources.jobspy.sites).not.toContain('naukri');
    expect(d.sources.startups.boards).not.toContain('cutshort');
    expect(d.sources.gmailAlerts.senders).toEqual([]);
  });
  it('leave scheduled and external features off', () => {
    expect([d.fastlane.enabled, d.inbox.enabled, d.calendar?.enabled, d.desk?.lan, d.sources.gmailAlerts.enabled, d.engine.autoEvaluate]).toEqual([false, false, false, false, false, false]);
    expect(d.automation.tailor).toBe('manual');
  });
  it('route no role to a provider other than Claude, and menial roles to the cheap model', () => {
    for (const r of Object.values(d.agents.routes).filter((x) => typeof x === 'object')) expect(Object.keys(r)).toEqual(['model']);
    for (const role of ['triage', 'scout:web', 'scout:gmail', 'inbox:scan', 'calendar:scan', 'cv-review', 'jd:firecrawl']) expect(d.agents.routes[role].model).toBe('haiku');
  });
});

describe('preference rules', () => {
  it('are empty when the profile states nothing', () => {
    expect(preferenceRules(cfgWith({}))).toBe('');
  });
  it('never mention a currency, country or level the profile does not state', () => {
    const text = preferenceRules(cfgWith({ remote: { accept: true, only: true }, preferences: { minAnnualSalary: 50000, experience: '2-4' } }));
    expect(text).not.toMatch(/INR|LPA|India|₹|Senior|Staff/);
    expect(text).toContain("the candidate's country");
    expect(text).not.toContain('Pay floor'); // a floor without a currency cannot be applied
  });
  it("use the profile's own currency, locale, country and level", () => {
    const text = preferenceRules(cfgWith({ remote: { accept: true, only: true }, preferences: { country: 'Germany', currency: 'EUR', locale: 'de-DE', minAnnualSalary: 60000, seniority: 'mid-level', experience: '3-6' } }));
    expect(text).toContain('living in Germany');
    expect(text).toMatch(/60\.000\s?€ a year/);
    expect(text).toContain('mid-level');
    expect(text).toContain('do not convert or estimate');
  });
});

describe('roles the desk never shows', () => {
  const cfg = cfgWith({});
  it('drops anything from BeBee, by source name or link host', () => {
    expect(prefilter(job({ source: 'jsearch:bebee' }), cfg)).toMatch(/BeBee/);
    expect(prefilter(job({ applyUrl: 'https://us.bebee.com/job/123' }), cfg)).toMatch(/BeBee/);
    expect(prefilter(job({ url: 'https://jobs.beebee.com/x' }), cfg)).toMatch(/BeBee/);
    expect(prefilter(job({ url: 'https://example.test/jobs/bebee-engineer' }), cfg)).toBeNull();
    expect(prefilter(job({ source: 'jsearch:linkedin' }), cfg)).toBeNull();
  });
  it('reads the closed banner on a LinkedIn posting page', () => {
    expect(isLinkedInClosed('<figcaption>No longer accepting applications</figcaption>')).toBe(true);
    expect(isLinkedInClosed('<div class="show-more-less-html__markup">Build APIs</div>')).toBe(false);
  });
});

describe('pay floor', () => {
  const cfg = cfgWith({ preferences: { currency: 'EUR', minAnnualSalary: 60000 } });
  it("compares only figures in the candidate's own currency", () => {
    expect(comparablePay(50000, 'EUR', cfg)).toBe(50000);
    expect(comparablePay(50000, 'USD', cfg)).toBeNull();
    expect(comparablePay(50000, undefined, cfg)).toBeNull();
    expect(comparablePay(50000, 'EUR', cfgWith({}))).toBeNull();
  });
  it('filters a role only when its stated range, in that currency, tops out below the floor', () => {
    expect(prefilter(job({ salaryMax: 50000, currency: 'EUR' }), cfg)).toMatch(/^pay:/);
    expect(prefilter(job({ salaryMax: 70000, currency: 'EUR' }), cfg)).toBeNull();
    expect(prefilter(job({ salaryMax: 50000, currency: 'USD' }), cfg)).toBeNull();
    expect(prefilter(job({ salaryMax: 50000 }), cfg)).toBeNull();
  });
});

describe('countries and money', () => {
  it('reads country names and codes, and refuses what is not a country', () => {
    expect([countryCode('India'), countryCode('in'), countryCode('United States'), countryCode('USA'), countryCode('UK'), countryCode('Germany')]).toEqual(['IN', 'IN', 'US', 'US', 'GB', 'DE']);
    expect([countryCode(''), countryCode(undefined), countryCode('Narnia')]).toEqual([null, null, null]);
    expect(countryName('de')).toBe('Germany');
  });
  it('spells out country codes in board locations', () => {
    expect(expandCountryCodes('US / IN / SG / Remote')).toBe('United States / India / Singapore / Remote');
  });
  it('formats money without guessing a currency', () => {
    expect(money(1200000, 'INR', 'en-IN')).toBe('₹12,00,000');
    expect(money(90000, 'USD', 'en-US')).toBe('$90,000');
    expect(money(90000, '', 'en-US')).toBe('90,000');
    expect([sameCurrency('eur', 'EUR'), sameCurrency('EUR', ''), sameCurrency(undefined, undefined)]).toEqual([true, false, false]);
  });
  it('knows which countries Adzuna covers', () => {
    expect(ADZUNA.IN).toBe('INR');
    expect(ADZUNA.JP).toBeUndefined();
  });
});

describe('what the desk asks for', () => {
  it('lists every blank fact, and nothing once they are filled', () => {
    expect(profileGaps(cfgWith({})).map((g) => g.key)).toEqual(['country', 'currency', 'seniority', 'queries']);
    expect(profileGaps(cfgWith({ queries: ['nurse'], preferences: { country: 'Canada', currency: 'CAD', seniority: 'senior' } }))).toEqual([]);
  });
  it('adds single-country boards only for a candidate in that country', () => {
    saveSearch((c) => { c.preferences = { ...c.preferences, country: 'Canada' }; });
    addCountrySources();
    expect(loadSearch().sources.jobspy.sites).not.toContain('naukri');
    saveSearch((c) => { c.preferences = { ...c.preferences, country: 'India' }; });
    addCountrySources();
    addCountrySources(); // twice: no duplicates
    const s = loadSearch().sources;
    expect(s.jobspy.sites.filter((x) => x === 'naukri')).toHaveLength(1);
    expect(s.startups.boards).toEqual(expect.arrayContaining(['cutshort', 'instahyre']));
    expect(s.gmailAlerts.senders).toContain('naukri.com');
  });
});

describe('no hard-coded candidate assumptions in the app', () => {
  // Country-conditional data (the board table, platform names, the dedupe suffix list) is allowed; assumptions are not.
  const ALLOWED: Record<string, RegExp> = {
    'os/locale.ts': /./,
    'os/server.ts': /name: '|how: '/,                // the platform catalogue names boards
    'os/pipeline/ingest.ts': /\|hq\|india\)/,         // company-name suffixes, part of the stored dedupe key
    'os/sources/ats.ts': /\|labs\|india\)/,
    'os/sources/startups.ts': /₹|INR/,                // parses currency symbols a posting prints
    'os/pipeline/inbox.ts': /HackerRank|Mettl/,
  };
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'os', 'desk/src', 'playbook', '.claude/skills', '.claude/agents'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => /\.(ts|tsx|py|md)$/.test(f));
  it('has no INR, LPA, India, en-IN, SDE-1 or new-grad literal outside those tables', () => {
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
        if (/\bINR\b|\bLPA\b|\bIndian?\b|en-IN|₹|SDE-1|new[- ]grad|Bengaluru|Bangalore/i.test(line) && !(ALLOWED[f]?.test(line))) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
