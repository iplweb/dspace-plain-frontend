// From a TEI header to JSON Patch operations of a submission, with the
// submission plugin's own builders (plugins/submission/patch.mjs, group.mjs):
//
//   add /sections/<form section>/<metadata>   [values]
//
// Only fields of the collection's submission form get values: for each key of
// the mapping (settings.mjs) the first metadata field the form has wins. A
// field that already has a value is left alone (the user's or the template's
// values never change), as is a field hidden by type-bind, read-only, or one
// whose rules the value does not meet (closed vocabulary, regex, date).
// Pure functions: sections come loaded (edit.mjs loadEnv).

import { initialSecurityLevel } from '../../../plugins/common/metadata-security.mjs';
import { storedRows, groupOps } from '../../../plugins/submission/group.mjs';
import { fieldRegex, fieldValues, typeBound } from '../../../plugins/submission/model.mjs';
import { metadataOps } from '../../../plugins/submission/patch.mjs';

const unique = (list) => [...new Set(list.filter(Boolean))];

/** Author as DSpace stores names: "Surname, Forenames". */
export function authorName(a) {
  return a.forenames ? `${a.surname}, ${a.forenames}` : a.surname;
}

/** The values of each mapping key in a header (strings; authors keep their details in `people`). */
export function headerValues(h) {
  return {
    title: [h.title],
    authors: h.authors.map(authorName),
    date: [h.date],
    doi: [h.doi],
    issn: unique([h.issn, h.eissn]),
    isbn: [h.isbn],
    journal: [h.journal],
    publisher: [h.publisher],
    volume: [h.volume],
    issue: [h.issue],
    startPage: [h.firstPage],
    endPage: [h.lastPage],
    abstract: [h.abstract],
    keywords: h.keywords,
    language: [h.language],
    affiliations: unique(h.authors.flatMap((a) => a.affiliations)),
  };
}

/** The field of a form section that holds this metadata (also as the main value of a group). */
function fieldFor(section, metadata) {
  return section.parsed.fields.find((f) => (f.group ? f.mandatoryField === metadata : f.metadata.includes(metadata))) ?? null;
}

/** A dropdown / list entry for a language code ("en" matches en, en_US, en-GB…). */
function languageEntry(entries, code) {
  const c = code.toLowerCase();
  return entries.find((e) => String(e.value ?? '').toLowerCase() === c)
    ?? entries.find((e) => new RegExp(`^${c}[-_]`, 'i').test(String(e.value ?? ''))) ?? null;
}

const MULTI_JOIN = { keywords: '; ', affiliations: '; ' };

/**
 * The values to store for one key in one field, or { invalid: true }.
 * @returns {{ values?: {value: string, authority?: string|null}[], invalid?: boolean }}
 */
export function formatValues(key, metadata, field, values, entries) {
  let list = values.filter(Boolean);
  if (key === 'doi' && /\.uri$/.test(metadata)) {
    list = list.map((doi) => `https://doi.org/${doi}`);
  }
  if (key === 'abstract' && field.kind !== 'textarea') {
    list = list.map((v) => v.replace(/\s*\n+\s*/g, ' '));
  }
  if (!field.repeatable && list.length > 1) {
    list = MULTI_JOIN[key] ? [list.join(MULTI_JOIN[key])] : list.slice(0, 1);
  }
  if (field.kind === 'date' && !list.every((v) => /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(v))) {
    return { invalid: true };
  }
  if (field.vocabulary && (field.kind === 'dropdown' || field.kind === 'list')) {
    // a value of the list, as the user would pick it
    if (!entries?.length) {
      return { invalid: true };
    }
    const picked = list.map((v) => (key === 'language' ? languageEntry(entries, v)
      : entries.find((e) => String(e.value ?? '').toLowerCase() === v.toLowerCase()) ?? null));
    if (picked.some((e) => !e)) {
      return { invalid: true };
    }
    return { values: picked.map((e) => ({ value: e.value, authority: e.authority ?? null })) };
  }
  if (field.vocabulary && field.closed) {
    return { invalid: true }; // needs an entry of the vocabulary (with its authority): the user picks it
  }
  const regex = fieldRegex(field.regex);
  if (regex && !list.every((v) => regex.test(v))) {
    return { invalid: true };
  }
  return { values: list.map((value) => ({ value, authority: null })) };
}

