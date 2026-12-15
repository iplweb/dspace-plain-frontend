// The submission form model: what dspace-angular's FormBuilderService and
// its field parsers (src/app/shared/form/builder/parsers) make of a
// /api/config/submissionforms/<id> definition, without Angular's dynamic
// forms. Pure functions; the HTML is in fields.mjs.
//
// A field: { key, kind, metadata: [first metadata], selectable: [{metadata, label}],
//   label, labelParts, hints, mandatory, mandatoryMessage, repeatable, regex, vocabulary, closed,
//   languageCodes, typeBind, relationship, visibility, style, readOnly }
// kind (Angular's parser for the input type):
//   onebox | qualdrop (onebox with several metadata) | textarea | date | dropdown | list
//   | name | series | lookup | lookup-name | tag | relation (selectableRelationship
//   without input type) | group | inline-group (nested fields, see group.mjs)
//   | disabled (unknown input type)
//   | license (dc.rights and dc.rights.uri together, a choice from the licence
//     list: licenseField; the field also has licenses and storeLanguage)
// A group field also has: group (its parsed inner fields), mandatoryField and
// relationFields (Angular's DynamicRelationGroupModel); its metadata are all of them.
// securityLevels: the metadata security levels the field allows (common/metadata-security.mjs).
// label, hints, mandatoryMessage and the selectable labels are in the UI
// language when parseForm gets translate (form-texts.mjs), as Angular's
// templates show them; labelParts: the placeholders of a "series" field.

import {
  NAME_FIELD, OTHER, URI_FIELD, chosenValues,
} from '../common/licenses.mjs';
import { postedSecurityLevel, securityLevelsFor } from '../common/metadata-security.mjs';

/** Angular's SubmissionScopeType values. */
export const SCOPE = { workspace: 'submission', workflow: 'workflow' };

/** Angular's SubmissionVisibility (src/app/submission/utils/visibility.util.ts). */
export function visibilityValue(visibility, scope) {
  if (!visibility || typeof visibility !== 'object') {
    return null;
  }
  return visibility[scope] ?? null;
}

export function isHidden(visibility, scope) {
  return visibilityValue(visibility, scope) === 'hidden';
}

export function isReadOnly(visibility, scope) {
  return visibilityValue(visibility, scope) === 'read-only';
}

/**
 * A section's state for the scope ('submission' | 'workflow'): sections have
 * scope SUBMISSION/WORKFLOW and visibility { main, other } (READONLY/HIDDEN):
 * "main" applies in the section's own scope, "other" in the other one.
 * @returns {'hidden'|'readonly'|null}
 */
export function sectionVisibility(section, scope) {
  const vis = section?.visibility;
  if (!vis) {
    return null;
  }
  const own = !section.scope || section.scope.toLowerCase() === (scope === SCOPE.workflow ? 'workflow' : 'submission');
  const value = String((own ? vis.main : vis.other) ?? '').toUpperCase();
  if (value === 'HIDDEN') {
    return 'hidden';
  }
  if (value === 'READONLY' || value === 'READ-ONLY') {
    return 'readonly';
  }
  return null;
}

/**
 * The two placeholders of a label "first/second" (Angular's ConcatFieldParser:
 * "Series/Report No."), each translated on its own as Angular does; when
 * neither part has a translation but the whole label has one with a "/",
 * its parts. null for a label without exactly one "/".
 */
export function labelParts(label, translate = (text) => text) {
  const parts = String(label ?? '').split('/');
  if (parts.length !== 2) {
    return null;
  }
  const own = parts.map((p) => translate(p));
  if (own[0] === parts[0] && own[1] === parts[1]) {
    const whole = String(translate(label)).split('/');
    if (whole.length === 2 && whole.join('/') !== label) {
      return whole.map((p) => p.trim());
    }
  }
  return own;
}

/** Field kind from the configuration (Angular's ParserFactory + OneboxFieldParser). */
export function fieldKind(config) {
  const type = config.input?.type;
  const selectable = config.selectableMetadata ?? [];
  if (!type) {
    return config.selectableRelationship ? 'relation' : 'disabled';
  }
  if (type === 'onebox' && selectable.length > 1) {
    return 'qualdrop';
  }
  if (['onebox', 'textarea', 'date', 'dropdown', 'list', 'name', 'series', 'lookup', 'lookup-name', 'tag'].includes(type)) {
    return type;
  }
  if ((type === 'group' || type === 'inline-group') && config.rows?.length && selectable.length) {
    return type; // Angular's RelationGroupFieldParser (a group without rows is invalid there)
  }
  return 'disabled'; // unknown: shown read-only
}

