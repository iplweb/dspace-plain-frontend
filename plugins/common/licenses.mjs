// The licence of an item chosen from a list (item editing, the submission
// form): one choice sets dc.rights (the licence's name) and dc.rights.uri
// (its address) together. The list comes from LICENSES_FILE (a JSON file,
// README "Licence list"), else the default below. An item's licence is
// recognised by its address (http/https, "www.", a trailing slash, the
// "legalcode" and "deed.<lang>" pages of Creative Commons all count as the
// same address), else by its name; a value not on the list is shown as
// "Other: …" and kept as it is.

import { readFileSync } from 'node:fs';

import { html, raw } from '../../src/core/html.mjs';

export const NAME_FIELD = 'dc.rights';
export const URI_FIELD = 'dc.rights.uri';

/** Option values besides the entries' ids. */
export const NONE = '';
export const OTHER = '!other';

const cc = (code, version, pl, en, jurisdiction = '') => ({
  id: `cc-${code}-${version}${jurisdiction ? `-${jurisdiction}` : ''}`,
  name: `CC ${code.toUpperCase()} ${version}${jurisdiction ? ` ${jurisdiction.toUpperCase()}` : ''}`,
  uri: `https://creativecommons.org/licenses/${code}/${version}/${jurisdiction ? `${jurisdiction}/` : ''}`,
  label: { pl, en },
});

export const DEFAULT_LICENSES = [
  cc('by', '4.0', 'Uznanie autorstwa', 'Attribution'),
  cc('by-sa', '4.0', 'Uznanie autorstwa – Na tych samych warunkach', 'Attribution-ShareAlike'),
  cc('by-nc', '4.0', 'Uznanie autorstwa – Użycie niekomercyjne', 'Attribution-NonCommercial'),
  cc('by-nc-sa', '4.0', 'Uznanie autorstwa – Użycie niekomercyjne – Na tych samych warunkach', 'Attribution-NonCommercial-ShareAlike'),
  cc('by-nd', '4.0', 'Uznanie autorstwa – Bez utworów zależnych', 'Attribution-NoDerivatives'),
  cc('by-nc-nd', '4.0', 'Uznanie autorstwa – Użycie niekomercyjne – Bez utworów zależnych', 'Attribution-NonCommercial-NoDerivatives'),
  cc('by-nc-nd', '3.0', 'Uznanie autorstwa – Użycie niekomercyjne – Bez utworów zależnych 3.0 Polska', 'Attribution-NonCommercial-NoDerivs 3.0 Poland', 'pl'),
  {
    id: 'cc0-1.0',
    name: 'CC0 1.0',
    uri: 'https://creativecommons.org/publicdomain/zero/1.0/',
    label: { pl: 'Przekazanie do domeny publicznej', en: 'Public Domain Dedication' },
  },
  {
    id: 'in-copyright',
    name: { pl: 'Wszelkie prawa zastrzeżone', en: 'All rights reserved' },
    uri: 'http://rightsstatements.org/vocab/InC/1.0/',
    label: { pl: 'Wszelkie prawa zastrzeżone', en: 'All rights reserved' },
  },
];

const messages = {
  en: {
    'license.label': 'Licence',
    'license.none': '— no licence —',
    'license.other': 'Other: {value}',
    'license.hint': 'One choice sets both fields: {name} (the name) and {uri} (the address).',
    'license.hint.raw': 'The fields themselves are in the table below, for advanced changes; a licence chosen here wins over changes made to them there.',
    'license.current': 'Stored now:',
  },
  pl: {
    'license.label': 'Licencja',
    'license.none': '— brak licencji —',
    'license.other': 'Inna: {value}',
    'license.hint': 'Jeden wybór ustawia oba pola: {name} (nazwę) i {uri} (adres).',
    'license.hint.raw': 'Same pola są w tabeli niżej, do zmian zaawansowanych; licencja wybrana tutaj ma pierwszeństwo przed zmianami wpisanymi tam.',
    'license.current': 'Zapisane teraz:',
  },
};

export function useLicenseMessages(app) {
  app.messages(messages);
}

const text = (v) => String(v ?? '').trim();

/** A list entry as given (name and label a string or { lang: text }), checked. */
function checkEntry(e, i) {
  const where = `entry ${i + 1}`;
  if (!e || typeof e !== 'object') {
    throw new Error(`${where}: not an object`);
  }
  const strings = (v) => (typeof v === 'string' ? text(v) : v && typeof v === 'object'
    && Object.values(v).every((s) => typeof s === 'string') && Object.keys(v).length ? v : null);
  const name = strings(e.name);
  if (!name) {
    throw new Error(`${where}: "name" must be a text or { "<lang>": text }`);
  }
  if (e.uri !== undefined && e.uri !== null && e.uri !== '' && !/^https?:\/\/\S+$/.test(e.uri)) {
    throw new Error(`${where}: "uri" must be an http(s) address`);
  }
  const label = e.label === undefined ? null : strings(e.label);
  if (e.label !== undefined && !label) {
    throw new Error(`${where}: "label" must be a text or { "<lang>": text }`);
  }
  const id = text(e.id) || (typeof name === 'string' ? name : Object.values(name)[0]).toLowerCase().replace(/[^a-z0-9.]+/g, '-');
  if (id === OTHER) {
    throw new Error(`${where}: the id "${OTHER}" is reserved`);
  }
  return { id, name, uri: text(e.uri) || null, label };
}

/** Checks a licence list (an array of entries); throws with what is wrong. */
export function parseLicenses(list) {
  if (!Array.isArray(list)) {
    throw new Error('the list must be a JSON array');
  }
  const out = list.map(checkEntry);
  const ids = new Set();
  for (const e of out) {
    if (ids.has(e.id)) {
      throw new Error(`the id "${e.id}" appears twice`);
    }
    ids.add(e.id);
  }
  return out;
}

