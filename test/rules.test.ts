import { describe, expect, it } from 'vitest';
import { defaultSearch, type SearchConfig } from '../os/config.ts';
import { blockedSite, unfit, workMode, yearsRequired } from '../os/pipeline/rules.ts';
import { prefilter } from '../os/pipeline/ingest.ts';

const cfg: SearchConfig = { ...defaultSearch(), titleInclude: ['engineer', 'developer'], titleExclude: ['java', '.net', 'c++', 'II'], locations: ['Canada', 'Toronto', 'Remote'], remote: { accept: true, only: true },
  fit: { maxYears: 2, officeLocations: ['Ottawa', 'Gatineau'] }, blockedSites: ['linkedin.com', 'indeed.com'], preferences: { country: 'Canada' } };
const post = (p: object) => ({ title: 'Backend Engineer', location: 'Remote', description: '', ...p });

describe('years asked', () => {
  it.each([
    ['Experience: 0-2 years', 0], ['3+ years of experience with Python', 3], ['2-5 years experience', 2], ['Minimum five years of professional experience', 5],
    ['1+ years building APIs. 4+ years of software engineering experience', 4], ['2 to 4 yrs exp in Node', 2],
    ['We have 20 years of history in software', null], ['founded 12 years ago', null], ['Python. 5 years of experience preferred', null], ['No number here', null],
    ['Our team has shipped software for the past 10 years', null], ['4 year degree in software engineering', null],
  ])('%s → %s', (text, n) => expect(yearsRequired(text)).toBe(n));
});

describe('where the work happens', () => {
  it('believes the board first, then the text', () => {
    expect(workMode(post({ workMode: 'hybrid' }))).toBe('hybrid');
    expect(workMode(post({ location: 'Toronto', description: 'This is a fully remote role.' }))).toBe('remote');
    expect(workMode(post({ location: 'Toronto', description: 'You will work from our office 3 days a week in the office.' }))).toBe('onsite');
    expect(workMode(post({ location: 'Toronto', description: 'Hybrid role.' }))).toBe('hybrid');
    expect(workMode(post({ location: 'Toronto', description: 'We run a hybrid cloud platform.' }))).toBeNull();
  });
  it('a listing tagged remote whose posting describes an office is not remote', () => {
    expect(workMode(post({ location: 'Remote', description: 'Working from the office, five days.' }))).toBe('onsite');
  });
});

describe('hard rules', () => {
  it('drops too senior, office, undecided and other-country roles', () => {
    expect(unfit(post({ expMin: 3 }), cfg)).toMatch(/asks 3\+ years/);
    expect(unfit(post({ location: 'Toronto', description: 'On-site role' }), cfg)).toMatch(/office/);
    expect(unfit(post({ location: 'Toronto', description: 'Build APIs.' }), cfg)).toMatch(/never says remote/);
    expect(unfit(post({ description: 'You must be based in the United States.' }), cfg)).toMatch(/country/);
    expect(unfit(post({ description: 'Must be located in Canada. 1-2 years experience.' }), cfg)).toBeNull();
  });
  it('accepts office work in the cities the candidate named, and does not judge a snippet as a full posting', () => {
    expect(unfit(post({ location: 'Ottawa', description: 'On-site role' }), cfg)).toBeNull();
    expect(unfit(post({ location: 'Toronto', description: 'Build APIs.' }), cfg, false)).toBeNull();
  });
  it('is off until the candidate sets it', () => {
    expect(prefilter({ source: 'x', company: 'A', title: 'Engineer', location: 'Canada', expMin: 9, url: 'https://a.test/1' }, { ...cfg, fit: undefined, remote: { accept: true } })).toBeNull();
  });
});

describe('excluded sites and titles', () => {
  it('matches a site on any subdomain or country address, never a lookalike', () => {
    expect(blockedSite(['https://in.linkedin.com/jobs/view/1'], cfg.blockedSites)).toBe('linkedin.com');
    expect(blockedSite(['https://www.indeed.co.uk/viewjob?jk=1'], cfg.blockedSites)).toBe('indeed.com');
    expect(blockedSite(['https://notlinkedin.com/x', 'https://jobs.lever.co/linkedin'], cfg.blockedSites)).toBeNull();
  });
  it('filters whatever source the link came through', () => {
    expect(prefilter({ source: 'accel', company: 'A', title: 'Engineer', location: 'Remote', url: 'https://ca.linkedin.com/jobs/view/1' }, cfg)).toBe('excluded site: linkedin.com');
  });
  it('title words with punctuation work, and Java does not catch JavaScript', () => {
    const t = (title: string) => prefilter({ source: 'x', company: 'A', title, location: 'Remote', url: 'https://a.test/1' }, cfg);
    expect(t('.NET Developer')).toMatch(/excluded/); expect(t('C++ Engineer')).toMatch(/excluded/); expect(t('Java Developer')).toMatch(/excluded/); expect(t('Engineer II')).toMatch(/excluded/);
    expect(t('JavaScript Developer')).toBeNull();
  });
});
