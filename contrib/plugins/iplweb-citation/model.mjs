// dspace-iplweb citation export (docs/parity-iplweb.md I2; dspace-iplweb
// docs/citation.md): the logic without the page, a port of
// images/frontend/overlay/src/app/iplweb-citation/citation.model.ts (same
// formats, settings, metadata → CSL-JSON mapping and file names), so that the
// same item gives the same citation in both frontends. Keep it in step with
// that file; test/acts-citation.test.mjs compares outputs with fixtures made
// by dspace-iplweb's own code.
//
// An item's DSpace metadata becomes one CSL-JSON record; render.mjs turns it
// into a formatted reference (citation-js with the bundled CSL styles) or into
// a BibTeX / RIS / CSL-JSON file.

import { handleOf } from '../../../src/core/handles.mjs';
import { hierarchyLeaf } from '../../../src/core/hierarchy.mjs';

const TEXT = 'text/plain;charset=utf-8';

/**
 * Every format offered, in menu order. label: a proper name, or a message key
 * (starts with "iplweb."). kind: csl | bibtex | ris | csl-json. file: the CSL
 * style in assets/styles/.
 */
export const CITATION_STYLES = Object.freeze([
  { key: 'apa', label: 'APA 7', kind: 'csl', file: 'apa.csl', extension: 'txt', mime: TEXT },
  { key: 'mla', label: 'MLA 9', kind: 'csl', file: 'modern-language-association.csl', extension: 'txt', mime: TEXT },
  { key: 'chicago', label: 'iplweb.citation.style.chicago', kind: 'csl', file: 'chicago-author-date.csl', extension: 'txt', mime: TEXT },
  { key: 'harvard', label: 'iplweb.citation.style.harvard', kind: 'csl', file: 'harvard-cite-them-right.csl', extension: 'txt', mime: TEXT },
  { key: 'ieee', label: 'IEEE', kind: 'csl', file: 'ieee.csl', extension: 'txt', mime: TEXT },
  { key: 'vancouver', label: 'iplweb.citation.style.vancouver', kind: 'csl', file: 'nlm-citation-sequence.csl', extension: 'txt', mime: TEXT },
  { key: 'iso690', label: 'iplweb.citation.style.iso690', kind: 'csl', file: 'iso690-author-date-en.csl', extension: 'txt', mime: TEXT },
  { key: 'iso690-numeric', label: 'iplweb.citation.style.iso690-numeric', kind: 'csl', file: 'iso690-numeric-en.csl', extension: 'txt', mime: TEXT },
  { key: 'bibtex', label: 'BibTeX', kind: 'bibtex', extension: 'bib', mime: 'application/x-bibtex;charset=utf-8' },
  { key: 'ris', label: 'iplweb.citation.style.ris', kind: 'ris', extension: 'ris', mime: 'application/x-research-info-systems;charset=utf-8' },
  { key: 'csl-json', label: 'CSL-JSON', kind: 'csl-json', extension: 'json', mime: 'application/vnd.citationstyles.csl+json;charset=utf-8' },
].map((s) => Object.freeze(s)));

// ---------------------------------------------------------------- settings

export const CITATION_DEFAULTS = Object.freeze({ enabled: true, defaultStyle: 'apa', styles: '' });

function bool(value, fallback) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string' && /^(true|false)$/i.test(value.trim())) {
    return value.trim().toLowerCase() === 'true';
  }
  return fallback;
}

/** Splits a list of style names ("apa, mla ieee"), the YAML list form too. */
function styleKeys(value) {
  const parts = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(/[\s,;]+/) : [];
  return parts.map((p) => p.trim().toLowerCase()).filter(Boolean);
}

/**
 * citationExport.* of the configuration ({ citationExport: { enabled,
 * defaultStyle, styles } }). styles: the formats offered, in the given order
 * (unknown names are skipped; none: all formats); defaultStyle must be one of
 * them (otherwise the first one).
 * @returns {{enabled: boolean, styles: object[], defaultStyle: string}}
 */
