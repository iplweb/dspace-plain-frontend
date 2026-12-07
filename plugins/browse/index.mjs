// Browsing: /browse/<index>
//   value lists (author, subject):   ?startsWith=…  then  ?value=… lists the items
//   flat lists (title, dateissued):  ?startsWith=… (letters or a year), ?sortDirection=ASC|DESC
//   hierarchical (srsc):             vocabulary tree, ?node=<entry id>; leaves link to search
// ?scope=<community or collection uuid> limits any of them.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { pageParam, withQuery } from '../../src/layout/util.mjs';

const LETTERS = '0ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function startsWithNav(ctx, def) {
  const { t } = ctx;
  if (def.dataType === 'date') {
    const current = new Date().getFullYear();
    const years = [current, current - 1, current - 2, current - 5, current - 10, current - 20, current - 30, current - 50];
    return html`<form class="starts-with" action="${ctx.url.pathname}">
${ctx.query.get('scope') ? html`<input type="hidden" name="scope" value="${ctx.query.get('scope')}">` : ''}
<span>${t('browse.jump')}</span> ${years.map((y) => html`<a href="${withQuery(ctx.url, { startsWith: y, page: null })}">${y}</a> `)}
<input name="startsWith" type="number" min="1000" max="${current}" placeholder="${t('browse.year')}" value="${ctx.query.get('startsWith') ?? ''}">
<button type="submit">${t('browse.go')}</button></form>`;
  }
  return html`<form class="starts-with" action="${ctx.url.pathname}">
${ctx.query.get('scope') ? html`<input type="hidden" name="scope" value="${ctx.query.get('scope')}">` : ''}
<span>${t('browse.jump')}</span> ${LETTERS.map((l) => html`<a href="${withQuery(ctx.url, { startsWith: l === '0' ? '0' : l, page: null })}">${l === '0' ? '0–9' : l}</a> `)}
<input name="startsWith" placeholder="${t('browse.starts')}" value="${ctx.query.get('startsWith') ?? ''}">
<button type="submit">${t('browse.go')}</button></form>`;
}

function sortToggle(ctx, direction) {
  const other = direction === 'ASC' ? 'DESC' : 'ASC';
  return html`<a class="button secondary" href="${withQuery(ctx.url, { sortDirection: other, page: null, startsWith: null })}">${ctx.t(`browse.order.${other}`)}</a>`;
}

async function hierarchical(ctx, def) {
  const node = ctx.query.get('node');
  const path = node
    ? `/api/submission/vocabularyEntryDetails/${encodeURIComponent(node)}/children?size=200`
    : `/api/submission/vocabularyEntryDetails/search/top?vocabulary=${encodeURIComponent(def.vocabulary)}&size=200`;
  const [entries, parent] = await Promise.all([
    ctx.api.get(path, ctx.shared),
    node ? ctx.api.get(`/api/submission/vocabularyEntryDetails/${encodeURIComponent(node)}`, ctx.shared) : null,
  ]);
  const items = list(entries.body, node ? 'children' : 'vocabularyEntryDetails');
  const field = def.facetType ?? 'subject';
  return html`${parent?.ok ? html`<p><a href="${withQuery(ctx.url, { node: null })}">↑ ${ctx.t('browse.top')}</a> · <strong>${parent.body.display}</strong></p>` : ''}
<ul class="tree">${items.map((e) => html`<li>
${e.otherInformation?.hasChildren === 'true' ? html`<a class="node" href="${withQuery(ctx.url, { node: e.id })}">▸</a> ` : ''}
<a href="/search?f.${field}=${encodeURIComponent(e.value)},equals">${e.display}</a></li>`)}</ul>`;
}

/**
 * Renders a browse index (values, items of a value, or a hierarchy) at the
 * current URL; also used by the browse tabs of communities and collections.
 */
