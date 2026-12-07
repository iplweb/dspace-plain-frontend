// The submission form model: what dspace-angular's FormBuilderService and
// its field parsers (src/app/shared/form/builder/parsers) make of a
// /api/config/submissionforms/<id> definition, without Angular's dynamic
// forms. Pure functions; the HTML is in fields.mjs.
//
// A field: { key, kind, metadata: [first metadata], selectable: [{metadata, label}],
//   label, hints, mandatory, mandatoryMessage, repeatable, regex, vocabulary, closed,
//   languageCodes, typeBind, relationship, visibility, style, readOnly }
// kind (Angular's parser for the input type):
//   onebox | qualdrop (onebox with several metadata) | textarea | date | dropdown | list
//   | name | series | lookup | lookup-name | tag | relation (selectableRelationship
//   without input type) | disabled (unknown input type)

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
  return 'disabled'; // group / inline-group / unknown: shown read-only
}

/**
 * Fields of a submission form, row by row, as Angular's RowParser keeps them
 * (fields hidden in this scope are dropped).
 * @returns {{ rows: object[][], fields: object[] }}
 */
export function parseForm(formConfig, { scope = SCOPE.workspace, readOnly = false } = {}) {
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
        selectable: selectable.map((s) => ({ metadata: s.metadata, label: s.label ?? s.metadata })),
        label: config.label ?? '',
        hints: config.hints ?? '',
        mandatory: Boolean(config.mandatory),
        mandatoryMessage: config.mandatoryMessage ?? null,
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
      };
      out.push(field);
      fields.push(field);
    }
    if (out.length) {
      rows.push(out);
    }
  }
  return { rows, fields };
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
 * The values of one field as posted: [{ value, language, authority, confidence, metadata }].
 * Rows repeat the same input names, so the parts line up by position.
 * Returns { values, invalid } (invalid: a date that is not a date).
 */
export function readField(field, sectionId, form) {
  const get = (part) => form.getAll(inputName(sectionId, field.key, part));
  const values = [];
  let invalid = false;
  const authorities = get('a');
  const originals = get('o');
  const confidences = get('c');
  const languages = get('l');
  const push = (value, i, metadata = field.metadata[0]) => {
    const text = String(value ?? '').trim();
    if (!text) {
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
    case 'dropdown': {
      // option values carry the authority: "<authority>\u001f<value>"
      get('v').forEach((v, i) => {
        if (!v) {
          return;
        }
        const cut = v.indexOf('\u001f');
        const authority = cut >= 0 ? v.slice(0, cut) : '';
        const value = cut >= 0 ? v.slice(cut + 1) : v;
        if (!value) {
          return; // an entry with an empty value ("N/A") means no value
        }
        values.push({
          value, language: languages[i] || null, authority: authority || null, confidence: authority ? 600 : -1, metadata: field.metadata[0],
        });
      });
      break;
    }
    case 'list': {
      // checkboxes (repeatable) or radio buttons: the chosen vocabulary entries
      const chosen = get('sel');
      chosen.forEach((v) => {
        const [authority, ...rest] = v.split('\u001f');
        const value = rest.join('\u001f');
        if (value) {
          values.push({
            value, language: null, authority: authority || null, confidence: authority ? 600 : -1, metadata: field.metadata[0],
          });
        }
      });
      break;
    }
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
    && (s.metadata ?? null) === (posted[i].metadata ?? null));
}