function plainValue(field, metadata, v) {
  return {
    value: v.value,
    language: null,
    authority: v.authority ?? null,
    confidence: v.authority ? 600 : -1,
    metadata,
    securityLevel: initialSecurityLevel(field.securityLevels, { value: v.value }),
  };
}

/**
 * Rows of an author group (e.g. dc.contributor.author with oairecerif.author.affiliation):
 * each author with the first affiliation and the ORCID where the group has fields for them.
 */
function authorRows(field, header, mapping) {
  const affiliationFields = new Set(mapping.affiliations ?? []);
  return header.authors.map((a) => {
    const level = initialSecurityLevel(field.securityLevels, { value: a.surname });
    const cell = (value) => (value ? { value, language: null, authority: null, confidence: -1, securityLevel: level } : null);
    const cells = { [field.mandatoryField]: cell(authorName(a)) };
    for (const m of field.relationFields) {
      if (affiliationFields.has(m) || /affiliation/i.test(m)) {
        cells[m] = cell(a.affiliations[0] ?? '');
      } else if (/orcid/i.test(m)) {
        cells[m] = cell(a.orcid);
      } else {
        cells[m] = null;
      }
    }
    return { cells };
  });
}

/**
 * The operations that put a header into a submission's form sections.
 * @param {object[]} sections  form sections: { id, parsed: { fields }, data, readOnly, entries: Map(field key -> entries) }
 * @param {import('./tei.mjs').TeiHeader} header
 * @param {object} mapping  key -> [metadata…] (settings.fields)
 * @param {string[]} typeValues  dc.type values of the submission (type-bind)
 * @returns {{ ops: object[], filled: object[], kept: object[], missing: object[], invalid: object[] }}
 *   filled/kept/invalid: { key, label, count? }; missing: { key, values }
 */
export function planFill(sections, header, mapping, typeValues = []) {
  const all = headerValues(header);
  const out = { ops: [], filled: [], kept: [], missing: [], invalid: [] };
  const used = new Set();
  for (const [key, candidates] of Object.entries(mapping)) {
    const values = (all[key] ?? []).filter(Boolean);
    if (!values.length || !candidates?.length) {
      continue;
    }
    // affiliations already went into an author group
    let target = null;
    for (const metadata of candidates) {
      for (const s of sections) {
        if (s.readOnly) {
          continue;
        }
        const field = fieldFor(s, metadata);
        if (field && !field.readOnly && field.kind !== 'relation' && typeBound(field, typeValues)) {
          target = { s, field, metadata };
          break;
        }
      }
      if (target) {
        break;
      }
    }
    if (!target) {
      if (!(key === 'affiliations' && out.filled.some((f) => f.key === 'authors' && f.group))) {
        out.missing.push({ key, values });
      }
      continue;
    }
    const { s, field, metadata } = target;
    // a field with a metadata drop-down (qualdrop): "Identifiers: URI"
    const option = field.kind === 'qualdrop' ? field.selectable.find((o) => o.metadata === metadata)?.label : null;
    const label = option && field.label ? `${field.label}: ${option}` : field.label || metadata;
    const slot = `${s.id}/${metadata}`;
    if (field.group) {
      if (key !== 'authors' || storedRows(field, s.data).length || used.has(slot)) {
        out.kept.push({ key, label });
        continue;
      }
      const rows = authorRows(field, header, mapping);
      out.ops.push(...groupOps(s.id, field, s.data, rows));
      used.add(slot);
      out.filled.push({ key, label, count: rows.length, group: true });
      continue;
    }
    if (used.has(slot) || fieldValues(field, s.data).some((v) => v.metadata === metadata)) {
      out.kept.push({ key, label });
      continue;
    }
    const formatted = formatValues(key, metadata, field, values, s.entries?.get(field.key));
    if (formatted.invalid) {
      out.invalid.push({ key, label, values });
      continue;
    }
    const posted = formatted.values.map((v) => plainValue(field, metadata, v));
    out.ops.push(...metadataOps(s.id, metadata, [], posted));
    used.add(slot);
    out.filled.push({ key, label, count: posted.length });
  }
  return out;
}