export async function browseView(ctx, id, fixedScope = null) {
  const { t } = ctx;
  const defResponse = await ctx.api.get(`/api/discover/browses/${encodeURIComponent(id)}`, ctx.shared);
  if (!defResponse.ok) {
    ctx.fail(404);
  }
  const def = defResponse.body;
  const name = t(`browse.by.${id}`);
  const title = t('browse.title', { name: name.toLowerCase() });
  const q = ctx.query;
  const page = pageParam(q);
  const size = ctx.config.pageSize * 2;
  const value = q.get('value');
  const direction = q.get('sortDirection') === 'DESC' ? 'DESC' : 'ASC';
  const common = new URLSearchParams({ page, size: value || def.browseType === 'flatBrowse' ? ctx.config.pageSize : size });
  const scope = fixedScope || q.get('scope');
  if (scope) {
    common.set('scope', scope);
  }
  if (q.get('startsWith')) {
    common.set('startsWith', q.get('startsWith'));
  }
  let content;
  if (def.browseType === 'hierarchicalBrowse') {
    content = await hierarchical(ctx, def);
  } else if (value || def.browseType === 'flatBrowse') {
    const params = new URLSearchParams(common);
    params.set('sort', `default,${direction}`);
    params.set('embed', 'thumbnail');
    if (value) {
      params.set('filterValue', value);
    }
    const items = await ctx.api.get(`/api/discover/browses/${id}/items?${params}`);
    if (!items.ok) {
      ctx.fail(items.status === 404 ? 404 : 400);
    }
    content = html`${value ? html`<h2>${t('browse.items-for', { value })}</h2><p><a href="${withQuery(ctx.url, { value: null, page: null })}">← ${t('browse.back')}</a></p>` : ''}
${value ? '' : html`<div class="browse-tools">${startsWithNav(ctx, def)}${sortToggle(ctx, direction)}</div>`}
${ctx.c.resultList(list(items.body, 'items'))}
${ctx.c.pagination({ page: items.body.page.number, totalPages: items.body.page.totalPages })}`;
  } else {
    const params = new URLSearchParams(common);
    params.set('sort', `default,${direction}`);
    const entries = await ctx.api.get(`/api/discover/browses/${id}/entries?${params}`);
    if (!entries.ok) {
      ctx.fail(400);
    }
    const values = list(entries.body, 'entries');
    content = html`<div class="browse-tools">${startsWithNav(ctx, def)}${sortToggle(ctx, direction)}</div>
${values.length ? html`<ul class="entries">${values.map((e) => html`<li><a href="${withQuery(ctx.url, { value: e.value, page: null, startsWith: null })}">${e.value}</a> <span class="count">${e.count}</span></li>`)}</ul>` : html`<p class="empty">${t('browse.none')}</p>`}
${ctx.c.pagination({ page: entries.body.page.number, totalPages: entries.body.page.totalPages })}`;
  }
  return { title: value ? `${title}: ${value}` : title, heading: title, content };
}

export default {
  name: 'browse',
  setup(app) {
    app.style(new URL('./browse.css', import.meta.url));
    app.messages({
      en: {
        'browse.title': 'Browse {name}', 'browse.jump': 'Jump to:', 'browse.starts': 'or type the beginning',
        'browse.year': 'year', 'browse.go': 'Go', 'browse.order.ASC': 'Ascending', 'browse.order.DESC': 'Descending',
        'browse.items-for': 'Items for “{value}”', 'browse.back': 'Back to the list', 'browse.top': 'Top level',
        'browse.none': 'No entries.',
      },
      pl: {
        'browse.title': 'Przeglądaj {name}', 'browse.jump': 'Przejdź do:', 'browse.starts': 'albo wpisz początek',
        'browse.year': 'rok', 'browse.go': 'Idź', 'browse.order.ASC': 'Rosnąco', 'browse.order.DESC': 'Malejąco',
        'browse.items-for': 'Pozycje dla „{value}”', 'browse.back': 'Wróć do listy', 'browse.top': 'Poziom główny',
        'browse.none': 'Brak pozycji.',
      },
    });

    app.route('/browse/:id', async (ctx) => {
      const view = await browseView(ctx, ctx.params.id);
      return {
        title: view.title,
        bodyClass: 'page-browse',
        body: html`${ctx.c.breadcrumbs([{ label: view.heading }])}<h1>${view.heading}</h1>${view.content}`,
      };
    });
  },
};