/**
 * Fields of a submission form, row by row, as Angular's RowParser keeps them
 * (fields hidden in this scope are dropped).
 * @returns {{ rows: object[][], fields: object[] }}
 */
export function parseForm(formConfig, {
  scope = SCOPE.workspace, readOnly = false, security = null, translate = (text) => text, licenses = [], licenseLanguage = null,
} = {}) {
  const rows = [];
  const fields = [];
  const used = new Map();
  for (const row of formConfig?.rows ?? []) {
    const out = [];
    for (const config of row.fields ?? []) {
      if (isHidden(config.visibility, scope)) {
        continue;
      }
      const selectable = config.selectableMetadata ?? [];
      const kind = fieldKind(config);
      const first = selectable[0]?.metadata ?? config.selectableRelationship?.relationshipType ?? 'field';
      // qualdrop: the common prefix of its metadata ("dc.identifier"), as Angular's group id
      let key = kind === 'qualdrop' ? first.split('.').slice(0, -1).join('.') : first;
      if (kind === 'relation' && !selectable.length) {
        key = `relation.${config.selectableRelationship.relationshipType}`;
      }
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      if (n) {
        key = `${key}#${n}`;
      }
      const field = {
        key,
        kind,
        metadata: selectable.map((s) => s.metadata),
        selectable: selectable.map((s) => ({ metadata: s.metadata, label: s.label ? translate(s.label) : s.metadata })),
        label: translate(config.label ?? ''),
        labelParts: labelParts(config.label, translate),
        hints: translate(config.hints ?? ''),
        mandatory: Boolean(config.mandatory),
        mandatoryMessage: config.mandatoryMessage ? translate(config.mandatoryMessage) : null,
        repeatable: Boolean(config.repeatable),
        regex: config.input?.regex ?? null,
        vocabulary: selectable[0]?.controlledVocabulary ?? null,
        closed: Boolean(selectable[0]?.closed),
        languageCodes: config.languageCodes ?? [],
        typeBind: config.typeBind ?? [],
        relationship: config.selectableRelationship ?? null,
        visibility: config.visibility ?? null,
        style: config.style ?? null,
        readOnly: readOnly || isReadOnly(config.visibility, scope) || kind === 'disabled',
        securityLevels: securityLevelsFor(security, selectable[0]?.metadata),
      };
      if (kind === 'group' || kind === 'inline-group') {
        groupModel(field, config, { scope, readOnly: field.readOnly, translate });
      }
      out.push(field);
      fields.push(field);
    }
    if (out.length) {
      rows.push(out);
    }
  }
  return licenses.length ? licenseField({ rows, fields }, licenses, licenseLanguage) : { rows, fields };
}

/** Kinds of a dc.rights / dc.rights.uri field that the licence list replaces. */
const LICENSE_KINDS = ['onebox', 'dropdown', 'textarea', 'lookup', 'tag'];

/**
 * A form with a dc.rights field and a dc.rights.uri field: the two become one
 * "license" field (a choice from the licence list, common/licenses.mjs) in
 * the place of dc.rights, holding the values of both, as a qualdrop field
 * holds several metadata. DSpace only takes values of fields in the form
 * (DescribeStep), so both have to be there.
 */
export function licenseField(parsed, licenses, storeLanguage = null) {
  const only = (name) => parsed.fields.find((f) => f.metadata.length === 1 && f.metadata[0] === name && LICENSE_KINDS.includes(f.kind));
  const name = only(NAME_FIELD);
  const uri = only(URI_FIELD);
  if (!name || !uri) {
    return parsed;
  }
  Object.assign(name, {
    kind: 'license',
    metadata: [NAME_FIELD, URI_FIELD],
    selectable: [...name.selectable, ...uri.selectable],
    repeatable: false,
    vocabulary: null,
    languageCodes: [],
    readOnly: name.readOnly || uri.readOnly,
    licenses,
    storeLanguage,
  });
  const rows = parsed.rows.map((row) => row.filter((f) => f !== uri)).filter((row) => row.length);
  return { rows, fields: parsed.fields.filter((f) => f !== uri) };
}

/**
 * The nested fields of a group (RelationGroupFieldParser): the field of the
 * group's own metadata is the mandatory one, the others are related to it by
 * position. Inside a group every field holds one value per row.
 */
