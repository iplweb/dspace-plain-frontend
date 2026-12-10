// The item's "Collection Mapper" tab (item-collection-mapper):
//   browse  GET /api/core/items/<id>/mappedCollections; unmap DELETE …/mappedCollections/<collection>
//   map     search collections (/api/discover/search/objects?dsoType=COLLECTION, excluding the owning
//           and mapped ones by "-search.resourceid:<id>"), POST …/mappedCollections (uri-list), one by one

import { list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl } from '../../src/layout/util.mjs';
import { keepSelection } from '../../src/ui/index.mjs';
import { itemEditPage, loadItem, purgePages } from './common.mjs';

const PAGE_SIZE = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Angular's buildQuery: the query AND -search.resourceid:<id> for each excluded object. */
export function excludeQuery(query, ids) {
  let result = query;
  for (const id of ids) {
    const exclude = `-search.resourceid:${id}`;
    result = result ? `${result} AND ${exclude}` : exclude;
  }
  return result;
}

/**
 * ds-collection-select / ds-item-select: a list of objects with checkboxes and
 * a confirm button. o: { key, rows: [dso], confirm (label), danger, page, cancel, label(dso) }
 */
export function selectList(ctx, o) {
  const { t } = ctx;
  return html`<form method="post" action="${ctx.url.pathname}${ctx.url.search}" class="dso-select"${keepSelection(ctx, `${ctx.url.pathname}#${o.key}`)}>
<input type="hidden" name="_token" value="${ctx.session.formToken}">
<input type="hidden" name="op" value="${o.key}">
${o.rows.length ? html`<div class="ui-table-wrap"><table class="ui-table"><tbody>
${o.rows.map((dso) => html`<tr><td class="check"><input type="checkbox" name="id" value="${dso.uuid}" id="${o.key}-${dso.uuid}"></td>
<td><label for="${o.key}-${dso.uuid}">${o.label ? o.label(dso) : dso.name}</label> <a href="${dsoUrl(dso)}" class="muted" aria-label="${dso.name}">↗</a></td></tr>`)}
</tbody></table></div>
${o.pager ?? ''}
<div class="ui-actions"><button type="submit" class="button${o.danger ? ' danger' : ''}">${o.confirm}</button>
<a class="button secondary" href="${o.cancel}">${t('ng:item.edit.item-mapper.cancel')}</a></div>`
    : html`<p class="ui-alert">${t('ng:search.results.empty')}</p>`}
</form>`;
}

/** Simple numbered pager keeping the other query parameters. */
export function pager(ctx, page) {
  if (!page || page.totalPages <= 1) {
    return '';
  }
  const link = (n) => {
    const q = new URLSearchParams(ctx.url.searchParams);
    q.set('page', String(n + 1));
    return `${ctx.url.pathname}?${q}`;
  };
  return html`<nav class="pagination">${Array.from({ length: page.totalPages }, (_, n) => (n === page.number
    ? html`<span class="current" aria-current="page">${n + 1}</span>`
    : html`<a href="${link(n)}">${n + 1}</a>`))}</nav>`;
}

/** Map/unmap one by one (Angular sends one request per id) and flash the summary. */
export async function eachWithSummary(ctx, ids, send, prefix) {
  const { t } = ctx;
  let ok = 0;
  let forbidden = 0;
  for (const id of ids) {
    const r = await send(id);
    if (r.ok) {
      ok += 1;
    } else if (r.status === 403) {
      forbidden += 1;
    }
  }
  const failed = ids.length - ok;
  if (ok) {
    ctx.flash(`${t(`ng:${prefix}.success.head`)}: ${t(`ng:${prefix}.success.content`, { amount: ok })}`, 'success');
  }
  if (forbidden) {
    ctx.flash(`${t(`ng:${prefix}.error.forbidden.head`)}: ${t(`ng:${prefix}.error.forbidden.content`)}`, 'error');
  } else if (failed) {
    ctx.flash(`${t(`ng:${prefix}.error.head`)}: ${t(`ng:${prefix}.error.content`, { amount: failed })}`, 'error');
  }
}

export function registerMapper(app) {
  app.route('/items/:id/edit/mapper', async (ctx) => {
    const { item, can } = await loadItem(ctx, { need: ['canManageMappings'], query: 'embed=owningCollection' });
    const { t } = ctx;
    const tab = ctx.query.get('tab') === 'map' ? 'map' : 'browse';
    const query = (ctx.query.get('query') ?? '').trim();
    const page = Math.max(0, (Number.parseInt(ctx.query.get('page') ?? '1', 10) || 1) - 1);
    const endpoint = `/api/core/items/${item.uuid}/mappedCollections`;
    if (ctx.req.method === 'POST') {
      const form = await ctx.readForm();
      const ids = form.getAll('id').filter((id) => UUID.test(id));
      if (form.get('op') === 'map') {
        await eachWithSummary(ctx, ids, (id) => ctx.api.uriList('POST', endpoint, ctx.api.objectUri(`/core/collections/${id}`)),
          'item.edit.item-mapper.notifications.add');
      } else {
        await eachWithSummary(ctx, ids, (id) => ctx.api.del(`${endpoint}/${id}`), 'item.edit.item-mapper.notifications.remove');
      }
      purgePages(ctx, item.uuid);
      // Angular switches back to the first tab after a change
      ctx.redirect(ctx.url.pathname);
    }
    const mapped = await ctx.api.get(`${endpoint}?size=100`);
    const mappedRows = list(mapped.body, 'mappedCollections');
    let body;
    if (tab === 'browse') {
      body = selectList(ctx, {
        key: 'browse', rows: mappedRows, confirm: t('ng:item.edit.item-mapper.buttons.remove'), danger: true, cancel: dsoUrl(item),
      });
    } else if (!ctx.query.has('query')) {
      body = html`<div class="ui-alert" role="alert">${t('ng:item.edit.item-mapper.no-search')}</div>`;
    } else {
      const owning = item._embedded?.owningCollection;
      const q = excludeQuery(query, [...mappedRows.map((c) => c.uuid), ...(owning ? [owning.uuid] : [])]);
      const r = await ctx.api.get(`/api/discover/search/objects?query=${encodeURIComponent(q)}&dsoType=COLLECTION&page=${page}&size=${PAGE_SIZE}`);
      const result = r.body?._embedded?.searchResult;
      const rows = (result?._embedded?.objects ?? []).map((o) => o._embedded?.indexableObject).filter(Boolean);
      body = selectList(ctx, {
        key: 'map', rows, confirm: t('ng:item.edit.item-mapper.buttons.add'), cancel: dsoUrl(item), pager: pager(ctx, result?.page),
      });
    }
    const tabs = [['browse', 'ng:item.edit.item-mapper.tabs.browse'], ['map', 'ng:item.edit.item-mapper.tabs.map']];
    return itemEditPage(ctx, item, can, {
      tab: 'mapper',
      body: html`<h2>${t('ng:item.edit.item-mapper.head')}</h2>
<p>${raw(t('ng:item.edit.item-mapper.item', { name: html`${item.name}` }))}</p>
<p>${t('ng:item.edit.item-mapper.description')}</p>
<nav class="ui-tabs sub-tabs"><ul>${tabs.map(([key, label]) => html`<li><a href="${ctx.url.pathname}${key === 'map' ? '?tab=map' : ''}"${key === tab ? raw(' aria-current="page"') : ''}>${t(label)}</a></li>`)}</ul></nav>
${tab === 'map' ? html`<form method="get" action="${ctx.url.pathname}" class="search-inline" role="search">
<input type="hidden" name="tab" value="map">
<input type="search" name="query" value="${query}" placeholder="${t('ng:item.edit.item-mapper.search-form.placeholder')}" aria-label="${t('ng:item.edit.item-mapper.search-form.placeholder')}">
<button type="submit" class="button">${t('search')}</button></form>` : ''}
${body}`,
    });
  }, { methods: ['POST'], cache: false });
}