export function citationSettings(config) {
  const raw = config?.citationExport ?? {};
  const keys = styleKeys(raw.styles);
  const chosen = [];
  for (const key of keys) {
    const style = CITATION_STYLES.find((s) => s.key === key);
    if (style && !chosen.includes(style)) {
      chosen.push(style);
    }
  }
  const styles = chosen.length ? chosen : [...CITATION_STYLES];
  const wanted = typeof raw.defaultStyle === 'string' ? raw.defaultStyle.trim().toLowerCase() : CITATION_DEFAULTS.defaultStyle;
  const defaultStyle = styles.some((s) => s.key === wanted) ? wanted : styles[0].key;
  return { enabled: bool(raw.enabled, CITATION_DEFAULTS.enabled), styles, defaultStyle };
}

/** The settings from DSPACE_CITATIONEXPORT_* (the names dspace-iplweb's .env uses). */
export function settingsFromEnv(env) {
  const citationExport = {};
  if (env.DSPACE_CITATIONEXPORT_ENABLED !== undefined) {
    citationExport.enabled = env.DSPACE_CITATIONEXPORT_ENABLED;
  }
  if (env.DSPACE_CITATIONEXPORT_DEFAULTSTYLE !== undefined) {
    citationExport.defaultStyle = env.DSPACE_CITATIONEXPORT_DEFAULTSTYLE;
  }
  if (env.DSPACE_CITATIONEXPORT_STYLES !== undefined) {
    citationExport.styles = env.DSPACE_CITATIONEXPORT_STYLES;
  }
  return citationSettings({ citationExport });
}

/** The format to show first: the visitor's choice if still offered, else the default. */
export function initialStyle(settings, saved) {
  return settings.styles.find((s) => s.key === saved)
    ?? settings.styles.find((s) => s.key === settings.defaultStyle)
    ?? settings.styles[0];
}

/** localStorage key of the visitor's last format (the same as dspace-iplweb's). */
export const STORAGE_KEY = 'dsIplwebCitationStyle';

/** CSL locale for the UI language: Polish terms for Polish, English otherwise. */
export function cslLocale(language) {
  return /^pl\b/i.test(language ?? '') ? 'pl-PL' : 'en-US';
}

/** Entity types that are not publications: no "Cite" button on their pages. */
const NOT_CITABLE = new Set(['person', 'orgunit', 'project', 'funding', 'journal', 'journalvolume', 'journalissue']);

/** Whether an item of this entity type (dspace.entity.type, none for plain items) can be cited. */
export function isCitable(entityType) {
  return !NOT_CITABLE.has((entityType ?? '').trim().toLowerCase());
}

// ------------------------------------------------------- metadata → CSL-JSON

/** Field lists, first match wins (DSpace's default registries, OpenAIRE and entity virtual metadata). */
export const FIELDS = Object.freeze({
  title: ['dc.title'],
  author: ['dc.contributor.author', 'dc.creator'],
  editor: ['dc.contributor.editor'],
  issued: ['dc.date.issued', 'dc.date.created'],
  publisher: ['dc.publisher'],
  container: ['dc.relation.ispartof', 'journal.title', 'dc.relation.journal', 'dc.source'],
  series: ['dc.relation.ispartofseries'],
  volume: ['publicationvolume.volumeNumber', 'oaire.citation.volume', 'dc.citation.volume'],
  issue: ['publicationissue.issueNumber', 'oaire.citation.issue', 'dc.citation.issue'],
  startPage: ['oaire.citation.startPage', 'dc.citation.spage'],
  endPage: ['oaire.citation.endPage', 'dc.citation.epage'],
  doi: ['dc.identifier.doi'],
  isbn: ['dc.identifier.isbn'],
  issn: ['dc.identifier.issn', 'creativeworkseries.issn', 'journal.identifier.issn'],
  uri: ['dc.identifier.uri'],
  otherIdentifiers: ['dc.identifier', 'dc.identifier.other', 'dc.identifier.citation'],
  abstract: ['dc.description.abstract'],
  subject: ['dc.subject'],
  language: ['dc.language.iso', 'dc.language'],
  type: ['dc.type'],
  entityType: ['dspace.entity.type'],
});

function values(md, fields) {
  const out = [];
  for (const field of fields) {
    for (const mv of md[field] ?? []) {
      const v = (mv?.value ?? '').trim();
      if (v && !out.includes(v)) {
        out.push(v);
      }
    }
  }
  return out;
}

