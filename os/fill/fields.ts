// What an application-form field asks for, and what the active profile can answer. Pure functions, no browser.
// Sensitive questions are never answered by the app, whatever the profile says: the user answers them in the form.

export type ProfileKey = 'firstName' | 'lastName' | 'fullName' | 'email' | 'phone' | 'city' | 'country' | 'location' | 'linkedin' | 'website' | 'github';

export interface FieldInfo { label: string; name?: string; id?: string; type?: string; autocomplete?: string; automationId?: string; tag?: string }
export type FieldKind = { kind: 'profile'; key: ProfileKey } | { kind: 'resume' } | { kind: 'sensitive'; reason: string } | { kind: 'unknown' };

// Checked first: anything that matches one of these is left for the user, even when the profile has an answer.
const SENSITIVE: [RegExp, string][] = [
  [/authori[sz]ed to work|work authori[sz]ation|right to work|eligible to work|legally (?:able|permitted)/i, 'work authorization'],
  [/visa|sponsor/i, 'visa or sponsorship'],
  [/salary|compensation|pay expectation|expected (?:pay|ctc|package)|\bctc\b|desired (?:pay|salary)|\brate\b/i, 'salary expectation'],
  [/notice period|start date|available to start|earliest start/i, 'notice period or start date'],
  [/relocat/i, 'relocation'],
  [/gender|pronoun|\bsex\b|\brace\b|ethnic|hispanic|latino|veteran|military|sexual orientation|lgbt|transgender|demographic|\beeo\b|equal opportunity/i, 'equal-opportunity / demographic question'],
  [/disabilit|accommodation|impairment/i, 'disability or accommodation'],
  [/criminal|convict|felony|offen[cs]e|background check/i, 'criminal history'],
  [/date of birth|birth ?date|\bdob\b|\bage\b/i, 'date of birth or age'],
  [/nationality|citizenship|passport|social security|\bssn\b|national insurance|tax (?:id|number)|national id/i, 'citizenship or national ID'],
  [/password|passcode|security question|maiden name/i, 'credentials or security question'],
  [/signature|i (?:certify|agree|attest|acknowledge)|consent|terms and conditions|privacy (?:policy|notice)/i, 'a declaration only you can make'],
  [/how did you hear|referr(?:ed|al) by|referral code/i, 'how you heard about the role'],
];

const PROFILE: [RegExp, ProfileKey][] = [
  [/first ?name|given name|legalnamesection firstname/i, 'firstName'],
  [/last ?name|family name|surname|legalnamesection lastname/i, 'lastName'],
  [/full name|your name|^name\b/i, 'fullName'],
  [/e-?mail/i, 'email'],
  [/phone|mobile|telephone|\bcell\b/i, 'phone'],
  [/linkedin/i, 'linkedin'],
  [/github/i, 'github'],
  [/website|portfolio|personal (?:site|url)|\bblog\b/i, 'website'],
  [/\bcity\b|\btown\b/i, 'city'],
  [/\bcountry\b/i, 'country'],
  [/^location$|current location|where are you (?:based|located)|\baddress\b/i, 'location'],
];

const AUTOCOMPLETE: Record<string, ProfileKey> = {
  'given-name': 'firstName', 'family-name': 'lastName', name: 'fullName', email: 'email', tel: 'phone', 'tel-national': 'phone',
  'address-level2': 'city', 'country-name': 'country', country: 'country', url: 'website',
};

/** What a field asks for. Its visible label decides first; its name, id and automation id are hints. */
export function classifyField(f: FieldInfo): FieldKind {
  const all = [f.label, f.name, f.id, f.automationId].filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
  for (const [re, reason] of SENSITIVE) if (re.test(all)) return { kind: 'sensitive', reason };
  if (f.type === 'password') return { kind: 'sensitive', reason: 'credentials or security question' };
  if (f.type === 'file') return /cover|letter|transcript|photo|certificate/i.test(all) ? { kind: 'unknown' } : { kind: 'resume' };
  const auto = f.autocomplete && AUTOCOMPLETE[f.autocomplete.toLowerCase()];
  if (auto) return { kind: 'profile', key: auto };
  if (f.type === 'email') return { kind: 'profile', key: 'email' };
  if (f.type === 'tel') return { kind: 'profile', key: 'phone' };
  const label = f.label.trim();
  for (const [re, key] of PROFILE) if (re.test(label)) return { kind: 'profile', key };
  const hints = [f.name, f.id, f.automationId].filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
  for (const [re, key] of PROFILE) if (hints && re.test(hints)) return { kind: 'profile', key };
  return { kind: 'unknown' };
}

/** The answers the active profile gives. A key the profile leaves blank is simply absent: nothing is guessed. */
export function profileValues(profile: any): Partial<Record<ProfileKey, string>> {
  const c = profile?.candidate ?? {};
  const loc = profile?.location ?? {};
  const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const url = (v: unknown) => { const s = clean(v); return s && !/^https?:\/\//i.test(s) ? `https://${s}` : s; };
  const full = clean(c.full_name);
  const parts = full.split(/\s+/).filter(Boolean);
  const out: Partial<Record<ProfileKey, string>> = {
    fullName: full,
    firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '',
    lastName: parts.length > 1 ? parts.at(-1)! : '',
    email: clean(c.email),
    phone: clean(c.phone),
    city: clean(loc.city),
    country: clean(loc.country),
    location: clean(c.location) || [clean(loc.city), clean(loc.country)].filter(Boolean).join(', '),
    linkedin: url(c.linkedin),
    website: url(c.portfolio_url),
    github: url(c.github),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as Partial<Record<ProfileKey, string>>;
}

/** Page states where the app must stop and hand over. */
export function stopReason(text: string, signals: { captcha: boolean; password: boolean; otp: boolean; submitButton: boolean }): string | null {
  if (signals.captcha || /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|security check/i.test(text)) return 'captcha';
  if (/account (?:already )?exists|already (?:have an account|registered)|email (?:is )?already (?:in use|registered)/i.test(text)) return 'duplicate-account';
  if (/session (?:has )?(?:expired|timed out)|you have been (?:signed|logged) out|please sign in again/i.test(text)) return 'session-expired';
  if (/no longer (?:available|accepting)|position (?:has been )?(?:filled|closed)|job (?:is )?(?:closed|not found)|page not found/i.test(text)) return 'form-changed';
  if (signals.otp) return 'one-time-code';
  if (signals.password) return 'sign-in';
  if (signals.submitButton || /review (?:your application|and submit)|review application|before you submit/i.test(text)) return 'review-page';
  return null;
}

/** Stops after which the app does nothing more on this run (it never retries). The others wait for the user's next page. */
export const FINAL_STOPS = new Set(['captcha', 'duplicate-account', 'session-expired', 'form-changed']);

export const STOP_MESSAGE: Record<string, string> = {
  'captcha': 'The page asks to prove you are human. Solve it yourself in the open window; the app never bypasses it and has stopped.',
  'duplicate-account': 'The site says an account already exists. Sign in yourself; the app stopped and will not retry.',
  'session-expired': 'The session expired. Sign in again yourself; the app stopped and will not retry.',
  'form-changed': 'The posting looks closed or the form changed. The app stopped; check the page yourself.',
  'one-time-code': 'The site asks for a one-time code. Enter it yourself in the open window.',
  'sign-in': 'The site asks you to sign in. Sign in yourself in the open window; the app never sees or stores passwords. It fills the next page you open.',
  'review-page': 'This is the review or submit page. Check everything and submit it yourself; the app never submits.',
};
