// Shared parts of the "Edit item" pages (dspace-angular's
// item-page/edit-item-page): loading the item with the authorization
// features of the page in one request, the tab bar (a tab the user may not
// open is shown disabled, as in Angular), and small helpers the other edit
// plugins use too.

import { list, meta } from '../../src/core/api.mjs';
import { objectFeatures } from '../../src/core/authz.mjs';
import { handlesInternal, visibleMetadata } from '../../src/core/handles.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { angularHref } from '../../src/core/menu.mjs';
import { dsoUrl, isUuid, itemTitle } from '../../src/layout/util.mjs';

/** Features of the item context menu and the edit tabs (one authorizations request). */
export const ITEM_FEATURES = [
  'canEditMetadata', 'canEditItem', 'canCreateVersion', 'canManageVersions', 'canManageBitstreamBundles',
  'canManageRelationships', 'canManageMappings', 'canManagePolicies', 'canMove', 'canDelete', 'withdrawItem',
  'reinstateItem', 'canMakePrivate', 'canRegisterDOI', 'canClaimItem', 'canSynchronizeWithORCID', 'administratorOf',
];

/** The features of the status tab guard: any of them opens it (item-page-status.guard.ts). */
export const STATUS_FEATURES = ['canManageMappings', 'withdrawItem', 'reinstateItem', 'canManagePolicies',
  'canMakePrivate', 'canDelete', 'canMove', 'canRegisterDOI'];

/** Angular's edit tabs in its order: [path, feature(s) of the route guard, label key (else Angular's)]. */
export const TABS = [
  ['status', STATUS_FEATURES],
  ['bitstreams', ['canManageBitstreamBundles']],
  ['metadata', ['canEditMetadata']],
  ['license', ['canEditMetadata'], 'license.label'], // plain's own, with a licence list
  ['curate', ['administratorOf']],
  ['relationships', ['canManageRelationships']],
  ['versionhistory', ['canManageVersions']],
  ['access-control', ['administratorOf']],
  ['mapper', ['canManageMappings']],
];

/** May the user open this tab? */
export function tabAllowed(can, path) {
  const tab = TABS.find(([p]) => p === path);
  return Boolean(tab) && tab[1].some((f) => can.has(f));
}

/** Granted features for one item, in a single request (authorizations/search/objects). */
export function itemFeatures(api, uuid, features = ITEM_FEATURES) {
  return objectFeatures(api, 'core.items', uuid, features);
}

/** Title of an item (any entity type), else its UUID. */
export function nameOf(item) {
  return itemTitle(item) || item?.name || item?.uuid || '';
}

const CRUMBS_EMBED = 'embed=owningCollection%2FparentCommunity%2FparentCommunity';

/**
 * The item to edit and the granted features, in parallel. Fails with 404
 * for a bad id or missing item, 403 without one of `need` (any of them).
 * @param {object} ctx
 * @param {{ need?: string[], query?: string, features?: string[] }} o
 */
export async function loadItem(ctx, { need = [], query = 'projection=allLanguages', features = ITEM_FEATURES } = {}) {
  ctx.requireLogin();
  const id = ctx.params.id;
  if (!isUuid(id)) {
    ctx.fail(404);
  }
  // the owning collection and its communities: the breadcrumbs (itemCrumbs)
  const q = [...query.split('&').filter((p) => p && p !== 'embed=owningCollection'), CRUMBS_EMBED].join('&');
  const [found, can] = await Promise.all([
    ctx.api.get(`/api/core/items/${id}?${q}`),
    itemFeatures(ctx.api, id, features),
  ]);
  if (found.status === 401 || found.status === 403) {
    ctx.fail(403);
  }
  if (!found.ok || !found.body) {
    ctx.fail(404);
  }
  if (need.length && !need.some((f) => can.has(f))) {
    ctx.fail(403);
  }
  return { item: found.body, can };
}

/** Breadcrumbs of an edit page: communities, collection, the item, "Edit item", then the page (as Angular). */
export function itemCrumbs(ctx, item, extra = []) {
  const collection = item._embedded?.owningCollection;
  const parents = [];
  for (let c = collection?._embedded?.parentCommunity; c; c = c._embedded?.parentCommunity) {
    parents.unshift({ href: dsoUrl({ ...c, type: 'community' }), label: c.name });
  }
  return ctx.c.breadcrumbs([
    ...parents,
    ...(collection ? [{ href: dsoUrl({ ...collection, type: 'collection' }), label: collection.name }] : []),
    { href: dsoUrl(item), label: nameOf(item) },
    { href: `/items/${item.uuid}/edit`, label: ctx.t('ng:item.edit.head') },
    ...extra,
  ]);
}

