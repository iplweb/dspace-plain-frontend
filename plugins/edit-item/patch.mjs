// Metadata editing without a browser framework: the form posts every value with
// its original place; the server compares that with the item as it is now and
// builds the same JSON Patch dspace-angular sends (dso-edit-metadata-form.ts):
// per field, replaces (at the original place), removes (highest place first),
// adds (appended); then moves among the remaining values. With metadata
// security (common/metadata-security.mjs) a changed level is one more
// replace carrying the new securityLevel, as Angular's getOperations does.

import { createHash } from 'node:crypto';

import { postedSecurityLevel, securityLevelsFor } from '../common/metadata-security.mjs';

const FIELD = /^[a-zA-Z][\w-]*\.[a-zA-Z][\w-]*(\.[a-zA-Z][\w-]*)?$/;

/** A short fingerprint of an item's metadata, to notice that someone else changed it meanwhile. */
export function metadataVersion(metadata) {
  const keys = Object.keys(metadata ?? {}).sort();
  const normal = keys.map((k) => [k, metadata[k].map((v) => [v.value, v.language ?? null, v.authority ?? null, v.confidence ?? -1])]);
  return createHash('sha1').update(JSON.stringify(normal)).digest('base64url').slice(0, 20);
}

export function isFieldName(name) {
  return FIELD.test(name);
}

/**
 * Reads the posted form into rows:
 *   m.<field>.<place>.value / .language / .order / .remove   existing values
 *   n.<k>.field / .value / .language                          new values
 */
/** Browsers post textarea line breaks as CRLF; Angular (JSON) sends what the textarea holds: LF. */
const lf = (value) => String(value ?? '').replace(/\r\n?/g, '\n');

export function parseForm(form) {
  const existing = new Map();
  const added = new Map();
  for (const [name, value] of form) {
    let m = name.match(/^m\.(.+)\.(\d+)\.(value|language|authority|confidence|order|remove|security|security0)$/);
    if (m) {
      const key = `${m[1]}\u0000${m[2]}`;
      const row = existing.get(key) ?? { field: m[1], place: Number(m[2]) };
      row[m[3]] = value;
      existing.set(key, row);
      continue;
    }
    m = name.match(/^n\.(\d+)\.(field|value|language|authority|confidence|security|security0)$/);
    if (m) {
      const row = added.get(m[1]) ?? { key: Number(m[1]) };
      row[m[2]] = value;
      added.set(m[1], row);
    }
  }
  return {
    existing: [...existing.values()].map((r) => ({
      field: r.field,
      place: r.place,
      value: lf(r.value),
      language: (r.language ?? '').trim() || null,
      // absent fields (older forms, virtual values) mean "unchanged"
      authority: r.authority === undefined ? undefined : r.authority.trim() || null,
      confidence: confidenceOf(r.confidence),
      order: r.order === undefined || r.order === '' ? r.place : Number(r.order),
      remove: r.remove === 'on' || r.remove === '1' || r.remove === 'true',
      security: r.security,
      security0: r.security0,
    })),
    added: [...added.values()]
      .sort((a, b) => a.key - b.key)
      .map((r) => ({
        field: (r.field ?? '').trim(),
        value: lf(r.value),
        language: (r.language ?? '').trim() || null,
        authority: (r.authority ?? '').trim() || null,
        confidence: confidenceOf(r.confidence),
        security: r.security,
        security0: r.security0,
      }))
      .filter((r) => r.field || r.value.trim()),
  };
}

/** DSpace's confidence values (Angular ConfidenceType). */
export const CONFIDENCES = [-1, 0, 100, 200, 300, 400, 500, 600];

function confidenceOf(text) {
  if (text === undefined || text === '') {
    return undefined;
  }
  const n = Number(text);
  return CONFIDENCES.includes(n) ? n : undefined;
}

/** Is it a value DSpace derives from a relationship (read-only)? */
export function isVirtual(value) {
  return String(value?.authority ?? '').startsWith('virtual::');
}

/** Move operations turning `from` (array of ids) into the order of `to` (same ids). */
export function moves(from, to) {
  const current = [...from];
  const out = [];
  for (let i = 0; i < to.length; i += 1) {
    const j = current.indexOf(to[i]);
    if (j !== i) {
      out.push({ from: j, to: i });
      current.splice(i, 0, current.splice(j, 1)[0]);
    }
  }
  return out;
}

/**
 * The level a posted row asks for, or undefined when the user did not change
 * it: no switch for the field (EditMetadataSecurityComponent is shown for more
 * than one level), or the switch still at the level it was shown with (the
 * hidden "security0"; without it, at `fallback`). Angular sets the level only
 * on the switch's changeSecurityLevel event.
 */
