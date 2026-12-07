// Editing items, for logged-in users with the rights to do it.
//
//   - item pages: an "Edit" menu above the page, shown only when DSpace grants
//     canEditMetadata (the features dspace-angular asks for its item context
//     menu are fetched in one request);
//   - /items/<id>/edit/metadata: dspace-angular's "Edit item → Metadata" tab —
//     change, add, remove and reorder values and their language; saved with the
//     same JSON Patch. The other tabs link to dspace-angular (config.angularUrl).
//
// Pages work without JavaScript; a little inline script adds rows and moves
// values up and down. Neither the script nor the CSS reaches anonymous pages.

import { readFileSync } from 'node:fs';

import { createApi, list, meta } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { isUuid } from '../../src/layout/util.mjs';
import messages from './messages.mjs';
import { buildPatch, metadataVersion, parseForm } from './patch.mjs';

const CSS = readFileSync(new URL('./edit.css', import.meta.url), 'utf8');
const JS = readFileSync(new URL('./edit.js', import.meta.url), 'utf8');
const REGISTRY_TTL_MS = 10 * 60 * 1000;
const NEW_ROWS = 3;

/** The features dspace-angular checks for an item's context menu and edit tabs. */
export const ITEM_FEATURES = [
  'canEditMetadata', 'canEditItem', 'canCreateVersion', 'canManageVersions', 'canManageBitstreamBundles',
  'canManageRelationships', 'canManageMappings', 'canMove', 'canDelete', 'canWithdrawItem', 'canReinstateItem',
  'canMakePrivate', 'canMakeDiscoverable', 'canClaimItem', 'canSynchronizeWithORCID', 'administratorOf',
];

/** Angular's edit tabs: [path, label key, feature that shows it]. */
const TABS = [
  ['status', 'edit.tab.status', 'canEditItem'],
  ['bitstreams', 'edit.tab.bitstreams', 'canManageBitstreamBundles'],
  ['metadata', 'edit.tab.metadata', 'canEditMetadata'],
  ['relationships', 'edit.tab.relationships', 'canManageRelationships'],
  ['versionhistory', 'edit.tab.versionhistory', 'canManageVersions'],
  ['mapper', 'edit.tab.mapper', 'canManageMappings'],
  ['curate', 'edit.tab.curate', 'administratorOf'],
  ['access-control', 'edit.tab.access', 'administratorOf'],
];

/** Granted features for one item, in a single request (authorizations/search/objects). */
export async function itemFeatures(api, uuid, features = ITEM_FEATURES) {
  const params = features.map((f) => `&feature=${f}`).join('');
  const r = await api.get(`/api/authz/authorizations/search/objects?type=core.items&uuid=${uuid}${params}`
    + `&embed=feature&size=${features.length}`);
  const granted = new Set();
  for (const a of list(r.body, 'authorizations')) {
    const id = a._embedded?.feature?.id ?? String(a.id).split('_')[1];
    if (id) {
      granted.add(id);
    }
  }
  return granted;
}

function angularUrl(ctx, path) {
  const base = ctx.config.angularUrl;
  return base ? `${base.replace(/\/$/, '')}${path}` : null;
}

