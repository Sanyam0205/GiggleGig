// Country, currency and money formatting, always taken from the active profile (`preferences` in config/search.json).
// Nothing here assumes a country: an unknown country or currency stays unknown and the caller skips what needs it.

const REGIONS = new Intl.DisplayNames(['en'], { type: 'region' });
const isRegion = (code: string) => { try { return REGIONS.of(code) !== code; } catch { return false; } };

// Names people write that Intl does not use as the display name.
const ALIASES: Record<string, string> = { usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', america: 'US', uk: 'GB', 'u.k.': 'GB', britain: 'GB', england: 'GB', uae: 'AE', korea: 'KR', russia: 'RU', holland: 'NL' };

let byName: Map<string, string> | null = null;
function names(): Map<string, string> {
  if (byName) return byName;
  byName = new Map();
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b);
    if (isRegion(code)) byName.set(REGIONS.of(code)!.toLowerCase(), code);
  }
  return byName;
}

/** "India", "in", "IN" → "IN". Null when the text is not a country we can name. */
export function countryCode(country?: string | null): string | null {
  const t = (country ?? '').trim();
  if (!t) return null;
  if (ALIASES[t.toLowerCase()]) return ALIASES[t.toLowerCase()];
  if (/^[A-Za-z]{2}$/.test(t) && isRegion(t.toUpperCase())) return t.toUpperCase();
  return names().get(t.toLowerCase()) ?? null;
}

/** "IN" → "India". Returns the input when it is not a country code. */
export function countryName(code?: string | null): string {
  const t = (code ?? '').trim();
  return /^[A-Za-z]{2}$/.test(t) && isRegion(t.toUpperCase()) ? REGIONS.of(t.toUpperCase())! : t;
}

/** Job boards abbreviate countries ("US / IN / SG / Remote"). Spell them out so they match the candidate's locations. */
export function expandCountryCodes(location: string): string {
  return location.replace(/\b[A-Z]{2}\b/g, (code) => (isRegion(code) ? REGIONS.of(code)! : code));
}

/** Money as a person in that locale writes it. Without a currency it is a plain number: we never guess one. */
export function money(amount: number, currency?: string | null, locale?: string | null): string {
  const cur = (currency ?? '').trim().toUpperCase();
  try {
    return new Intl.NumberFormat(locale || undefined, cur ? { style: 'currency', currency: cur, maximumFractionDigits: 0 } : { maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${cur} ${Math.round(amount)}`.trim();
  }
}

/** A posted figure only compares with the candidate's floor when both are in the same, known currency. */
export function sameCurrency(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b) && a!.trim().toUpperCase() === b!.trim().toUpperCase();
}

// Adzuna has one endpoint per country it covers, each paying in that country's currency.
export const ADZUNA: Record<string, string> = {
  AT: 'EUR', AU: 'AUD', BE: 'EUR', BR: 'BRL', CA: 'CAD', CH: 'CHF', DE: 'EUR', ES: 'EUR', FR: 'EUR', GB: 'GBP',
  IN: 'INR', IT: 'EUR', MX: 'MXN', NL: 'EUR', NZ: 'NZD', PL: 'PLN', SG: 'SGD', US: 'USD', ZA: 'ZAR',
};

/**
 * Boards that only make sense in one country. A new candidate gets the ones for their country added to the neutral
 * defaults at intake; nothing here is used unless `preferences.country` names that country.
 */
export const COUNTRY_SOURCES: Record<string, { jobspySites: string[]; boards: string[]; firecrawlPlatforms: string[]; alertSenders: string[] }> = {
  IN: {
    jobspySites: ['naukri'],
    boards: ['cutshort', 'instahyre'],
    firecrawlPlatforms: ['Naukri', 'Instahyre', 'Foundit', 'Hirist', 'Cutshort', 'Uplers'],
    alertSenders: ['naukri.com', 'instahyre.com', 'cutshort.io', 'hirist.tech', 'foundit.in', 'weekday.works'],
  },
};

/** Job-alert senders every candidate may have, wherever they live. */
export const ALERT_SENDERS = ['wellfound.com', 'angel.co', 'jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'otta.com',
  'welcometothejungle.com', 'indeed.com', 'glassdoor.com', 'ycombinator.com', 'hired.com'];
