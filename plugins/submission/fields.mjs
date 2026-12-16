// HTML of the submission form fields (dspace-angular's ds-dynamic-form-ui
// controls), server-rendered. Every row of a field repeats the same input
// names (m.<section>.<key>.<part>), so rows can be added and removed in the
// browser and are read back by position (model.readField). Without
// JavaScript a repeatable field shows one empty row more; emptying a row
// removes its value.

import { html, raw } from '../../src/core/html.mjs';
import { fieldId } from '../../src/ui/index.mjs';
import {
  NAME_FIELD, URI_FIELD, licenseSelect, recognize,
} from '../common/licenses.mjs';
import { markdownEditor } from '../common/markdown-editor/index.mjs';
import { markdownEnabled } from '../common/markdown.mjs';
import { hasSecurityChoice, initialSecurityLevel, securitySelect } from '../common/metadata-security.mjs';
import { ROW_PART, hasVirtualValues, storedRows } from './group.mjs';
import {
  fieldValues, inputName, isVirtual, splitDate, splitParts, typeBound, virtualId,
} from './model.mjs';

const SEP = '\u001f';

/** Option value of a vocabulary entry (authority and value; dropdowns and lists). */
export function entryOption(entry) {
  return `${entry.authority ?? ''}${SEP}${entry.value}`;
}

function labelOf(field) {
  return field.label || field.metadata[0] || field.key;
}

function controlId(sectionId, field, part = 'v') {
  return fieldId(`${sectionId}-${field.key}-${part}`);
}

function hiddenAuthority(name, v) {
  return html`<input type="hidden" name="${name('a')}" value="${v.authority && !isVirtual(v) ? v.authority : ''}"><input type="hidden" name="${name('o')}" value="${v.authority ? v.value : ''}"><input type="hidden" name="${name('c')}" value="${v.authority ? (v.confidence ?? 600) : ''}">`;
}

function languageSelect(ctx, field, name, v, id) {
  if (!field.languageCodes?.length) {
    return '';
  }
  return html`<select name="${name('l')}" class="subm-lang" aria-label="${ctx.t('subm.language')}"${id ? html` id="${id}-l"` : ''}${field.readOnly ? raw(' disabled') : ''}>
<option value=""></option>
${field.languageCodes.map((l) => html`<option value="${l.code}"${l.code === v.language ? raw(' selected') : ''}>${l.display}</option>`)}
</select>`;
}

/**
 * The security level of a value: the switch when the field allows a choice
 * (ds-edit-metadata-security), else a hidden input that keeps the level.
 */
export function securityControl(ctx, name, field, v) {
  const level = initialSecurityLevel(field.securityLevels, v);
  if (hasSecurityChoice(field.securityLevels)) {
    return securitySelect(ctx, name('s'), field.securityLevels, level, { label: ctx.t('subm.security'), readOnly: field.readOnly });
  }
  return html`<input type="hidden" name="${name('s')}" value="${level ?? ''}">`;
}

/** The field item pages render as Markdown when markdown.enabled (Angular's ds-item-page-abstract-field). */
export const MARKDOWN_FIELD = 'dc.description.abstract';