/** All metadata field names (schema.element.qualifier), for the "add value" field list. */
function createRegistry(config) {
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

/** Each field's values in DSpace order (by place): the array index is the index JSON Patch uses. */
export function normalizeMetadata(metadata) {
  const out = {};
  for (const [field, values] of Object.entries(metadata ?? {})) {
    out[field] = [...values].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  }
  return out;
}

/** Rows of the form for the item as it is. */
function rowsFromItem(item) {
  const existing = [];
  for (const field of Object.keys(item.metadata).sort()) {
    item.metadata[field].forEach((v, place) => existing.push({
      field, place, value: v.value, language: v.language, order: place, remove: false,
    }));
  }
  return { existing, added: [] };
}

function metadataForm(ctx, item, rows, { version, fieldNames, error }) {
  const { t } = ctx;
  const byField = new Map();
  for (const row of rows.existing) {
    byField.set(row.field, [...(byField.get(row.field) ?? []), row]);
  }
  const groups = [...byField.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([field, values]) => {
    const sorted = [...values].sort((a, b) => a.order - b.order || a.place - b.place);
    return html`<tbody class="field-group" data-field="${field}">
${sorted.map((r, i) => {
    const base = `m.${field}.${r.place}`;
    const lines = Math.min(8, Math.max(1, Math.ceil(String(r.value).length / 70)));
    return html`<tr class="${r.remove ? 'removed' : ''}">
  ${i === 0 ? html`<th scope="rowgroup" rowspan="${sorted.length}">${field}</th>` : ''}
  <td><textarea name="${base}.value" rows="${lines}" aria-label="${field} ${i + 1}">${r.value}</textarea></td>
  <td><input name="${base}.language" value="${r.language ?? ''}" size="5" aria-label="${t('edit.lang')}"></td>
  <td class="order"><input type="number" name="${base}.order" value="${r.order}" min="0" aria-label="${t('edit.order')}">
    <span class="js-only"><button type="button" data-move="-1" title="${t('edit.up')}" aria-label="${t('edit.up')}">↑</button><button type="button" data-move="1" title="${t('edit.down')}" aria-label="${t('edit.down')}">↓</button></span></td>
  <td><label class="remove"><input type="checkbox" name="${base}.remove"${r.remove ? ' checked' : ''}> ${t('edit.remove')}</label></td>
</tr>`;
  })}</tbody>`;
  });
  const added = rows.added.length ? rows.added : [];
  const newRows = [...added, ...Array.from({ length: Math.max(NEW_ROWS - added.length, 1) }, () => ({ field: '', value: '', language: null }))];
  return html`<form method="post" class="edit-metadata" data-edit-metadata>
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="version" value="${version}">
${error ? html`<div class="form-error" role="alert">${error}</div>` : ''}
<table class="edit-table">
<thead><tr><th>${t('edit.field')}</th><th>${t('edit.value')}</th><th>${t('edit.lang')}</th><th>${t('edit.order')}</th><th></th></tr></thead>
${groups}
</table>
<h2>${t('edit.add')}</h2>
<table class="edit-table new-values">
<thead><tr><th>${t('edit.field')}</th><th>${t('edit.value')}</th><th>${t('edit.lang')}</th></tr></thead>
<tbody data-new-rows>
${newRows.map((r, k) => html`<tr>
  <td><input name="n.${k}.field" value="${r.field}" list="metadata-fields" placeholder="dc.subject" aria-label="${t('edit.field')}" autocomplete="off"></td>
  <td><textarea name="n.${k}.value" rows="1" aria-label="${t('edit.value')}">${r.value}</textarea></td>
  <td><input name="n.${k}.language" value="${r.language ?? ''}" size="5" aria-label="${t('edit.lang')}"></td>
</tr>`)}
</tbody></table>
<p class="js-only"><button type="button" class="button secondary" data-add-row>${t('edit.add.row')}</button></p>
<datalist id="metadata-fields">${fieldNames.map((n) => html`<option value="${n}">`)}</datalist>
<div class="actions">
  <button type="submit" class="button">${t('edit.save')}</button>
  <a class="button secondary" href="${ctx.url.pathname}">${t('edit.discard')}</a>
</div>
</form>`;
}

export default {
  name: 'edit-item',
  setup(app) {
    app.messages(messages);
    app.style(new URL('./toolbar.css', import.meta.url));
    const fieldNames = createRegistry(app.config);

    // Item pages: which actions this user has (only for logged-in users).
    app.hook('item.loaded', async (ctx, data) => {
      if (!ctx.user) {
        return;
      }
      ctx.itemActions = { item: data.item, can: await itemFeatures(ctx.api, data.item.uuid) };
    });

    app.slot('page.top', (ctx) => {
      const actions = ctx.itemActions;
      if (!actions || !actions.can.size) {
        return '';
      }
      const { t } = ctx;
      const { item, can } = actions;
      const links = [];
      if (can.has('canEditMetadata')) {
        links.push(html`<li><a href="/items/${item.uuid}/edit/metadata">${t('edit.menu.metadata')}</a></li>`);
      }
      for (const [path, label, feature] of TABS) {
        const href = path !== 'metadata' && can.has(feature) ? angularUrl(ctx, `/items/${item.uuid}/edit/${path}`) : null;
        if (href) {
          links.push(html`<li><a href="${href}">${t(label)} ↗</a></li>`);
        }
      }
      if (can.has('canCreateVersion') && angularUrl(ctx, '/')) {
        links.push(html`<li><a href="${angularUrl(ctx, `/items/${item.uuid}`)}">${t('edit.menu.version')} ↗</a></li>`);
      }
      if (!links.length) {
        return '';
      }
      return html`<div class="item-toolbar"><details class="menu edit-menu"><summary>${t('edit.menu')}</summary><ul>${links}</ul></details></div>`;
    }, { order: 10 });

    async function loadForEdit(ctx) {
      ctx.requireLogin();
      const id = ctx.params.id;
      if (!isUuid(id)) {
        ctx.fail(404);
      }
      // allLanguages: the default projection hides values in other languages than
      // the request's, and patch indexes count every value of a field
      const [found, can] = await Promise.all([
        ctx.api.get(`/api/core/items/${id}?projection=allLanguages`),
        itemFeatures(ctx.api, id, ['canEditMetadata', ...TABS.map(([, , f]) => f)]),
      ]);
      if (found.status === 401 || found.status === 403) {
        ctx.fail(403);
      }
      if (!found.ok || !found.body) {
        ctx.fail(404);
      }
      if (!can.has('canEditMetadata')) {
        ctx.fail(403);
      }
      const item = found.body;
      item.metadata = normalizeMetadata(item.metadata);
      return { item, can };
    }

    function page(ctx, item, can, rows, { error, status } = {}) {
      const { t } = ctx;
      const title = meta(item, 'dc.title') || item.name || item.uuid;
      const tabs = TABS.filter(([, , f]) => can.has(f)).map(([path, label]) => (path === 'metadata'
        ? html`<li><a aria-current="page" href="/items/${item.uuid}/edit/metadata">${t(label)}</a></li>`
        : angularUrl(ctx, '/') ? html`<li><a href="${angularUrl(ctx, `/items/${item.uuid}/edit/${path}`)}">${t(label)} ↗</a></li>` : ''));
      return fieldNames().then((names) => ({
        title: `${t('edit.title')}: ${title}`,
        status,
        bodyClass: 'page-edit-item',
        body: html`<style>${raw(CSS)}</style>
${ctx.c.breadcrumbs([{ href: `/items/${item.uuid}`, label: title }, { label: t('edit.title') }])}
<h1>${t('edit.title')}: ${title}</h1>
<nav class="edit-tabs" aria-label="${t('edit.tabs')}"><ul>
<li><a href="/items/${item.uuid}">${t('edit.tab.view')}</a></li>${tabs}</ul></nav>
${metadataForm(ctx, item, rows, { version: metadataVersion(item.metadata), fieldNames: names, error })}
<script>${raw(JS)}</script>`,
      }));
    }

    function purgeItemPages(ctx, uuid) {
      ctx.app.pageCache?.purge((key) => key.includes(uuid));
    }

    app.route('/items/:id/edit', (ctx) => ({ redirect: `/items/${ctx.params.id}/edit/metadata`, cacheable: false }));
    app.route('/entities/:type/:id/edit/:tab', (ctx) => ({ redirect: `/items/${ctx.params.id}/edit/${ctx.params.tab}`, cacheable: false }));

    app.route('/items/:id/edit/metadata', async (ctx) => {
      const { item, can } = await loadForEdit(ctx);
      if (ctx.req.method !== 'POST') {
        return page(ctx, item, can, rowsFromItem(item));
      }
      const { t } = ctx;
      const form = await ctx.readForm();
      if (form.get('version') !== metadataVersion(item.metadata)) {
        return page(ctx, item, can, rowsFromItem(item), { error: t('edit.error.conflict'), status: 409 });
      }
      const rows = parseForm(form);
      const { operations, errors } = buildPatch(item.metadata, rows);
      if (errors.length) {
        const text = errors.map((e) => t(`edit.error.${e.message}`, { field: e.field })).join(' ');
        return page(ctx, item, can, rows, { error: text, status: 422 });
      }
      if (!operations.length) {
        ctx.flash(t('edit.nochanges'));
        ctx.redirect(ctx.url.pathname);
      }
      const response = await ctx.dspace('PATCH', `/api/core/items/${item.uuid}`, {
        body: JSON.stringify(operations),
        contentType: 'application/json-patch+json',
      });
      if (!response.ok) {
        const error = await ctx.dspaceAuth.errorFrom(response);
        return page(ctx, item, can, rows, {
          error: t('edit.error.dspace', { status: error.status, message: error.message }),
          status: error.status >= 400 && error.status < 500 ? error.status : 502,
        });
      }
      await response.arrayBuffer();
      purgeItemPages(ctx, item.uuid);
      ctx.flash(t('edit.saved'), 'success');
      ctx.redirect(ctx.url.pathname);
      return null;
    }, { methods: ['POST'], cache: false });
  },
};