/**
 * The list for the configuration: LICENSES_FILE (a JSON array), else the
 * default. A file that cannot be read or is not a valid list stops the
 * server at start, as a wrong setting should not pass unnoticed.
 */
export function licensesFromEnv(env, read = (path) => readFileSync(path, 'utf8')) {
  const path = text(env.LICENSES_FILE);
  if (!path) {
    return parseLicenses(DEFAULT_LICENSES);
  }
  let list;
  try {
    list = JSON.parse(read(path));
  } catch (error) {
    throw new Error(`LICENSES_FILE ${path}: ${error.message}`, { cause: error });
  }
  try {
    return parseLicenses(list);
  } catch (error) {
    throw new Error(`LICENSES_FILE ${path}: ${error.message}`, { cause: error });
  }
}

/** A text in the given language (a string, or { lang: text }), else the first one. */
export function localized(value, lang) {
  if (typeof value === 'string' || !value) {
    return value ?? '';
  }
  return value[lang] ?? Object.values(value)[0] ?? '';
}

/** Every variant of an entry's name, for recognising a stored value. */
function names(entry) {
  return typeof entry.name === 'string' ? [entry.name] : Object.values(entry.name);
}

/**
 * The same address written in another way: scheme, "www.", case of the host,
 * a trailing slash, the Creative Commons "legalcode" / "deed.<lang>" pages.
 */
export function normalizeUri(uri) {
  const s = text(uri);
  if (!s) {
    return '';
  }
  let url;
  try {
    url = new URL(s);
  } catch (error) {
    if (error instanceof TypeError) {
      return s.toLowerCase(); // not an address: compared as text
    }
    throw error;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let path = url.pathname.replace(/\/+$/, '');
  if (host === 'creativecommons.org') {
    path = path.replace(/\/(legalcode|deed)(\.[a-z-]+)?$/i, '').toLowerCase();
  }
  return `${host}${path}`;
}

const normalizeName = (name) => text(name).replace(/\s+/g, ' ').toLowerCase();
const named = (entry, name) => names(entry).some((n) => normalizeName(n) === normalizeName(name));

/**
 * What the stored values are, against the list:
 *   { kind: 'none' }                       no name and no address
 *   { kind: 'entry', entry }               a list entry (by address, else by name)
 *   { kind: 'other', name, uri }           anything else, or more than one value
 * names / uris: the stored values (texts) of dc.rights / dc.rights.uri.
 */
export function recognize(list, nameValues, uriValues) {
  const ns = nameValues.map(text).filter(Boolean);
  const us = uriValues.map(text).filter(Boolean);
  if (!ns.length && !us.length) {
    return { kind: 'none' };
  }
  const other = { kind: 'other', name: ns.join('; '), uri: us.join('; ') };
  if (ns.length > 1 || us.length > 1) {
    return other;
  }
  const [name] = ns;
  const [uri] = us;
  if (uri) {
    const wanted = normalizeUri(uri);
    const entry = list.find((e) => e.uri && normalizeUri(e.uri) === wanted);
    // the address decides, unless the name is another entry's: then they disagree
    const contradicted = name && list.some((e) => e !== entry && named(e, name));
    return entry && !contradicted ? { kind: 'entry', entry } : other;
  }
  const entry = list.find((e) => named(e, name));
  return entry ? { kind: 'entry', entry } : other;
}

/** What one entry stores: { name, uri } (the name in the repository's first language). */
export function storedValues(entry, lang) {
  return { name: localized(entry.name, lang), uri: entry.uri };
}

/** The option value of a recognised licence. */
export function optionValue(found) {
  if (found.kind === 'entry') {
    return found.entry.id;
  }
  return found.kind === 'other' ? OTHER : NONE;
}

/** The text of an entry in the list: "CC BY 4.0 — Attribution", or the label alone when it is the name. */
export function entryText(entry, lang) {
  const name = localized(entry.name, lang);
  const label = localized(entry.label, lang);
  return label && label !== name ? `${name} — ${label}` : name;
}

/**
 * The <select> of the licences. found: recognise()'s result for the stored
 * values. attrs: { name, id, required, disabled, describedby }.
 */
export function licenseSelect(ctx, list, found, {
  name, id, required = false, disabled = false, describedby = '',
}) {
  const current = optionValue(found);
  const other = found.kind === 'other'
    ? ctx.t('license.other', { value: [found.name, found.uri && `(${found.uri})`].filter(Boolean).join(' ') })
    : '';
  const sel = (v) => (v === current ? raw(' selected') : '');
  return html`<select name="${name}" id="${id}"${required ? raw(' required') : ''}${disabled ? raw(' disabled') : ''}${describedby ? html` aria-describedby="${describedby}"` : ''}>
<option value="${NONE}"${sel(NONE)}>${ctx.t('license.none')}</option>
${found.kind === 'other' ? html`<option value="${OTHER}" selected>${other}</option>` : ''}
${list.map((e) => html`<option value="${e.id}"${sel(e.id)}>${entryText(e, ctx.lang)}</option>`)}
</select>`;
}

/**
 * The values the posted choice stands for: { name, uri } (null for none),
 * or null when it means "keep what is stored" (OTHER, or an id not on the list).
 */
export function chosenValues(list, choice, lang) {
  if (choice === NONE) {
    return { name: null, uri: null };
  }
  const entry = list.find((e) => e.id === choice);
  return entry ? storedValues(entry, lang) : null;
}