/** The controls of one row (one value) of a field. */
function rowControls(ctx, sectionId, field, v, index, opts) {
  const name = (part) => inputName(sectionId, field.key, part);
  const id = index === 0 ? controlId(sectionId, field) : `${controlId(sectionId, field)}-${index}`;
  const ro = field.readOnly ? raw(' readonly') : '';
  const label = labelOf(field);
  const required = field.mandatory && index === 0 && !field.repeatable ? raw(' required') : '';
  const pattern = field.regex && opts.pattern ? html` pattern="${opts.pattern}"` : '';
  const vocab = field.vocabulary ? html` data-vocab="${field.vocabulary}" data-section="${sectionId}" data-key="${field.key}" autocomplete="off"${field.closed ? raw(' data-vocab-closed') : ''}` : '';
  switch (field.kind) {
    case 'textarea':
      if (field.metadata[0] === MARKDOWN_FIELD && markdownEnabled(ctx.config) && !field.readOnly) {
        // the item page renders the abstract as Markdown (Angular's enableMarkdown): the Markdown editor
        return html`${markdownEditor(ctx, {
          name: name('v'), id, ariaLabel: label, value: v.value ?? '', rows: 6, previewButton: false, required: Boolean(required),
        })}${hiddenAuthority(name, v)}${languageSelect(ctx, field, name, v)}`;
      }
      return html`<textarea name="${name('v')}" id="${id}" rows="4" aria-label="${label}"${ro}${required}>${v.value ?? ''}</textarea>${hiddenAuthority(name, v)}${languageSelect(ctx, field, name, v)}`;
    case 'date': {
      const d = splitDate(v.value);
      return html`<span class="subm-date">
<input type="number" name="${name('y')}" id="${id}" value="${d.y}" min="0" max="9999" placeholder="${ctx.t('ng:form.date-picker.placeholder.year')}" aria-label="${label}: ${ctx.t('ng:form.date-picker.placeholder.year')}"${ro}${required}>
<input type="number" name="${name('mo')}" value="${d.m}" min="1" max="12" placeholder="${ctx.t('ng:form.date-picker.placeholder.month')}" aria-label="${ctx.t('ng:form.date-picker.placeholder.month')}"${ro}>
<input type="number" name="${name('d')}" value="${d.d}" min="1" max="31" placeholder="${ctx.t('ng:form.date-picker.placeholder.day')}" aria-label="${ctx.t('ng:form.date-picker.placeholder.day')}"${ro}>
</span>`;
    }
    case 'name':
    case 'lookup-name':
    case 'series': {
      const [p1, p2] = splitParts(field.kind, v.value);
      const labels = field.kind === 'series'
        ? (field.labelParts ?? [label, ''])
        : [ctx.t('ng:form.last-name'), ctx.t('ng:form.first-name')];
      return html`<span class="subm-pair">
<input type="text" name="${name('p1')}" id="${id}" value="${p1}" placeholder="${labels[0]}" aria-label="${labels[0] || label}"${ro}${required}${field.kind === 'lookup-name' ? vocab : ''}>
<input type="text" name="${name('p2')}" value="${p2}" placeholder="${labels[1]}" aria-label="${labels[1] || label}"${ro}>
</span>${hiddenAuthority(name, v)}`;
    }
    case 'qualdrop':
      return html`<span class="subm-qualdrop">
<select name="${name('q')}" aria-label="${label}"${field.readOnly ? raw(' disabled') : ''}>
${field.selectable.map((s) => html`<option value="${s.metadata}"${s.metadata === (v.metadata ?? field.metadata[0]) ? raw(' selected') : ''}>${s.label}</option>`)}
</select>
<input type="text" name="${name('v')}" id="${id}" value="${v.value ?? ''}" aria-label="${label}"${ro}${pattern}>
</span>${hiddenAuthority(name, v)}${languageSelect(ctx, field, name, v)}`;
    case 'dropdown': {
      const entries = opts.entries ?? [];
      const current = v.value ? `${v.authority && !isVirtual(v) ? v.authority : ''}${SEP}${v.value}` : '';
      const known = entries.some((e) => entryOption(e) === current || e.value === v.value);
      return html`<select name="${name('v')}" id="${id}" aria-label="${label}"${field.readOnly ? raw(' disabled') : ''}${required}>
<option value=""></option>
${!known && v.value ? html`<option value="${current}" selected>${v.display ?? v.value}</option>` : ''}
${entries.map((e) => {
    const value = entryOption(e);
    const selected = known && e.value === v.value;
    return html`<option value="${value}"${selected ? raw(' selected') : ''}>${e.display ?? e.value}</option>`;
  })}
</select>${languageSelect(ctx, field, name, v)}`;
    }
    default: {
      // onebox, lookup, tag: a text box (with a vocabulary: suggestions while typing)
      return html`<input type="text" name="${name('v')}" id="${id}" value="${v.value ?? ''}" aria-label="${label}"${ro}${required}${pattern}${vocab}${v.authority && !isVirtual(v) ? html` data-authority="${v.authority}"` : ''}>${hiddenAuthority(name, v)}${languageSelect(ctx, field, name, v)}`;
    }
  }
}

/**
 * Plugin content in a row of a field (slot submission.field.row), only in the
 * submission form (opts.rowSlot: { kind, id } of the submission; the file
 * editor passes none). index: the row's position among the field's plain
 * values ('N' in the template of new rows); group: a cell of a group row.
 */
