// The labels DSpace puts in its usage reports, in the page's language.
//
//  - TotalVisitsPerMonth: DSpace formats months with the backend JVM's default
//    locale ("MMMM yyyy": "June 2026"; SolrLoggerServiceImpl), whatever the
//    visitor reads. monthOf() reads such a label back (English or the other
//    languages Intl knows), monthLabel() writes it in the page's language.
//  - TopCountries: DSpace names countries in its default.locale ("Polska",
//    "Poland") and its id, meant to be the ISO code, is often null (it looks
//    the name up in the JVM's locale). countryCode() takes the code from the
//    id or from the name in any of the languages below; countryName() gives
//    the name in the page's language (Intl.DisplayNames).
//
// Anything that cannot be read back is shown as DSpace sent it.

// languages DSpace's labels may come in: the UI languages of dspace-angular
const LABEL_LOCALES = ['en', 'pl', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'cs', 'sk', 'uk', 'ru', 'hu', 'fi', 'sv',
  'nb', 'da', 'el', 'tr', 'lv', 'lt', 'et', 'ca', 'eu', 'gl', 'ar', 'hi', 'kk', 'bn', 'ja', 'zh', 'vi', 'ko', 'sr', 'hr',
  'sl', 'ro', 'bg', 'ga', 'cy', 'is', 'mr', 'ta', 'te', 'ur', 'fa', 'he', 'id', 'ms', 'th', 'sw'];

const fold = (s) => s.normalize('NFC').toLocaleLowerCase('en').replace(/[\s.]+/g, ' ').trim();

let months = null; // folded month name -> month number (1-12)
function monthNames() {
  if (months) {
    return months;
  }
  months = new Map();
  for (const locale of LABEL_LOCALES) {
    for (let m = 0; m < 12; m++) {
      const day = new Date(Date.UTC(2001, m, 15));
      // standalone ("czerwiec"), in a date ("czerwca") and short ("cze") forms
      for (const opts of [{ month: 'long' }, { month: 'short' }, { day: 'numeric', month: 'long' }]) {
        for (const part of new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).formatToParts(day)) {
          if (part.type === 'month' && !/^\d+$/.test(part.value) && !months.has(fold(part.value))) {
            months.set(fold(part.value), m + 1);
          }
        }
      }
    }
  }
  return months;
}

/** "June 2026" (or "2026-06") -> { year: 2026, month: 6 }; null when it is not a month. */
export function monthOf(label) {
  const text = String(label ?? '').trim();
  let m = /^(\d{4})-(\d{2})$/.exec(text);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    return { year: Number(m[1]), month: Number(m[2]) };
  }
  m = /^(.+?)\s+(\d{4})$/u.exec(text);
  const month = m ? monthNames().get(fold(m[1])) : undefined;
  return month ? { year: Number(m[2]), month } : null;
}

/**
 * A month label of DSpace in the page's language: { text, iso } ("czerwiec
 * 2026", "2026-06"), or { text: label, iso: null } when it cannot be read.
 */
export function monthLabel(label, lang) {
  const month = monthOf(label);
  if (!month) {
    return { text: String(label ?? ''), iso: null };
  }
  const date = new Date(Date.UTC(month.year, month.month - 1, 1));
  return {
    text: new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
    iso: `${month.year}-${String(month.month).padStart(2, '0')}`,
  };
}

let countries = null; // folded country name (any language) -> ISO code
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// codes Intl names that are no countries of today (East Germany, Yugoslavia,
// the EU, the UN, "Unknown Region", ...): a name must not resolve to them
const NOT_COUNTRIES = new Set(['AC', 'AN', 'BU', 'CP', 'CS', 'DD', 'DG', 'EA', 'EU', 'EZ', 'FX', 'IC', 'NT', 'QO', 'SU', 'TA',
  'TP', 'UN', 'XA', 'XB', 'YD', 'YU', 'ZR', 'ZZ']);
// older English names Java gives with its COMPAT locale data
const ALIASES = {
  'czech republic': 'CZ', macedonia: 'MK', swaziland: 'SZ', burma: 'MM', 'cape verde': 'CV', 'ivory coast': 'CI',
  'east timor': 'TL', 'vatican': 'VA', 'holy see (vatican city state)': 'VA', 'turkey': 'TR',
};
/** Every two-letter code of a country (or territory) Intl names. */
export function regionCodes() {
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const out = [];
  for (const a of ALPHABET) {
    for (const b of ALPHABET) {
      if (!NOT_COUNTRIES.has(a + b) && names.of(a + b)) {
        out.push(a + b);
      }
    }
  }
  return out;
}

function countryNames() {
  if (countries) {
    return countries;
  }
  countries = new Map(Object.entries(ALIASES));
  const codes = regionCodes();
  for (const locale of LABEL_LOCALES) {
    for (const style of ['long', 'short']) {
      const names = new Intl.DisplayNames([locale], { type: 'region', style, fallback: 'none' });
      for (const code of codes) {
        const name = names.of(code);
        if (name && !countries.has(fold(name))) {
          countries.set(fold(name), code);
        }
      }
    }
  }
  return countries;
}

/** ISO 3166-1 alpha-2 code of a TopCountries point (its id, else its name), or null. */
export function countryCode(point) {
  const id = typeof point?.id === 'string' ? point.id.trim().toUpperCase() : '';
  if (/^[A-Z]{2}$/.test(id)) {
    return id;
  }
  return typeof point?.label === 'string' ? countryNames().get(fold(point.label)) ?? null : null;
}

const displayNames = new Map();
/** The country's name in the page's language ("Polska", "Poland"); null for an unknown code. */
export function countryName(code, lang) {
  if (!displayNames.has(lang)) {
    displayNames.set(lang, new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' }));
  }
  return code ? displayNames.get(lang).of(code) ?? null : null;
}

/** Whole numbers as the page's language writes them ("1 234", "1,234"). */
export function number(value, lang) {
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(value);
}