function groupModel(field, config, { scope, readOnly, translate }) {
  const inner = parseForm({ rows: config.rows }, { scope, readOnly, translate });
  field.mandatoryField = field.metadata[0];
  field.group = inner.fields.filter((f) => f.metadata.length && f.kind !== 'relation').map((f) => ({
    ...f,
    key: `${field.key}/${f.key}`,
    // one value per row: lists become drop-downs, nothing repeats
    kind: f.kind === 'list' ? 'dropdown' : f.kind === 'tag' || f.kind === 'qualdrop' ? 'onebox' : f.kind,
    metadata: [f.metadata[0]],
    repeatable: false,
    mandatory: f.metadata[0] === field.mandatoryField || f.mandatory,
    // the group's levels; only the mandatory value has the switch, the others follow it
    securityLevels: f.metadata[0] === field.mandatoryField ? field.securityLevels : [],
  }));
  if (!field.group.some((f) => f.metadata[0] === field.mandatoryField)) {
    // Angular throws ("Configuration not valid"); keep it read-only here
    field.kind = 'disabled';
    field.readOnly = true;
    return;
  }
  field.relationFields = field.group.map((f) => f.metadata[0]).filter((m) => m !== field.mandatoryField);
  field.metadata = [field.mandatoryField, ...field.relationFields];
  field.repeatable = field.kind === 'group' || field.repeatable;
}

/** Angular's REGEX_FIELD_VALIDATOR: "/pattern/flags" or a bare pattern. */
export function fieldRegex(regex) {
  if (!regex) {
    return null;
  }
  const m = /^\/(.+)\/([gimsuy]*)$/.exec(regex);
  try {
    return m ? new RegExp(m[1], m[2].replace('g', '')) : new RegExp(regex);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null; // a broken pattern in the configuration: no client validation, DSpace still checks
    }
    throw error;
  }
}

/** Is this an authority of a relationship (virtual metadata, "virtual::<relationship id>")? */
export function isVirtual(value) {
  return typeof value?.authority === 'string' && value.authority.startsWith('virtual::');
}

/** The relationship id of a virtual value. */
export function virtualId(value) {
  return isVirtual(value) ? value.authority.slice('virtual::'.length) : null;
}

/**
 * Values of a field in the section data (in DSpace order), each with the
 * metadata it belongs to (qualdrop fields mix several metadata).
 */
export function fieldValues(field, data) {
  const out = [];
  const names = field.metadata.length ? field.metadata : [];
  for (const metadata of names) {
    const list = [...(data?.[metadata] ?? [])].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
    list.forEach((v, index) => out.push({ ...v, metadata, index }));
  }
  return out;
}

/** Is a field visible for the type value (type-bind)? */
export function typeBound(field, typeValues) {
  if (!field.typeBind?.length) {
    return true;
  }
  return [typeValues].flat().filter(Boolean).some((v) => field.typeBind.includes(v));
}

/**
 * Values of the type-bind field (submit.type-bind.field, dc.type) from the
 * data of all sections.
 */
export function typeValuesFrom(sections, typeField = 'dc.type') {
  for (const data of Object.values(sections ?? {})) {
    if (data && typeof data === 'object' && Array.isArray(data[typeField])) {
      return data[typeField].map((v) => v.value);
    }
  }
  return [];
}

// ---- reading the posted form ------------------------------------------------

/** Name of an input of a field: m.<section>.<key>.<part> (rows repeat the same names). */
export function inputName(sectionId, key, part) {
  return `m.${sectionId}.${key}.${part}`;
}

/** Joins the year, month and day inputs of a date into YYYY[-MM[-DD]] ('' when no year). */
export function joinDate(y, m, d) {
  const year = String(y ?? '').trim();
  if (!/^\d{1,4}$/.test(year)) {
    return year ? null : '';
  }
  let out = year.padStart(4, '0');
  const month = String(m ?? '').trim();
  if (month) {
    if (!/^\d{1,2}$/.test(month) || Number(month) < 1 || Number(month) > 12) {
      return null;
    }
    out += `-${month.padStart(2, '0')}`;
    const day = String(d ?? '').trim();
    if (day) {
      if (!/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 31) {
        return null;
      }
      out += `-${day.padStart(2, '0')}`;
    }
  }
  return out;
}

