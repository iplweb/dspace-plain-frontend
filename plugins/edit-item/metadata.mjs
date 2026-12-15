// The "Metadata" tab (dspace-angular dso-edit-metadata): change, add, remove
// and reorder values, their language, authority key and confidence; saved
// with the same JSON Patch (see patch.mjs). Values DSpace derives from
// relationships (authority "virtual::<id>") are shown read-only, as Angular
// disables their buttons. Works without JavaScript; edit.js moves values up
// and down and adds rows. With metadata security configured for the item's
// entity type (GET /api/core/securitysettings/<entityType>, as
// DsoEditMetadataComponent.getSecuritySettings), a field allowing more than
// one level gets the level switch (ds-edit-metadata-security). Above the
// table, "Licence" sets dc.rights and dc.rights.uri with one choice from the
// configured list (common/licenses.mjs); the raw values stay in the table.

import { createApi, list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import {
  hasSecurityChoice, securityLevelsFor, securitySelect, securitySettings, switchOptions,
} from '../common/metadata-security.mjs';
import { markdownEditor, useMarkdownEditor } from '../common/markdown-editor/index.mjs';
import { markdownEnabled } from '../common/markdown.mjs';
import {
  NAME_FIELD, OTHER, URI_FIELD, chosenValues, licenseSelect, recognize, useLicenseMessages,
} from '../common/licenses.mjs';
import { itemEditPage, loadItem, purgePages, sortedMetadata } from './common.mjs';
import { CONFIDENCES, buildPatch, isVirtual, metadataVersion, parseForm } from './patch.mjs';

const REGISTRY_TTL_MS = 10 * 60 * 1000;
const NEW_ROWS = 3;

const CONFIDENCE_NAMES = {
  '-1': 'unset', 0: 'novalue', 100: 'rejected', 200: 'failed', 300: 'notfound', 400: 'ambiguous', 500: 'uncertain', 600: 'accepted',
};

/** All metadata field names (schema.element.qualifier), for the "add value" field list. */
export function createRegistry(config) {
  let names = [];
  let at = 0;
  let loading = null;
  async function load() {
    const api = createApi({ rest: config.rest, publicRest: config.publicRest });
    const r = await api.get('/api/core/metadatafields?size=5000&embed=schema');
    names = list(r.body, 'metadatafields')
      .map((f) => [f._embedded?.schema?.prefix, f.element, f.qualifier].filter(Boolean).join('.'))
      .sort();
    at = Date.now();
  }
  return async function fieldNames() {
    if (Date.now() - at > REGISTRY_TTL_MS) {
      loading ??= load()
        .catch((error) => console.error('edit-item: metadata registry:', error.message))
        .finally(() => {
          loading = null;
        });
      if (!names.length) {
        await loading;
      }
    }
    return names;
  };
}

/** Rows of the form for the item as it is. */
export function rowsFromItem(item) {
  const existing = [];
  for (const field of Object.keys(item.metadata).sort()) {
    item.metadata[field].forEach((v, place) => existing.push({
      field,
      place,
      value: v.value,
      language: v.language,
      authority: v.authority ?? null,
      confidence: v.confidence ?? -1,
      order: place,
      remove: false,
      virtual: isVirtual(v),
      securityLevel: v.securityLevel ?? null,
    }));
  }
  return { existing, added: [] };
}

/** The item's licence against the list (common/licenses.mjs recognize), from its non-virtual values. */
export function itemLicense(list, metadata) {
  const values = (field) => (metadata?.[field] ?? []).filter((v) => !isVirtual(v)).map((v) => v.value);
  return recognize(list, values(NAME_FIELD), values(URI_FIELD));
}

/**
 * The "Licence" box above the table. choice: the posted option when the form
 * is shown again; "license0" carries the option the form started with, so the
 * server can tell that the editor changed it.
 */
function licenseBox(ctx, list, metadata, { choice, initial } = {}) {
  const { t } = ctx;
  const found = itemLicense(list, metadata);
  const start = initial ?? (found.kind === 'entry' ? found.entry.id : found.kind === 'other' ? OTHER : '');
  let shown = found;
  if (choice !== undefined && choice !== start) {
    const entry = list.find((e) => e.id === choice);
    shown = entry ? { kind: 'entry', entry } : choice === '' ? { kind: 'none' } : found;
  }
  const stored = [NAME_FIELD, URI_FIELD].flatMap((f) => (metadata?.[f] ?? []).map((v) => v.value)).filter(Boolean);
  return html`<fieldset class="edit-license">
<legend>${t('license.label')}</legend>
${licenseSelect(ctx, list, shown, { name: 'license', id: 'edit-license', describedby: 'edit-license-hint' })}
<input type="hidden" name="license0" value="${start}">
<p class="hint" id="edit-license-hint">${raw(t('license.hint', { name: '<code>dc.rights</code>', uri: '<code>dc.rights.uri</code>' }))} ${t('license.hint.raw')}</p>
${stored.length ? html`<p class="hint">${t('license.current')} ${stored.map((v, i) => html`${i ? ' · ' : ''}<code>${v}</code>`)}</p>` : ''}
</fieldset>`;
}

/**
 * The rows with the posted licence choice applied, when the editor changed it
 * (license differs from license0): the first value of dc.rights and of
 * dc.rights.uri becomes the chosen one, the others are removed, new rows for
 * the two fields are dropped. Otherwise the rows as posted.
 */
export function applyLicense(rows, list, form, lang) {
  const choice = form.get('license');
  if (choice === null || choice === form.get('license0')) {
    return rows;
  }
  const wanted = chosenValues(list, choice, lang);
  if (!wanted) {
    return rows; // "other" (keep it) or an entry no longer on the list
  }
  const existing = rows.existing.map((r) => ({ ...r }));
  const added = rows.added.filter((r) => r.field !== NAME_FIELD && r.field !== URI_FIELD);
  for (const [field, value] of [[NAME_FIELD, wanted.name], [URI_FIELD, wanted.uri]]) {
    const own = existing.filter((r) => r.field === field && !r.virtual).sort((a, b) => a.place - b.place);
    own.forEach((r, i) => {
      if (i === 0 && value) {
        Object.assign(r, {
          value, language: null, authority: null, confidence: -1, remove: false,
        });
      } else {
        r.remove = true;
      }
    });
    if (!own.length && value) {
      added.push({
        field, value, language: null, authority: null, confidence: undefined,
      });
    }
  }
  return { existing, added };
}

function confidenceSelect(ctx, name, value, label) {
  const current = Number(value ?? -1);
  return html`<select name="${name}" aria-label="${label}" title="${ctx.t(`ng:confidence.indicator.help-text.${CONFIDENCE_NAMES[current] ?? 'unknown'}`)}">
${CONFIDENCES.map((c) => html`<option value="${c}"${c === current ? raw(' selected') : ''}>${CONFIDENCE_NAMES[c]}</option>`)}</select>`;
}

/**
 * The level switch of a value, when its field allows a choice. The switch
 * starts at the value's level, else the first allowed one; for a new value
 * at the most restricted one (EditMetadataSecurityComponent, isNewMdField).
 * Angular only shows that start: the level is sent when the user changes the
 * switch (changeSecurityLevel). The hidden "<name>0" carries the level shown
 * first, so the server can tell a change without JavaScript.
 */
function securityCell(ctx, name, levels, { stored = null, posted, initial, isNew = false } = {}) {
  if (!hasSecurityChoice(levels)) {
    return '';
  }
  const options = switchOptions(levels).map((l) => l.value);
  const number = (text) => (text === undefined || text === null || text === '' ? null : Number(text));
  let first = number(initial) ?? (isNew ? levels[levels.length - 1] : stored ?? levels[0]);
  if (!options.includes(first)) {
    first = options[0]; // what the browser selects for a level the switch does not offer
  }
  const level = number(posted) ?? first;
  return html`${securitySelect(ctx, name, levels, level, { label: ctx.t('edit.security') })}<input type="hidden" name="${name}0" value="${first}">`;
}

export function metadataForm(ctx, item, rows, {
  version, fieldNames, error, security = null, licenses = [], license = {},
}) {
  const { t } = ctx;
  const levelsOf = (field) => securityLevelsFor(security, field);
  // the column is there when some field may get a switch (the default levels or a field's own)
  const anySecurity = security && (hasSecurityChoice(security.metadataSecurityDefault)
    || Object.values(security.metadataCustomSecurity ?? {}).some(hasSecurityChoice));
  const newLevels = security?.metadataSecurityDefault ?? [];
  const byField = new Map();
  for (const row of rows.existing) {
    byField.set(row.field, [...(byField.get(row.field) ?? []), row]);
  }
  const originals = item.metadata;
  const groups = [...byField.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([field, values]) => {
    const sorted = [...values].sort((a, b) => a.order - b.order || a.place - b.place);
    return html`<tbody class="field-group" data-field="${field}">
${sorted.map((r, i) => {
    const base = `m.${field}.${r.place}`;
    const head = i === 0 ? html`<th scope="rowgroup" rowspan="${sorted.length}">${field}</th>` : '';
    const virtual = r.virtual || isVirtual(originals[field]?.[r.place]);
    if (virtual) {
      return html`<tr class="virtual" title="${t('ng:item.edit.metadata.edit.buttons.virtual')}">
  ${head}
  <td><span class="virtual-value">${r.value}</span> <span class="badge">${t('edit.virtual')}</span></td>
  <td>${r.language ?? ''}</td>
  <td class="authority" colspan="2"><code>${r.authority}</code></td>
  <td class="order"><input type="hidden" name="${base}.order" value="${r.order}" disabled></td>
  ${anySecurity ? html`<td></td>` : ''}<td></td>
</tr>`;
    }
    const lines = Math.min(8, Math.max(1, Math.ceil(String(r.value).length / 70)));
    // the item page renders the abstract as Markdown when markdown.enabled: the Markdown editor
    const value = field === 'dc.description.abstract' && markdownEnabled(ctx.config)
      ? markdownEditor(ctx, {
        name: `${base}.value`, id: `md-${field}-${r.place}`.replace(/\./g, '-'), ariaLabel: `${field} ${i + 1}`,
        value: r.value, rows: Math.max(lines, 4), previewButton: false,
      })
      : html`<textarea name="${base}.value" rows="${lines}" aria-label="${field} ${i + 1}">${r.value}</textarea>`;
    return html`<tr class="${r.remove ? 'removed' : ''}">
  ${head}
  <td>${value}</td>
  <td><input name="${base}.language" value="${r.language ?? ''}" size="5" aria-label="${t('ng:item.edit.metadata.edit.language')}"></td>
  <td class="authority"><input name="${base}.authority" value="${r.authority ?? ''}" aria-label="${t('ng:item.edit.metadata.edit.authority.key')}"></td>
  <td class="confidence">${confidenceSelect(ctx, `${base}.confidence`, r.confidence, t('ng:audit.detail.metadata.confidence'))}</td>
  <td class="order"><input type="number" name="${base}.order" value="${r.order}" min="0" aria-label="${t('edit.order')}">
    <span class="js-only"><button type="button" data-move="-1" title="${t('edit.up')}" aria-label="${t('edit.up')}">↑</button><button type="button" data-move="1" title="${t('edit.down')}" aria-label="${t('edit.down')}">↓</button></span></td>
  ${anySecurity ? html`<td class="security">${securityCell(ctx, `${base}.security`, levelsOf(field), { stored: r.securityLevel ?? null, posted: r.security, initial: r.security0 })}</td>` : ''}
  <td><label class="remove"><input type="checkbox" name="${base}.remove"${r.remove ? raw(' checked') : ''}> ${t('ng:item.edit.metadata.edit.buttons.remove')}</label></td>
</tr>`;
  })}</tbody>`;
  });
  const added = rows.added.length ? rows.added : [];
  const newRows = [...added, ...Array.from({ length: Math.max(NEW_ROWS - added.length, 1) }, () => ({ field: '', value: '', language: null }))];
  return html`<form method="post" class="edit-metadata" data-edit-metadata>
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="version" value="${version}">
${error ? html`<div class="form-error ui-errors" role="alert">${error}</div>` : ''}
${licenses.length ? licenseBox(ctx, licenses, item.metadata, license) : ''}
${groups.length ? '' : html`<p class="empty">${t('ng:item.edit.metadata.empty')}</p>`}
<table class="edit-table">
<thead><tr><th>${t('ng:item.edit.metadata.headers.field')}</th><th>${t('ng:item.edit.metadata.headers.value')}</th><th>${t('ng:item.edit.metadata.headers.language')}</th><th>${t('ng:item.edit.metadata.headers.authority')}</th><th>${t('edit.confidence')}</th><th>${t('edit.order')}</th>${anySecurity ? html`<th>${t('edit.security')}</th>` : ''}<th></th></tr></thead>
${groups}
</table>
<h2>${t('edit.add')}</h2>
<table class="edit-table new-values">
<thead><tr><th>${t('ng:item.edit.metadata.headers.field')}</th><th>${t('ng:item.edit.metadata.headers.value')}</th><th>${t('ng:item.edit.metadata.headers.language')}</th><th>${t('ng:item.edit.metadata.headers.authority')}</th>${hasSecurityChoice(newLevels) ? html`<th>${t('edit.security')}</th>` : ''}</tr></thead>
<tbody data-new-rows>
${newRows.map((r, k) => html`<tr>
  <td><input name="n.${k}.field" value="${r.field}" list="metadata-fields" placeholder="dc.subject" aria-label="${t('ng:item.edit.metadata.metadatafield')}" autocomplete="off"></td>
  <td><textarea name="n.${k}.value" rows="1" aria-label="${t('ng:item.edit.metadata.edit.value')}">${r.value}</textarea></td>
  <td><input name="n.${k}.language" value="${r.language ?? ''}" size="5" aria-label="${t('ng:item.edit.metadata.edit.language')}"></td>
  <td><input name="n.${k}.authority" value="${r.authority ?? ''}" aria-label="${t('ng:item.edit.metadata.edit.authority.key')}"></td>
  ${hasSecurityChoice(newLevels) ? html`<td class="security">${securityCell(ctx, `n.${k}.security`, newLevels, { posted: r.security, initial: r.security0, isNew: true })}</td>` : ''}
</tr>`)}
</tbody></table>
<p class="js-only"><button type="button" class="button secondary" data-add-row>${t('edit.add.row')}</button></p>
<datalist id="metadata-fields">${fieldNames.map((n) => html`<option value="${n}">`)}</datalist>
${ctx.slot('item.edit.metadata', item)}
<div class="actions">
  <button type="submit" class="button">${t('ng:item.edit.metadata.save-button')}</button>
  <a class="button secondary" href="${ctx.url.pathname}">${t('edit.discard')}</a>
</div>
</form>`;
}

export function registerMetadata(app) {
  useMarkdownEditor(app);
  useLicenseMessages(app);
  const licenses = app.config.licenses ?? [];
  const fieldNames = createRegistry(app.config);
  app.pageScript('edit-metadata', new URL('./edit.js', import.meta.url));

  async function load(ctx) {
    // allLanguages: the default projection hides values in other languages than
    // the request's, and patch indexes count every value of a field
    const { item, can } = await loadItem(ctx, { need: ['canEditMetadata'] });
    item.metadata = sortedMetadata(item.metadata);
    // DsoEditMetadataComponent.getSecuritySettings: by the item's entity type
    const security = await securitySettings(ctx.api, item.entityType);
    return { item, can, security };
  }

  async function page(ctx, item, can, rows, {
    error, status, security, license,
  } = {}) {
    const names = await fieldNames();
    return itemEditPage(ctx, item, can, {
      tab: 'metadata',
      status,
      scripts: ['edit-metadata'],
      body: metadataForm(ctx, item, rows, {
        version: metadataVersion(item.metadata), fieldNames: names, error, security, licenses, license,
      }),
    });
  }

  app.route('/items/:id/edit/metadata', async (ctx) => {
    const { item, can, security } = await load(ctx);
    if (ctx.req.method !== 'POST') {
      return page(ctx, item, can, rowsFromItem(item), { security });
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    if (form.get('version') !== metadataVersion(item.metadata)) {
      return page(ctx, item, can, rowsFromItem(item), { error: t('edit.error.conflict'), status: 409, security });
    }
    const posted = parseForm(form);
    // the posted licence, to show the form again as it was sent
    const license = form.get('license') === null ? {} : { choice: form.get('license'), initial: form.get('license0') ?? undefined };
    const rows = applyLicense(posted, licenses, form, ctx.config.languages?.[0]);
    const { operations, errors } = buildPatch(item.metadata, rows, { security });
    if (errors.length) {
      const text = errors.map((e) => t(`edit.error.${e.message}`, { field: e.field })).join(' ');
      return page(ctx, item, can, { ...posted, existing: mergeVirtual(item, posted.existing) }, {
        error: text, status: 422, security, license,
      });
    }
    if (!operations.length) {
      ctx.flash(t('edit.nochanges'));
      ctx.redirect(ctx.url.pathname);
    }
    const result = await ctx.api.patch(`/api/core/items/${item.uuid}`, operations);
    if (!result.ok) {
      const { error } = result;
      return page(ctx, item, can, { ...posted, existing: mergeVirtual(item, posted.existing) }, {
        error: t('edit.error.dspace', { status: error.status, message: error.formMessage(t) }),
        status: error.status >= 400 && error.status < 500 ? error.status : 502,
        security,
        license,
      });
    }
    purgePages(ctx, item.uuid);
    ctx.flash(t('ng:item.edit.metadata.notifications.saved.content'), 'success');
    ctx.redirect(ctx.url.pathname);
    return null;
  }, { methods: ['POST'], cache: false });
}

/** Posted rows plus the (unposted) virtual values, to show the form again. */
export function mergeVirtual(item, existing) {
  const out = [...existing];
  for (const [field, values] of Object.entries(item.metadata)) {
    values.forEach((v, place) => {
      if (isVirtual(v)) {
        out.push({
          field, place, value: v.value, language: v.language, authority: v.authority, confidence: v.confidence, order: place, virtual: true,
        });
      }
    });
  }
  return out;
}
