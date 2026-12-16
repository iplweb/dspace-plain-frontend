// The "Licence" tab of item editing (plain's own; Angular has only the raw
// values in the metadata tab): one choice from the configured list
// (common/licenses.mjs) sets dc.rights (the licence's name) and dc.rights.uri
// (its address) together, adding them when the item has none, and removes
// other values of the two; "no licence" removes both. A licence not on the
// list is shown as "Other: …" and kept while it stays chosen. Saved with the
// same JSON Patch as the metadata tab (patch.mjs). The tab is there only when
// the list is not empty.

import { html, raw } from '../../src/core/html.mjs';
import {
  NAME_FIELD, NONE, OTHER, URI_FIELD, chosenValues, entryText, optionValue, recognize, useLicenseMessages,
} from '../common/licenses.mjs';
import { itemEditPage, loadItem, purgePages, sortedMetadata } from './common.mjs';
import { rowsFromItem } from './metadata.mjs';
import { buildPatch, isVirtual, metadataVersion } from './patch.mjs';

/** The item's licence against the list (recognize), from its non-virtual values. */
export function itemLicense(list, metadata) {
  const values = (field) => (metadata?.[field] ?? []).filter((v) => !isVirtual(v)).map((v) => v.value);
  return recognize(list, values(NAME_FIELD), values(URI_FIELD));
}

/**
 * The rows of the two fields with a new choice applied: the first value of
 * dc.rights and of dc.rights.uri becomes the chosen one (added when there is
 * none), the others are removed. rows: { existing, added } as the metadata tab
 * builds them. form: license (the choice), license0 (the choice it started
 * with); the rows as they are when the choice did not change, or for "other".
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

/** The JSON Patch for a choice (an option value) on the item as it is. */
export function licensePatch(item, list, choice, lang) {
  const start = optionValue(itemLicense(list, item.metadata));
  const rows = rowsFromItem(item);
  const own = { existing: rows.existing.filter((r) => (r.field === NAME_FIELD || r.field === URI_FIELD) && !r.virtual), added: [] };
  const form = new URLSearchParams({ license: choice, license0: start });
  return buildPatch(item.metadata, applyLicense(own, list, form, lang));
}

function choiceRow(name, value, checked, label, detail = '') {
  return html`<li><label><input type="radio" name="${name}" value="${value}"${checked ? raw(' checked') : ''}>
  <span class="license-text">${label}${detail ? html`<br><code>${detail}</code>` : ''}</span></label></li>`;
}

/** The tab's form. choice: the option to show chosen (else the stored licence). */
export function licenseForm(ctx, item, list, { choice, error } = {}) {
  const { t } = ctx;
  const found = itemLicense(list, item.metadata);
  const current = choice ?? optionValue(found);
  const stored = [NAME_FIELD, URI_FIELD].flatMap((f) => (item.metadata?.[f] ?? []).map((v) => v.value)).filter(Boolean);
  const other = found.kind === 'other'
    ? t('license.other', { value: [found.name, found.uri && `(${found.uri})`].filter(Boolean).join(' ') })
    : '';
  return html`<form method="post" class="edit-license">
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="version" value="${metadataVersion(item.metadata)}">
${error ? html`<div class="form-error ui-errors" role="alert">${error}</div>` : ''}
<fieldset aria-describedby="edit-license-hint">
<legend>${t('license.label')}</legend>
<p class="hint" id="edit-license-hint">${raw(t('license.hint', { name: '<code>dc.rights</code>', uri: '<code>dc.rights.uri</code>' }))}</p>
<ul class="license-choices">
${list.map((e) => choiceRow('license', e.id, current === e.id, entryText(e, ctx.lang), e.uri ?? ''))}
${found.kind === 'other' ? choiceRow('license', OTHER, current === OTHER, other) : ''}
${choiceRow('license', NONE, current === NONE, t('license.none.choice'))}
</ul>
</fieldset>
<p class="hint">${stored.length
    ? html`${t('license.current')} ${stored.map((v, i) => html`${i ? ' · ' : ''}<code>${v}</code>`)}`
    : t('license.current.none')}</p>
<div class="actions">
  <button type="submit" class="button">${t('ng:item.edit.metadata.save-button')}</button>
</div>
</form>`;
}

export function registerLicense(app) {
  useLicenseMessages(app);
  const list = app.config.licenses ?? [];
  if (!list.length) {
    return;
  }

  async function load(ctx) {
    const { item, can } = await loadItem(ctx, { need: ['canEditMetadata'] });
    item.metadata = sortedMetadata(item.metadata);
    return { item, can };
  }
  const page = (ctx, item, can, o = {}) => itemEditPage(ctx, item, can, {
    tab: 'license', title: 'license.label', status: o.status, body: licenseForm(ctx, item, list, o),
  });

  app.route('/items/:id/edit/license', async (ctx) => {
    const { item, can } = await load(ctx);
    if (ctx.req.method !== 'POST') {
      return page(ctx, item, can);
    }
    const { t } = ctx;
    const form = await ctx.readForm();
    if (form.get('version') !== metadataVersion(item.metadata)) {
      return page(ctx, item, can, { error: t('edit.error.conflict'), status: 409 });
    }
    const choice = form.get('license') ?? optionValue(itemLicense(list, item.metadata));
    const { operations } = licensePatch(item, list, choice, ctx.config.languages?.[0]);
    if (!operations.length) {
      ctx.flash(t('edit.nochanges'));
      ctx.redirect(ctx.url.pathname);
    }
    const result = await ctx.api.patch(`/api/core/items/${item.uuid}`, operations);
    if (!result.ok) {
      const { error } = result;
      return page(ctx, item, can, {
        choice,
        error: t('edit.error.dspace', { status: error.status, message: error.formMessage(t) }),
        status: error.status >= 400 && error.status < 500 ? error.status : 502,
      });
    }
    purgePages(ctx, item.uuid);
    ctx.flash(t('ng:item.edit.metadata.notifications.saved.content'), 'success');
    ctx.redirect(ctx.url.pathname);
    return null;
  }, { methods: ['POST'], cache: false });
}