/** Splits a stored date into its parts. */
export function splitDate(value) {
  const m = /^(\d{1,4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(String(value ?? ''));
  return m ? { y: m[1], m: m[2] ? String(Number(m[2])) : '', d: m[3] ? String(Number(m[3])) : '' } : { y: '', m: '', d: '' };
}

/** Angular's concat models: name "Last, First", series "Series; Number". */
export const SEPARATOR = { name: ', ', 'lookup-name': ', ', series: '; ' };

export function joinParts(kind, first, second) {
  const a = String(first ?? '').trim();
  const b = String(second ?? '').trim();
  if (a && b) {
    return `${a}${SEPARATOR[kind]}${b}`;
  }
  return a || b;
}

export function splitParts(kind, value) {
  const sep = SEPARATOR[kind];
  const text = String(value ?? '');
  const i = text.indexOf(sep.trim());
  if (i < 0) {
    return [text, ''];
  }
  return [text.slice(0, i).trim(), text.slice(i + 1).trim()];
}

/**
 * The values of one field as posted: [{ value, language, authority, confidence, metadata, securityLevel }].
 * Rows repeat the same input names, so the parts line up by position.
 * Returns { values, invalid } (invalid: a date that is not a date).
 * positional: one entry per posted row, null for an empty one (rows of a group).
 */
export function readField(field, sectionId, form, { positional = false } = {}) {
  const get = (part) => form.getAll(inputName(sectionId, field.key, part));
  const values = [];
  let invalid = false;
  const authorities = get('a');
  const originals = get('o');
  const confidences = get('c');
  const languages = get('l');
  const levels = get('s');
  const security = (i) => postedSecurityLevel(field.securityLevels, levels[i])
    ?? (field.securityLevels?.length === 1 ? field.securityLevels[0] : null);
  const empty = () => {
    if (positional) {
      values.push(null);
    }
  };
  const push = (value, i, metadata = field.metadata[0]) => {
    const text = String(value ?? '').trim();
    if (!text) {
      empty();
      return;
    }
    // an authority stays only with the value it was chosen for
    const keep = authorities[i] && originals[i] === text;
    values.push({
      value: text,
      language: languages[i] || null,
      authority: keep ? authorities[i] : null,
      confidence: keep ? Number(confidences[i] ?? 600) : -1,
      metadata,
      securityLevel: security(i),
    });
  };
  const entry = (v, i) => {
    // option values carry the authority: "<authority>\u001f<value>"
    const cut = v.indexOf('\u001f');
    const authority = cut >= 0 ? v.slice(0, cut) : '';
    const value = cut >= 0 ? v.slice(cut + 1) : v;
    if (!value) {
      empty(); // an entry with an empty value ("N/A") means no value
      return;
    }
    values.push({
      value, language: languages[i] || null, authority: authority || null, confidence: authority ? 600 : -1, metadata: field.metadata[0], securityLevel: security(i),
    });
  };
  switch (field.kind) {
    case 'date': {
      const ys = get('y');
      const ms = get('mo');
      const ds = get('d');
      ys.forEach((y, i) => {
        const joined = joinDate(y, ms[i], ds[i]);
        if (joined === null) {
          invalid = true;
          empty();
          return;
        }
        push(joined, i);
      });
      break;
    }
    case 'name':
    case 'lookup-name':
    case 'series': {
      const firsts = get('p1');
      const seconds = get('p2');
      firsts.forEach((p1, i) => push(joinParts(field.kind, p1, seconds[i]), i));
      break;
    }
    case 'qualdrop': {
      const quals = get('q');
      get('v').forEach((v, i) => {
        const metadata = field.metadata.includes(quals[i]) ? quals[i] : field.metadata[0];
        push(v, i, metadata);
      });
      break;
    }
    case 'dropdown':
      get('v').forEach(entry);
      break;
    case 'license': {
      // "other" (or an id no longer on the list): keep the stored values (values null)
      const wanted = chosenValues(field.licenses, form.get(inputName(sectionId, field.key, 'lic')) ?? OTHER, field.storeLanguage);
      if (!wanted) {
        return { values: null, invalid: false };
      }
      [[NAME_FIELD, wanted.name], [URI_FIELD, wanted.uri]].forEach(([metadata, value]) => {
        if (value) {
          values.push({
            value, language: null, authority: null, confidence: -1, metadata, securityLevel: security(0),
          });
        }
      });
      break;
    }
    case 'list':
      // checkboxes (repeatable) or radio buttons: the chosen vocabulary entries
      get('sel').forEach((v) => entry(v, -1));
      break;
    default:
      get('v').forEach((v, i) => push(v, i));
  }
  return { values, invalid };
}

/** Compares stored and posted values of a field (value, language, authority). */
export function sameValues(stored, posted) {
  if (stored.length !== posted.length) {
    return false;
  }
  return stored.every((s, i) => s.value === posted[i].value
    && (s.language ?? null) === (posted[i].language ?? null)
    && (s.authority ?? null) === (posted[i].authority ?? null)
    && (s.metadata ?? null) === (posted[i].metadata ?? null)
    && (s.securityLevel ?? null) === (posted[i].securityLevel ?? null));
}