function rowSlot(ctx, opts, sectionId, field, value, index, group = false) {
  return opts.rowSlot ? ctx.slot('submission.field.row', {
    ...opts.rowSlot, sectionId, field, value, index, group,
  }) : '';
}

/** Checkboxes (repeatable) or radio buttons of a "list" field. */
function listControls(ctx, sectionId, field, values, entries) {
  const name = inputName(sectionId, field.key, 'sel');
  const chosen = new Set(values.map((v) => v.value));
  const type = field.repeatable ? 'checkbox' : 'radio';
  return html`<div class="subm-list" role="${type === 'radio' ? 'radiogroup' : 'group'}">
${entries.map((e, i) => {
    const id = `${controlId(sectionId, field)}-${i}`;
    return html`<label class="subm-option" for="${id}"><input type="${type}" name="${name}" id="${id}" value="${entryOption(e)}"${chosen.has(e.value) ? raw(' checked') : ''}${field.readOnly ? raw(' disabled') : ''}> ${e.display ?? e.value}</label>`;
  })}
${!field.repeatable && !field.mandatory ? html`<label class="subm-option"><input type="radio" name="${name}" value=""${chosen.size ? '' : raw(' checked')}${field.readOnly ? raw(' disabled') : ''}> —</label>` : ''}
</div>`;
}

/** Relationships shown in a field (virtual metadata), each with "remove". */
function virtualValues(ctx, sectionId, field, virtuals, readOnly) {
  if (!virtuals.length) {
    return '';
  }
  return html`<ul class="subm-relations">${virtuals.map((v) => html`<li><span class="subm-chip">${v.display ?? v.value}</span>${readOnly ? '' : html` <button type="submit" class="button small secondary" name="_action" value="relremove:${virtualId(v)}" formnovalidate aria-label="${ctx.t('ng:form.remove')} ${v.value}">${ctx.t('ng:form.remove')}</button>`}</li>`)}</ul>`;
}


/** Field kinds that get the vocabulary page (lookup or tree). */
const VOCAB_KINDS = ['onebox', 'tag', 'lookup', 'lookup-name', 'qualdrop'];
/**
 * One field of a submission form.
 * opts: { values (stored), errors: [text], entries (vocabulary entries for
 *   dropdown/list), typeValues, hierarchical (vocabulary is a tree), pattern,
 *   autosave (data-autosave trigger: "always" | "value") }
 */