function chosenLevel(settings, field, row, fallback) {
  const levels = securityLevelsFor(settings, field);
  if (levels.length < 2) {
    return undefined;
  }
  const level = postedSecurityLevel(levels, row.security);
  const shown = postedSecurityLevel(levels, row.security0) ?? fallback;
  return level === null || level === shown ? undefined : level;
}

/** The level of a new value: only when changed from the shown most restricted one. */
function newLevel(settings, field, row) {
  const levels = securityLevelsFor(settings, field);
  return chosenLevel(settings, field, row, levels[levels.length - 1]);
}

/**
 * Builds the JSON Patch for the posted rows against the item's current metadata.
 * security: the item's metadata security configuration (or null).
 * Returns { operations, errors }.
 */
export function buildPatch(metadata, { existing, added }, { security = null } = {}) {
  const errors = [];
  const operations = [];
  const fields = new Set([...existing.map((r) => r.field), ...added.map((r) => r.field)]);
  const movesByField = [];
  for (const field of [...fields].sort()) {
    const current = metadata[field] ?? [];
    const rows = existing.filter((r) => r.field === field).sort((a, b) => a.place - b.place);
    const replaces = [];
    const removes = [];
    for (const row of rows) {
      const original = current[row.place];
      if (!original) {
        errors.push({ field, message: 'stale' });
        continue;
      }
      if (isVirtual(original)) {
        errors.push({ field, message: 'virtual' });
        continue;
      }
      const authority = row.authority === undefined ? original.authority ?? null : row.authority;
      const confidence = row.confidence === undefined ? original.confidence ?? -1 : row.confidence;
      // the switch starts at the stored level, or the first allowed one (EditMetadataSecurityComponent)
      // the switch starts at the stored level, or the first allowed one
      const level = chosenLevel(security, field, row, original.securityLevel ?? securityLevelsFor(security, field)[0]);
      const securityChanged = level !== undefined;
      if (row.remove) {
        removes.push(row.place);
        continue;
      }
      const changed = row.value !== original.value || (row.language ?? null) !== (original.language ?? null)
        || authority !== (original.authority ?? null) || confidence !== (original.confidence ?? -1);
      if ((changed || securityChanged) && !row.value.trim()) {
        errors.push({ field, message: 'empty' });
        continue;
      }
      if (changed) {
        replaces.push({
          op: 'replace',
          path: `/metadata/${field}/${row.place}`,
          value: {
            value: row.value,
            language: row.language,
            authority,
            confidence,
            // Angular keeps the original level in this replace (undefined is not sent)
            ...(original.securityLevel !== undefined ? { securityLevel: original.securityLevel } : {}),
          },
        });
      }
      if (securityChanged) {
        // the level's own replace (dso-edit-metadata-form.ts getOperations)
        replaces.push({
          op: 'replace',
          path: `/metadata/${field}/${row.place}`,
          value: {
            securityLevel: level,
            value: row.value,
            language: row.language,
            authority,
            confidence,
          },
        });
      }
    }
    const adds = [];
    for (const row of added.filter((r) => r.field === field)) {
      if (!isFieldName(field)) {
        errors.push({ field, message: 'field' });
        continue;
      }
      if (!row.value.trim()) {
        errors.push({ field, message: 'empty' });
        continue;
      }
      adds.push({
        op: 'add',
        path: `/metadata/${field}/-`,
        value: {
          value: row.value,
          language: row.language,
          authority: row.authority ?? null,
          confidence: row.confidence ?? (row.authority ? 600 : -1),
          // a new value shows the most restricted level (isNewMdField) but Angular
          // sends securityLevel only when the user changed the switch
          ...(newLevel(security, field, row) !== undefined ? { securityLevel: newLevel(security, field, row) } : {}),
        },
      });
    }
    operations.push(...replaces);
    operations.push(...removes.sort((a, b) => b - a).map((place) => ({ op: 'remove', path: `/metadata/${field}/${place}` })));
    operations.push(...adds);
    // moves are computed on the values that stay, in their original order
    const kept = rows.filter((r) => !r.remove && current[r.place]);
    const wanted = [...kept].sort((a, b) => a.order - b.order || a.place - b.place).map((r) => r.place);
    movesByField.push(...moves(kept.map((r) => r.place), wanted).map((m) => ({
      op: 'move', from: `/metadata/${field}/${m.from}`, path: `/metadata/${field}/${m.to}`,
    })));
  }
  operations.push(...movesByField);
  return { operations, errors };
}