function first(md, fields) {
  for (const field of fields) {
    const v = values(md, [field])[0];
    if (v) {
      return v;
    }
  }
  return undefined;
}

/**
 * A personal name as DSpace stores it ("Family, Given", sometimes
 * "Family, Given, Jr."). A name without a comma (an institution, or a name
 * typed in natural order) is kept as written: splitting it would turn
 * "World Health Organization" into Organization, W. H.
 */
export function parseName(name) {
  const parts = name.split(',').map((p) => p.trim());
  if (parts.length >= 2 && parts[0] && parts[1]) {
    const out = { family: parts[0], given: parts[1] };
    if (parts[2]) {
      out.suffix = parts.slice(2).join(', ');
    }
    return out;
  }
  return { literal: name.replace(/,\s*$/, '').trim() };
}

/** "2024", "2024-03", "2024-03-15", "2024-03-15T10:00:00Z" without time zone shifts; other text: the year in it, else raw. */
export function parseDate(text) {
  const m = /^\s*(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(text);
  if (m) {
    const parts = [Number(m[1])];
    if (m[2] && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
      parts.push(Number(m[2]));
      if (m[3] && Number(m[3]) >= 1 && Number(m[3]) <= 31) {
        parts.push(Number(m[3]));
      }
    }
    return { 'date-parts': [parts] };
  }
  const year = /\b(\d{4})\b/.exec(text);
  return year ? { 'date-parts': [[Number(year[1])]] } : { raw: text.trim() };
}

const DOI_RE = /\b(10\.\d{4,9}\/\S+)/;

function decodeURIComponentSafe(text) {
  try {
    return decodeURIComponent(text);
  } catch (e) {
    if (e instanceof URIError) {
      return text; // not percent-encoded after all: keep as written
    }
    throw e;
  }
}

/** The bare DOI ("10.1234/abc") from "doi:10…", "https://doi.org/10…" or the DOI itself; undefined when there is none. */
export function normalizeDoi(text) {
  const m = DOI_RE.exec(text ?? '');
  return m ? decodeURIComponentSafe(m[1]).replace(/[.,;]+$/, '') : undefined;
}

/** dc.type values (DSpace's default list, COAR resource types, common variants; any case) → CSL item types. */
const TYPES = [
  [/^(journal )?article|^research article|^review article|^editorial|^letter to the editor|^data paper|^journal contribution|^artykuł/i, 'article-journal'],
  [/^preprint|^working paper/i, 'article'],
  [/^(book (chapter|part)|chapter|part of book|rozdział)/i, 'chapter'],
  [/^(book|monograph|edited book|edited volume|książka|monografia)/i, 'book'],
  [/^(conference (paper|object|proceedings|poster|contribution)|proceedings|poster|presentation|lecture|referat)/i, 'paper-conference'],
  [/^(\w+ )?thesis|^dissertation|^praca (doktorska|magisterska|licencjacka|dyplomowa)|^rozprawa/i, 'thesis'],
  [/^(technical |research )?report|^raport/i, 'report'],
  [/^dataset|^data set|^zbiór danych/i, 'dataset'],
  [/^software|^computer program|^oprogramowanie/i, 'software'],
  [/^(image|photograph|plan or blueprint)/i, 'graphic'],
  [/^map/i, 'map'],
  [/^(video|film|recording, (acoustical|musical|oral))/i, 'motion_picture'],
  [/^musical score/i, 'musical_score'],
  [/^patent/i, 'patent'],
  [/^review/i, 'review'],
  [/^(learning object|other)/i, 'document'],
];

/**
 * The CSL item type: dc.type first, then the entity type; a plain item is a
 * journal article when it names a journal, a book when it has a publisher or
 * an ISBN, otherwise a generic document.
 */
export function cslType(md) {
  const type = first(md, FIELDS.type);
  if (type) {
    for (const [re, csl] of TYPES) {
      if (re.test(type)) {
        return csl;
      }
    }
  }
  const entity = (first(md, FIELDS.entityType) ?? '').toLowerCase();
  if (entity === 'dataset') {
    return 'dataset';
  }
  if (first(md, ['journal.title']) || first(md, FIELDS.volume) || first(md, FIELDS.issue)) {
    return 'article-journal';
  }
  if (first(md, FIELDS.container)) {
    return entity === 'publication' ? 'article-journal' : 'chapter';
  }
  if (first(md, FIELDS.isbn) || first(md, FIELDS.publisher)) {
    return 'book';
  }
  return 'document';
}

/** Page range from the start/end page fields ("12" + "34" → "12-34"). */
function pages(md) {
  const start = first(md, FIELDS.startPage);
  const end = first(md, FIELDS.endPage);
  if (start && end && start !== end) {
    return `${start}-${end}`;
  }
  return start ?? end;
}

/**
 * One item as CSL-JSON. md: the item's metadata as the REST API gives it
 * (field → [{ value }]); url: the address used when the item has no
 * dc.identifier.uri (the item page). options.handlesInternal
 * (HANDLE_INTERNAL_ONLY, src/core/handles.mjs): no handle address as the
 * URL; the DOI's address (https://doi.org/…) instead, else url.
 */
export function itemToCsl(md, id, url, options = {}) {
  const csl = { id, type: cslType(md) };
  const set = (key, value) => {
    if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
      csl[key] = value;
    }
  };
  set('title', first(md, FIELDS.title));
  set('author', values(md, FIELDS.author).map(parseName));
  // Edited volumes often have editors and no authors; CSL styles then put the
  // editors in the author position with "(Ed.)" / "(red.)".
  set('editor', values(md, FIELDS.editor).map(parseName));
  const issued = first(md, FIELDS.issued);
  set('issued', issued ? parseDate(issued) : undefined);
  set('publisher', first(md, FIELDS.publisher));
  set('container-title', first(md, FIELDS.container));
  const series = first(md, FIELDS.series);
  if (series) {
    // DSpace's submission form stores "Series name;number"
    const [name, number] = series.split(';').map((s) => s.trim());
    set('collection-title', name);
    set('collection-number', number);
  }
  set('volume', first(md, FIELDS.volume));
  set('issue', first(md, FIELDS.issue));
  set('page', pages(md));
  const doi = normalizeDoi(first(md, FIELDS.doi))
    ?? values(md, [...FIELDS.otherIdentifiers, ...FIELDS.uri]).map(normalizeDoi).find(Boolean);
  set('DOI', doi);
  set('ISBN', first(md, FIELDS.isbn));
  set('ISSN', first(md, FIELDS.issn));
  const uri = values(md, FIELDS.uri)
    .find((u) => /^https?:\/\//i.test(u) && !normalizeDoi(u) && !(options.handlesInternal && handleOf(u)));
  set('URL', uri ?? (options.handlesInternal && doi ? `https://doi.org/${doi}` : url));
  set('abstract', first(md, FIELDS.abstract));
  // a hierarchical vocabulary's value ("Field::Discipline"): the discipline
  const subjects = values(md, FIELDS.subject).map(hierarchyLeaf);
  set('keyword', subjects.length ? subjects.join(', ') : undefined);
  set('language', first(md, FIELDS.language));
  if (csl.type === 'article-journal' && !csl['container-title']) {
    // "Journal article" without the journal: styles would print empty
    // journal parts (". ." in ISO 690)
    csl.type = 'article';
  }
  if (csl.type === 'thesis') {
    set('genre', first(md, FIELDS.type));
  }
  return csl;
}

/** Missing parts (message keys under iplweb.citation.missing.): a title, at least one author or editor, a date. */
export function missingFields(csl) {
  const out = [];
  if (!csl.title) {
    out.push('title');
  }
  if (!csl.author?.length && !csl.editor?.length) {
    out.push('author');
  }
  if (!csl.issued) {
    out.push('issued');
  }
  return out;
}

// ------------------------------------------------------------------- output

/** Download file name: the title in ASCII (Polish letters folded), at most 60 characters. */
export function citationFilename(title, style) {
  const base = (title ?? '')
    .replace(/[łŁ]/g, (c) => (c === 'ł' ? 'l' : 'L'))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  const suffix = style.kind === 'csl' ? `-${style.key}` : '';
  return `${base || 'citation'}${suffix}.${style.extension}`;
}

/** CSL-JSON file contents (an array, as reference managers expect). */
export function cslJson(csl) {
  return JSON.stringify([csl], null, 2) + '\n';
}