export function renderField(ctx, sectionId, field, opts = {}) {
  const { t } = ctx;
  const all = opts.values ?? [];
  const virtuals = all.filter(isVirtual);
  const plain = all.filter((v) => !isVirtual(v));
  const visible = typeBound(field, opts.typeValues ?? []);
  const errors = opts.errors ?? [];
  const id = controlId(sectionId, field);
  const bind = field.typeBind?.length ? html` data-type-bind="${field.typeBind.join('|')}"` : '';
  const typeField = field.metadata.includes(opts.typeField ?? 'dc.type') ? raw(' data-type-field') : '';
  const req = field.mandatory ? html` <span class="ui-req" aria-hidden="true">*</span>` : '';
  const cls = `subm-field subm-${field.kind}${errors.length ? ' has-error' : ''}${field.style ? ` ${field.style.replace(/[^\w -]/g, '')}` : ''}`;
  const note = html`<div class="ui-note" id="${id}-note">${errors.map((e) => html`<span class="ui-error">${e}</span>`)}${field.hints ? html`<span class="ui-hint">${raw(field.hints.replace(/&nbsp;/g, ' ').replace(/[<>]/g, ''))}</span>` : ''}</div>`;
  // lookup buttons: vocabulary page (tree or search) and relationships
  const buttons = [];
  if (!field.readOnly && field.vocabulary && VOCAB_KINDS.includes(field.kind)) {
    buttons.push(html`<button type="submit" class="button small secondary" name="_action" value="vocab:${sectionId}:${field.key}" formnovalidate>${opts.hierarchical ? t('subm.vocab.browse') : t('ng:form.lookup')}</button>`);
  }
  if (!field.readOnly && field.relationship) {
    buttons.push(html`<button type="submit" class="button small secondary" name="_action" value="rel:${sectionId}:${field.key}" formnovalidate>${t('ng:form.lookup')}</button>`);
  }
  const head = html`<span class="subm-label" id="${id}-label">${labelOf(field)}${req}</span>`;
  let body;
  if (field.group) {
    body = html`${virtualValues(ctx, sectionId, field, virtuals, field.readOnly)}${groupBody(ctx, sectionId, field, opts)}`;
  } else if (field.kind === 'relation') {
    body = html`${virtualValues(ctx, sectionId, field, virtuals, field.readOnly)}${virtuals.length ? '' : html`<p class="muted subm-empty">${t('subm.relation.none')}</p>`}`;
  } else if (field.kind === 'list') {
    body = listControls(ctx, sectionId, field, plain, opts.entries ?? []);
  } else if (field.kind === 'license') {
    const of = (metadata) => plain.filter((v) => v.metadata === metadata).map((v) => v.value);
    const found = recognize(field.licenses, of(NAME_FIELD), of(URI_FIELD));
    body = html`<div class="ui-row subm-row">${licenseSelect(ctx, field.licenses, found, {
      name: inputName(sectionId, field.key, 'lic'), id, required: field.mandatory, disabled: field.readOnly, describedby: `${id}-note`,
    })}</div>`;
  } else {
    const rows = [...plain];
    const repeatable = field.repeatable || field.kind === 'tag';
    if (!rows.length || (repeatable && !field.readOnly)) {
      rows.push({ value: '' });
    }
    const name = (part) => inputName(sectionId, field.key, part);
    const row = (v, i) => html`<div class="ui-row subm-row" data-repeat-row>${rowControls(ctx, sectionId, field, v, i, opts)}${rowSlot(ctx, opts, sectionId, field, v, i)}${securityControl(ctx, name, field, v)}${repeatable && !field.readOnly ? html`<button type="button" class="ui-remove js-only" data-repeat-remove aria-label="${t('ng:form.remove')}" title="${t('ng:form.remove')}">×</button>` : ''}</div>`;
    body = html`${virtualValues(ctx, sectionId, field, virtuals, field.readOnly)}
${rows.map(row)}
${repeatable && !field.readOnly ? html`<template data-repeat-template>${row({ value: '' }, 'N')}</template>
<button type="button" class="button small secondary js-only" data-repeat-add>${t('ng:form.add')}</button>` : ''}`;
  }
  const autosave = opts.autosave ? html` data-autosave="${opts.autosave}"` : '';
  return html`<div class="${cls}" data-repeat data-field="${field.key}"${bind}${typeField}${autosave}${visible ? '' : raw(' hidden')} role="group" aria-labelledby="${id}-label"${errors.length || field.hints ? html` aria-describedby="${id}-note"` : ''}>
${head}
${body}
${buttons.length ? html`<div class="subm-buttons">${buttons}</div>` : ''}
${note}
</div>`;
}

/**
 * The rows of a group / inline-group field: one row per value of the group's
 * mandatory metadata with the related values beside it (Angular: chips and a
 * modal for "group", rows in place for "inline-group"; here both are rows in
 * place). Buttons move and remove rows (they post the form, so they work
 * without JavaScript); a repeatable group has one empty row more for a new
 * value, and with JavaScript "Add" adds more.
 */
