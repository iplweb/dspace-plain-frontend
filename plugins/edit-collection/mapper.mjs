// The collection's item mapper (collection-item-mapper), with Angular's REST calls:
//   browse  GET /api/core/collections/<id>/mappedItems; unmap DELETE /api/core/items/<item>/mappedCollections/<id>
//   map     search items (/api/discover/search/objects?dsoType=ITEM, excluding -location.coll:"<id>"),
//           POST /api/core/items/<item>/mappedCollections (uri-list: the collection), one by one

import { list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { nameOf, purgePages } from '../edit-item/common.mjs';
import { eachWithSummary, pager, selectList } from '../edit-item/mapper.mjs';
import { comcolEditPage, loadComcol } from '../edit-community/comcol.mjs';

const PAGE_SIZE = 10;

/** Angular's buildQuery: items not in the collection, then the user's query. */
export function itemMapperQuery(collectionId, query) {
  const exclude = `-location.coll:"${collectionId}"`;
  return query ? `${exclude} AND ${query}` : exclude;
}

async function mapperPage(ctx) {
  const { dso, can } = await loadComcol(ctx, 'collection');
  const { t } = ctx;
  const tab = ctx.query.get('tab') === 'map' ? 'map' : 'browse';
  const query = (ctx.query.get('query') ?? '').trim();
  const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
  if (ctx.req.method === 'POST') {
    const form = await ctx.readForm();
    const ids = form.getAll('id').filter(isUuid);
    if (form.get('op') === 'map') {
      await eachWithSummary(ctx, ids, (id) => ctx.api.uriList('POST', `/api/core/items/${id}/mappedCollections`, ctx.api.objectUri(`/core/collections/${dso.uuid}`)),
        'collection.edit.item-mapper.notifications.map');
    } else {
      await eachWithSummary(ctx, ids, (id) => ctx.api.del(`/api/core/items/${id}/mappedCollections/${dso.uuid}`),
        'collection.edit.item-mapper.notifications.unmap');
    }
    ids.forEach((id) => purgePages(ctx, id));
    purgePages(ctx, dso.uuid);
    ctx.redirect(ctx.url.pathname);
  }
  let body;
  if (tab === 'browse') {
    const r = await ctx.api.get(`/api/core/collections/${dso.uuid}/mappedItems?page=${page}&size=${PAGE_SIZE}`);
    body = selectList(ctx, {
      key: 'browse', rows: list(r.body, 'mappedItems'), confirm: t('ng:collection.edit.item-mapper.remove'), danger: true,
      cancel: dsoUrl(dso), label: nameOf, pager: pager(ctx, r.body?.page),
    });
  } else if (!ctx.query.has('query')) {
    body = html`<div class="ui-alert" role="alert">${t('ng:collection.edit.item-mapper.no-search')}</div>`;
  } else {
    const r = await ctx.api.get(`/api/discover/search/objects?query=${encodeURIComponent(itemMapperQuery(dso.uuid, query))}&dsoType=ITEM&page=${page}&size=${PAGE_SIZE}`);
    const result = r.body?._embedded?.searchResult;
    const rows = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean);
    body = selectList(ctx, {
      key: 'map', rows, confirm: t('ng:collection.edit.item-mapper.confirm'), cancel: dsoUrl(dso), label: nameOf, pager: pager(ctx, result?.page),
    });
  }
  const tabs = [['browse', 'ng:collection.edit.item-mapper.tabs.browse'], ['map', 'ng:collection.edit.item-mapper.tabs.map']];
  // a tab of the collection's edit page, as in Angular (edit-collection-page/mapper)
  return comcolEditPage(ctx, 'collection', dso, can, {
    tab: 'mapper',
    titleKey: 'ng:collection.edit.tabs.item-mapper.title',
    body: html`<h2>${t('ng:collection.edit.item-mapper.head')}</h2>
<p>${raw(t('ng:collection.edit.item-mapper.collection', { name: html`${dso.name}` }))}</p>
<p>${t('ng:collection.edit.item-mapper.description')}</p>
<nav class="ui-tabs sub-tabs"><ul>${tabs.map(([key, label]) => html`<li><a href="${ctx.url.pathname}${key === 'map' ? '?tab=map' : ''}"${key === tab ? raw(' aria-current="page"') : ''}>${t(label)}</a></li>`)}</ul></nav>
${tab === 'map' ? html`<form method="get" action="${ctx.url.pathname}" class="search-inline" role="search"><input type="hidden" name="tab" value="map">
<input type="search" name="query" value="${query}" placeholder="${t('ng:collection.edit.item-mapper.search-form.placeholder')}" aria-label="${t('ng:collection.edit.item-mapper.search-form.placeholder')}">
<button type="submit" class="button">${t('search')}</button></form>` : ''}
${body}`,
  });
}

export function registerItemMapper(app) {
  app.route('/collections/:id/edit/mapper', mapperPage, { methods: ['POST'], cache: false });
}
