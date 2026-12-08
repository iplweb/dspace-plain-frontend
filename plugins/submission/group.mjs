// "group" and "inline-group" fields (submission-forms.xml nested fields, e.g.
// an author with an affiliation): dspace-angular's DynamicRelationGroupModel,
// edited in DsDynamicRelationGroupComponent (chips and a modal) and
// DsDynamicRelationInlineGroupComponent (rows in place). A row holds one value
// of the group's own (mandatory) metadata and one of each related metadata;
// DSpace keeps them as parallel lists aligned by place, an empty related
// value being the placeholder "#PLACEHOLDER_PARENT_METADATA_VALUE#".
//
// Saving (SectionFormOperationsService.dispatchOperationsFromMap with
// getValueMap of the group's value): every metadata of the group is sent
// again as a whole list,
//   add    /sections/<s>/<metadata>   [values, placeholders where a row has none]
// and when the last row is gone
//   remove /sections/<s>/<metadata>
// All values of a row take the language and security level of the row's
// mandatory value (getRowValue / buildChipItem); placeholders have neither.
//
// Pure functions; the HTML is in fields.mjs.

import { initialSecurityLevel } from '../common/metadata-security.mjs';
import { isVirtual, readField } from './model.mjs';
import { metadataValue } from './patch.mjs';

/** Angular's PLACEHOLDER_PARENT_METADATA (ds-dynamic-form-constants.ts). */
export const PLACEHOLDER = '#PLACEHOLDER_PARENT_METADATA_VALUE#';

/** Is it the placeholder (or nothing)? */
export function isPlaceholder(v) {
  return !v || !v.value || v.value === PLACEHOLDER;
}

const byPlace = (list) => [...(list ?? [])].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));

/**
 * The rows of a group as stored (RelationGroupFieldParser: one per value of
 * the mandatory metadata, the related values taken at the same index).
 * Relationship (virtual) values are left out.
 * @returns {{ id: string, cells: Object<string, object|null> }[]}
 */
export function storedRows(field, data) {
  const main = byPlace(data?.[field.mandatoryField]);
  const related = Object.fromEntries(field.relationFields.map((m) => [m, byPlace(data?.[m])]));
  const rows = [];
  main.forEach((v, index) => {
    if (isVirtual(v)) {
      return;
    }
    // a value without a level counts as having the one the form starts with (initSecurityValue)
    const securityLevel = initialSecurityLevel(field.securityLevels, v);
    const cells = { [field.mandatoryField]: { ...v, securityLevel } };
    for (const m of field.relationFields) {
      const r = related[m][index];
      cells[m] = isPlaceholder(r) ? null : { ...r, securityLevel: r.securityLevel ?? securityLevel };
    }
    rows.push({ id: String(index), cells });
  });
  return rows;
}

/**
 * Does the group hold relationship (virtual) values? Writing its lists again
 * would touch them, so such a group is shown read-only.
 */
export function hasVirtualValues(field, data) {
  return field.metadata.some((m) => (data?.[m] ?? []).some(isVirtual));
}

/** Input name part of a row's id (to find a row again whatever the browser did to the others). */
export const ROW_PART = 'row';

/**
 * The rows of a group as posted, in posted order; rows without any value are
 * dropped (DsDynamicRelationInlineGroupComponent.hasEmptyGroupValue).
 * A row with related values but no mandatory one makes the group invalid
 * (Angular keeps such a row out of the value and marks the field).
 * @param {object} field     a parsed group field
 * @param {string} sectionId
 * @param {URLSearchParams} form
 * @param {{ op: 'up'|'down'|'remove', row: string }|null} action a row button that was pressed
 * @returns {{ rows: object[], invalid: boolean }}
 */
export function readGroup(field, sectionId, form, action = null) {
  const ids = form.getAll(`m.${sectionId}.${field.key}.${ROW_PART}`);
  const columns = new Map(field.group.map((f) => [f.metadata[0], readField(f, sectionId, form, { positional: true })]));
  let invalid = [...columns.values()].some((c) => c.invalid);
  let rows = ids.map((id, i) => ({
    id,
    cells: Object.fromEntries(field.metadata.map((m) => [m, columns.get(m)?.values[i] ?? null])),
  }));
  rows = applyRowAction(rows, action);
  rows = rows.filter((r) => Object.values(r.cells).some(Boolean));
  if (rows.some((r) => !r.cells[field.mandatoryField])) {
    invalid = true;
  }
  return { rows: rows.map((r) => alignRow(field, r)), invalid };
}

/** Moves or removes the row a button was pressed for. */
export function applyRowAction(rows, action) {
  if (!action) {
    return rows;
  }
  const index = rows.findIndex((r) => r.id === action.row);
  if (index < 0) {
    return rows;
  }
  const out = [...rows];
  if (action.op === 'remove') {
    out.splice(index, 1);
  } else if (action.op === 'up' && index > 0) {
    [out[index - 1], out[index]] = [out[index], out[index - 1]];
  } else if (action.op === 'down' && index < out.length - 1) {
    [out[index + 1], out[index]] = [out[index], out[index + 1]];
  }
  return out;
}

/** The related values of a row take the language and security level of its mandatory value. */
function alignRow(field, row) {
  const main = row.cells[field.mandatoryField];
  if (!main) {
    return row;
  }
  const cells = { ...row.cells };
  for (const m of field.relationFields) {
    if (cells[m]) {
      cells[m] = { ...cells[m], language: main.language ?? null, securityLevel: main.securityLevel ?? null };
    }
  }
  return { ...row, cells };
}

function sameCell(a, b) {
  if (!a || !b) {
    return !a && !b;
  }
  return a.value === b.value && (a.language ?? null) === (b.language ?? null)
    && (a.authority ?? null) === (b.authority ?? null) && (a.securityLevel ?? null) === (b.securityLevel ?? null);
}

/** Do stored and posted rows hold the same values in the same order? */
export function sameRows(field, stored, posted) {
  return stored.length === posted.length
    && stored.every((row, i) => field.metadata.every((m) => sameCell(row.cells[m], posted[i].cells[m])));
}

/** A placeholder value (FormFieldMetadataValueObject of the placeholder string). */
function placeholderValue(place) {
  return metadataValue({ value: PLACEHOLDER }, place);
}

/**
 * JSON Patch operations for a group field.
 * @param {string} sectionId
 * @param {object} field   a parsed group field
 * @param {object} data    the section's stored data
 * @param {object[]} posted rows (readGroup)
 */
export function groupOps(sectionId, field, data, posted) {
  const stored = storedRows(field, data);
  if (sameRows(field, stored, posted)) {
    return [];
  }
  if (!posted.length) {
    // the last row removed: Angular removes every metadata of the group (DSpace's
    // MetadataValueRemovePatchOperation clears the field, a no-op when it has no values)
    return field.metadata.map((m) => ({ op: 'remove', path: `/sections/${sectionId}/${m}` }));
  }
  return field.metadata.map((m) => ({
    op: 'add',
    path: `/sections/${sectionId}/${m}`,
    value: posted.map((row, i) => (row.cells[m] ? metadataValue(row.cells[m], i) : placeholderValue(i))),
  }));
}