function groupBody(ctx, sectionId, field, opts) {
  const { t } = ctx;
  const data = opts.data ?? {};
  const readOnly = field.readOnly || hasVirtualValues(field, data);
  const rows = storedRows(field, data);
  const repeatable = field.repeatable && !readOnly;
  if (!rows.length || repeatable) {
    rows.push({ id: '', cells: {} });
  }
  const main = field.group.find((f) => f.metadata[0] === field.mandatoryField);
  const cell = (inner, row, index) => {
    const v = row.cells[inner.metadata[0]] ?? { value: '' };
    const control = { ...inner, readOnly: inner.readOnly || readOnly };
    const name = (part) => inputName(sectionId, inner.key, part);
    // the mandatory value carries the row's language and security level (getRowValue)
    const isMain = inner === main;
    const shown = isMain ? control : { ...control, languageCodes: [] };
    const security = isMain ? securityControl(ctx, name, control, v) : '';
    // the vocabulary page for this cell (Angular's group modal has the field's
    // lookup / tree), for a stored row: the form is saved before the page opens,
    // so a new row would be stored under an id not known yet (type in it instead:
    // the suggestions come from the same vocabulary)
    const lookup = !control.readOnly && inner.vocabulary && VOCAB_KINDS.includes(inner.kind) && row.id && index !== 'N'
      ? html` <button type="submit" class="button small secondary" name="_action" value="vocab:${sectionId}:${field.key}|${inner.key}|${row.id}" formnovalidate>${opts.hierarchicalByField?.get(inner.key) ? t('subm.vocab.browse') : t('ng:form.lookup')}</button>`
      : '';
    return html`<div class="subm-group-cell" data-vocab-cell><span class="subm-group-label">${inner.label || inner.metadata[0]}${inner.mandatory ? html` <span class="ui-req" aria-hidden="true">*</span>` : ''}</span>
${rowControls(ctx, sectionId, shown, v, index, { entries: opts.entriesByField?.get(inner.key) ?? [], pattern: inner.regex ? patternAttr(inner.regex) : null })}${lookup}${control.readOnly ? '' : rowSlot(ctx, opts, sectionId, control, v, index, true)}${security}</div>`;
  };
  const buttons = (row, i, count) => {
    if (readOnly || !row.id) {
      return '';
    }
    const action = (op) => `grp:${sectionId}:${field.key}:${op}:${row.id}`;
    return html`<div class="subm-group-buttons">
${i > 0 ? html`<button type="submit" class="button small secondary" name="_action" value="${action('up')}" formnovalidate title="${t('subm.group.up')}" aria-label="${t('subm.group.up')}">↑</button>` : ''}
${i < count - 1 ? html`<button type="submit" class="button small secondary" name="_action" value="${action('down')}" formnovalidate title="${t('subm.group.down')}" aria-label="${t('subm.group.down')}">↓</button>` : ''}
<button type="submit" class="button small secondary" name="_action" value="${action('remove')}" formnovalidate title="${t('ng:form.remove')}" aria-label="${t('ng:form.remove')}">×</button>
</div>`;
  };
  const stored = rows.filter((r) => r.id).length;
  const row = (r, i) => html`<div class="ui-row subm-group-row" data-repeat-row>
<input type="hidden" name="${inputName(sectionId, field.key, ROW_PART)}" value="${r.id}">
${field.group.map((inner) => cell(inner, r, i))}
${buttons(r, i, stored)}${!r.id && repeatable ? html`<button type="button" class="ui-remove js-only" data-repeat-remove aria-label="${t('ng:form.remove')}" title="${t('ng:form.remove')}">×</button>` : ''}
</div>`;
  return html`${rows.map(row)}
${repeatable ? html`<template data-repeat-template>${row({ id: '', cells: {} }, 'N')}</template>
<button type="button" class="button small secondary js-only" data-repeat-add>${t('ng:form.group.add')}</button>` : ''}`;
}

/**
 * A submission-form section: rows of fields (Angular puts the fields of a row
 * side by side). opts as renderField plus errorsByField (key -> [texts]),
 * autosaveByField (key -> trigger, autosave.mjs fieldTriggers),
 * entriesByField (key -> entries), hierarchicalByField (key -> boolean),
 * rowSlot ({ kind, id }: rows render the submission.field.row slot).
 */
export function renderFormFields(ctx, sectionId, parsed, data, opts = {}) {
  return html`${parsed.rows.map((row) => html`<div class="subm-form-row${row.length > 1 ? ' subm-cols' : ''}">${row.map((field) => renderField(ctx, sectionId, field, {
    values: fieldValues(field, data),
    data,
    entriesByField: opts.entriesByField,
    hierarchicalByField: opts.hierarchicalByField,
    errors: opts.errorsByField?.get(field.key) ?? [],
    autosave: opts.autosaveByField?.get(field.key),
    entries: opts.entriesByField?.get(field.key),
    hierarchical: opts.hierarchicalByField?.get(field.key),
    typeValues: opts.typeValues,
    typeField: opts.typeField,
    pattern: field.regex ? patternAttr(field.regex) : null,
    rowSlot: opts.rowSlot,
  }))}</div>`)}`;
}

/** An HTML pattern attribute from a DSpace regex ("/…/flags" or bare), when it has no flags. */
export function patternAttr(regex) {
  const m = /^\/(.+)\/([a-z]*)$/.exec(regex);
  if (m) {
    return m[2] ? null : m[1];
  }
  return regex;
}
