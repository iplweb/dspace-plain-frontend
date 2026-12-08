// JSON Patch operations for a submission, as dspace-angular's
// JsonPatchOperationsBuilder sends them for /api/submission/workspaceitems/<id>
// (and workflowitems). Angular sends one operation per change event and
// merges them in its store; here the posted form is compared with the stored
// section data and the operations that lead to the same state are built:
//
//   no stored value, new values      add    /sections/<s>/<metadata>       [values]
//   stored values, all removed       remove /sections/<s>/<metadata>
//   stored values, changed           add    /sections/<s>/<metadata>       [values]  (DSpace replaces the list)
//   relationship (virtual) values among them: the plain values are removed by
//   index and added with /- , so the relationships are left alone.
//   only security levels changed (same values otherwise)
//                                    replace /sections/<s>/<metadata>/<i>  value   (changeSecurityLevel)
// group / inline-group fields: see group.mjs.

import { initialSecurityLevel } from '../common/metadata-security.mjs';
import { groupOps, hasVirtualValues } from './group.mjs';
import { fieldValues, isVirtual, sameValues, typeBound } from './model.mjs';

/** A metadata value as Angular's FormFieldMetadataValueObject serializes it. */
export function metadataValue(v, place = 0) {
  const authority = v.authority ?? null;
  return {
    value: v.value,
    language: v.language ?? null,
    authority,
    display: v.display ?? v.value,
    confidence: authority ? (v.confidence > 0 ? v.confidence : 600) : -1,
    place,
    otherInformation: v.otherInformation ?? null,
    // FormFieldMetadataValueObject.securityLevel (sent when there is one)
    ...(Number.isInteger(v.securityLevel) ? { securityLevel: v.securityLevel } : {}),
  };
}

/**
 * Indexes of values that differ only in their security level, or null when
 * anything else differs (then the list is sent again).
 */
export function securityOnlyChanges(stored, posted) {
  if (stored.length !== posted.length) {
    return null;
  }
  const strip = (list) => list.map((v) => ({ ...v, securityLevel: null }));
  if (!sameValues(strip(stored), strip(posted))) {
    return null;
  }
  return stored.map((v, i) => ((v.securityLevel ?? null) === (posted[i].securityLevel ?? null) ? -1 : i)).filter((i) => i >= 0);
}

/**
 * Operations for one metadata field of a section.
 * @param {string} sectionId
 * @param {string} metadata
 * @param {object[]} stored  the section data's values (with authority, place)
 * @param {object[]} posted  the new plain values
 */
export function metadataOps(sectionId, metadata, stored, posted) {
  const path = `/sections/${sectionId}/${metadata}`;
  const sortedStored = [...stored].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  const plain = sortedStored.map((v, index) => ({ ...v, index })).filter((v) => !isVirtual(v));
  const comparable = plain.map((v) => ({ ...v, metadata }));
  if (sameValues(comparable, posted.map((v) => ({ ...v, metadata })))) {
    return [];
  }
  if (plain.length !== sortedStored.length) {
    // relationships among the values: touch only the plain ones
    const ops = plain.map((v) => v.index).sort((a, b) => b - a)
      .map((index) => ({ op: 'remove', path: `${path}/${index}` }));
    posted.forEach((v, i) => ops.push({ op: 'add', path: `${path}/-`, value: metadataValue(v, sortedStored.length - plain.length + i) }));
    return ops;
  }
  if (!posted.length) {
    return [{ op: 'remove', path }];
  }
  const security = securityOnlyChanges(comparable, posted.map((v) => ({ ...v, metadata })));
  if (security) {
    // SectionFormOperationsService.changeSecurityLevel: replace the value at its index
    return security.map((i) => ({ op: 'replace', path: `${path}/${i}`, value: metadataValue(posted[i], i) }));
  }
  return [{ op: 'add', path, value: posted.map((v, i) => metadataValue(v, i)) }];
}

/**
 * Operations for a submission-form section.
 * @param {string} sectionId
 * @param {object[]} fields   parsed fields (model.parseForm)
 * @param {object} data       the section's stored data ({ metadata: [values] })
 * @param {Map<string, object[]>} postedByField  key -> posted values (model.readField)
 * @param {string[]} typeValues the type-bind values after this post
 */