/** The tab bar: allowed tabs link, the others are disabled (Angular shows them greyed out). */
export function itemTabs(ctx, item, can, current) {
  const { t } = ctx;
  return html`<nav class="ui-tabs edit-tabs" aria-label="${t('ng:item.edit.head')}"><ul>
${TABS.filter(([path]) => path !== 'license' || ctx.config.licenses?.length).map(([path, , key]) => {
    const label = t(key ?? `ng:item.edit.tabs.${path}.head`);
    return tabAllowed(can, path)
      ? html`<li><a href="/items/${item.uuid}/edit/${path}" data-tab="${path}"${path === current ? raw(' aria-current="page"') : ''}>${label}</a></li>`
      : html`<li><span class="disabled" title="${t('ng:item.edit.tabs.disabled.tooltip')}">${label}</span></li>`;
  })}
</ul></nav>`;
}

/**
 * A page of the "Edit item" frame (heading, tabs, content, "Back").
 * o: { tab, title (message key of the tab title), body, status, head, scripts }
 */
export function itemEditPage(ctx, item, can, o) {
  const { t } = ctx;
  return {
    title: `${t(o.title ?? `ng:item.edit.tabs.${o.tab}.title`)}: ${nameOf(item)}`,
    status: o.status,
    bodyClass: 'page-edit-item',
    head: o.head,
    scripts: o.scripts,
    body: html`${itemCrumbs(ctx, item)}
<h1 class="edit-head">${t('ng:item.edit.head')}</h1>
${itemTabs(ctx, item, can, o.tab)}
<div class="edit-tab-pane" data-tab-pane="${o.tab}">
${o.body}
</div>
<p class="edit-return"><a class="button secondary" href="${dsoUrl(item)}"><span aria-hidden="true">←</span> ${t('ng:item.edit.return')}</a></p>`,
  };
}

/** A page outside the tabs (withdraw, move, delete, …), with breadcrumbs. */
export function itemSubPage(ctx, item, o) {
  return {
    title: o.title,
    status: o.status,
    bodyClass: 'page-edit-item',
    head: o.head,
    scripts: o.scripts,
    body: html`${itemCrumbs(ctx, item, [{ label: o.crumb ?? o.title }])}
${o.body}`,
  };
}

/** Forgets cached anonymous pages that show this object. */
export function purgePages(ctx, uuid) {
  ctx.app.pageCache?.purge((key) => key.includes(uuid));
}

/** The item's metadata in DSpace order (by place). */
export function sortedMetadata(metadata) {
  const out = {};
  for (const [field, values] of Object.entries(metadata ?? {})) {
    out[field] = [...values].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  }
  return out;
}

/** Angular's ds-modify-item-overview: every metadata value of the item in a table. */
export function metadataOverview(ctx, item) {
  const { t } = ctx;
  const rows = [];
  // HANDLE_INTERNAL_ONLY: the handle addresses are left out (src/core/handles.mjs)
  const metadata = handlesInternal(ctx.config) ? visibleMetadata(item) : item.metadata ?? {};
  for (const field of Object.keys(metadata).sort()) {
    for (const v of metadata[field]) {
      rows.push(html`<tr><td>${field}</td><td>${v.value}</td><td>${v.language ?? ''}</td></tr>`);
    }
  }
  return html`<div class="ui-table-wrap"><table class="ui-table" id="metadata">
<thead><tr><th scope="col">${t('ng:item.edit.modify.overview.field')}</th><th scope="col">${t('ng:item.edit.modify.overview.value')}</th><th scope="col">${t('ng:item.edit.modify.overview.language')}</th></tr></thead>
<tbody>${rows}</tbody></table></div>`;
}

/**
 * Link to a process page: this frontend's when a plugin serves /processes/<id>,
 * else dspace-angular's.
 */
export function processHref(ctx, processId) {
  const local = `/processes/${processId}`;
  if (ctx.app.match(local)) {
    return local;
  }
  return angularHref(ctx.config, local) ?? local;
}

/** Link to a group page (the access-control plugin), as Angular's getGroupEditRoute. */
export function groupHref(ctx, groupId) {
  const local = `/access-control/groups/${groupId}/edit`;
  if (ctx.app.match(local)) {
    return local;
  }
  const short = `/access-control/groups/${groupId}`;
  if (ctx.app.match(short)) {
    return short;
  }
  return angularHref(ctx.config, local) ?? short;
}

/** First page of an embedded/linked list. */
export { list, meta };

/** DSpace's error text for a failed write, for a flash message or form. */
export function failure(ctx, result, key) {
  const detail = result?.error ? result.error.formMessage(ctx.t) : '';
  return detail ? `${ctx.t(key)} (${result.status}: ${detail})` : ctx.t(key);
}

/**
 * Starts a DSpace script as Angular's ScriptDataService.invoke does:
 * multipart POST /api/system/scripts/<name>/processes with "properties"
 * (the parameters as JSON) and the files. Returns the write result; the
 * process is result.body (processId).
 * @param {Array<{name: string, value?: string}>} parameters
 * @param {Array<{filename: string, type: string, data: Buffer}>} files
 */
export function runScript(ctx, name, parameters, files = []) {
  return ctx.api.upload(`/api/system/scripts/${encodeURIComponent(name)}/processes`, [
    { name: 'properties', value: JSON.stringify(parameters) },
    ...files.map((f) => ({ name: 'file', filename: f.filename, type: f.type, data: f.data })),
  ]);
}
