// Metadata editing without a browser framework: the form posts every value with
// its original place; the server compares that with the item as it is now and
// builds the same JSON Patch dspace-angular sends (dso-edit-metadata-form.ts):
// per field, replaces (at the original place), removes (highest place first),
// adds (appended); then moves among the remaining values.

import { createHash } from 'node:crypto';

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
export function parseForm(form) {
  const existing = new Map();
  const added = new Map();
  for (const [name, value] of form) {
    let m = name.match(/^m\.(.+)\.(\d+)\.(value|language|authority|confidence|order|remove)$/);
    if (m) {
      const key = `${m[1]}\u0000${m[2]}`;
      const row = existing.get(key) ?? { field: m[1], place: Number(m[2]) };
      row[m[3]] = value;
      existing.set(key, row);
      continue;
    }
    m = name.match(/^n\.(\d+)\.(field|value|language|authority|confidence)$/);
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
      value: r.value ?? '',
      language: (r.language ?? '').trim() || null,
      // absent fields (older forms, virtual values) mean "unchanged"
      authority: r.authority === undefined ? undefined : r.authority.trim() || null,
      confidence: confidenceOf(r.confidence),
      order: r.order === undefined || r.order === '' ? r.place : Number(r.order),
      remove: r.remove === 'on' || r.remove === '1' || r.remove === 'true',
    })),
    added: [...added.values()]
      .sort((a, b) => a.key - b.key)
      .map((r) => ({
        field: (r.field ?? '').trim(),
        value: r.value ?? '',
        language: (r.language ?? '').trim() || null,
        authority: (r.authority ?? '').trim() || null,
        confidence: confidenceOf(r.confidence),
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
 * Builds the JSON Patch for the posted rows against the item's current metadata.
 * Returns { operations, errors }.
 */
export function buildPatch(metadata, { existing, added }) {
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
      if (row.remove) {
        removes.push(row.place);
      } else if (row.value !== original.value || (row.language ?? null) !== (original.language ?? null)
        || authority !== (original.authority ?? null) || confidence !== (original.confidence ?? -1)) {
        if (!row.value.trim()) {
          errors.push({ field, message: 'empty' });
          continue;
        }
        replaces.push({
          op: 'replace',
          path: `/metadata/${field}/${row.place}`,
          value: {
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