export function formSectionOps(sectionId, fields, data, postedByField, typeValues = []) {
  const ops = [];
  for (const field of fields) {
    if (field.readOnly || (field.kind === 'relation' && !field.metadata.length)) {
      continue;
    }
    let posted = postedByField.get(field.key);
    if (!typeBound(field, typeValues)) {
      posted = []; // hidden by type-bind: its values go, as in Angular
    } else if (!posted) {
      continue; // not in the form (e.g. a section shown read-only)
    }
    if (field.group) {
      if (!hasVirtualValues(field, data)) {
        ops.push(...groupOps(sectionId, field, data, posted));
      }
      continue;
    }
    // a stored value without a level counts as having the one the form starts with (initSecurityValue)
    const stored = fieldValues(field, data).map((v) => ({ ...v, securityLevel: initialSecurityLevel(field.securityLevels, v) }));
    for (const metadata of field.metadata) {
      const before = stored.filter((v) => v.metadata === metadata);
      const after = posted.filter((v) => (v.metadata ?? field.metadata[0]) === metadata);
      ops.push(...metadataOps(sectionId, metadata, before, after));
    }
  }
  return ops;
}

/** Angular's dateToISOFormat for a YYYY-MM-DD from a date input. */
export function isoDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) {
    return null;
  }
  return `${day}T00:00:00Z`;
}

/**
 * Access conditions as Angular saves them (upload file edit, item access
 * step): only options that exist, dates only where the option has them,
 * clamped to the option's maximum.
 * @param {{name: string, startDate?: string, endDate?: string}[]} rows  posted rows (dates YYYY-MM-DD)
 * @param {object[]} options  accessConditionOptions of the configuration
 * @returns {{ conditions: object[], errors: {index: number, field: string, key: string}[] }}
 */
export function accessConditions(rows, options) {
  const conditions = [];
  const errors = [];
  rows.forEach((row, index) => {
    const option = options.find((o) => o.name === row.name);
    if (!option) {
      return;
    }
    const out = { name: option.name };
    if (option.hasStartDate) {
      let start = row.startDate || '';
      if (!start) {
        errors.push({ index, field: 'startDate', key: 'date-required-from' });
      } else {
        if (option.maxStartDate && start > option.maxStartDate.slice(0, 10)) {
          start = option.maxStartDate.slice(0, 10);
        }
        out.startDate = isoDate(start);
      }
    }
    if (option.hasEndDate) {
      let end = row.endDate || '';
      if (!end) {
        errors.push({ index, field: 'endDate', key: 'date-required-until' });
      } else {
        if (option.maxEndDate && end > option.maxEndDate.slice(0, 10)) {
          end = option.maxEndDate.slice(0, 10);
        }
        out.endDate = isoDate(end);
      }
    }
    conditions.push(out);
  });
  return { conditions, errors };
}

/** Do stored and new access conditions differ (name and dates)? */
export function accessConditionsChanged(stored, wanted) {
  const norm = (list) => (list ?? []).map((c) => [c.name, (c.startDate ?? '').slice(0, 10), (c.endDate ?? '').slice(0, 10)].join('|'));
  return JSON.stringify(norm(stored)) !== JSON.stringify(norm(wanted));
}

/**
 * The primary bitstream operation (SectionUploadService.updatePrimaryBitstreamOperation).
 * @param {string} path  /sections/<upload>/primary
 * @param {string|null} current  stored primary uuid
 * @param {string|null} wanted   uuid that should be primary, or null
 */
export function primaryOps(path, current, wanted) {
  if (current === wanted || (!current && !wanted)) {
    return [];
  }
  if (!current) {
    return [{ op: 'add', path, value: wanted }];
  }
  if (wanted) {
    return [{ op: 'replace', path, value: wanted }];
  }
  return [{ op: 'remove', path }];
}

/**
 * The primary file chosen with one checkbox per file: a newly checked file
 * wins over the current one; none checked removes it.
 */
export function chosenPrimary(current, checked) {
  const others = checked.filter((u) => u !== current);
  if (others.length) {
    return others[0];
  }
  return checked.includes(current) ? current : null;
}
