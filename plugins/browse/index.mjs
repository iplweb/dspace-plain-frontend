// Browsing: /browse/<index>
//   value lists (author, subject):   ?startsWith=…  then  ?value=… lists the items
//   flat lists (title):              ?startsWith=… (letters), ?sortDirection=ASC|DESC
//   by date (dateissued):            ?from=YYYY&to=YYYY lists only the items of those years
//                                    (discovery's date filter); the year links and the
//                                    "from–to" lists offer only years that have items
//                                    (plugins/common/years.mjs). An old ?startsWith=YYYY
//                                    redirects to that year.
//   hierarchical (srsc):             Angular's vocabulary tree view (taxonomy.mjs)
// ?scope=<community or collection uuid> limits any of them.

import { attachThumbnails, list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { hierarchyLabel, hierarchyLeaf, hierarchyPath, pageParam, searchObjects, searchPage, withQuery } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { yearOptions, yearParam, yearsWithItems } from '../common/years.mjs';
import { taxonomyView } from './taxonomy.mjs';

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

/**
 * The discovery date filter that filters this browse index by year
 * (dateissued → dateIssued), or null: then the index keeps "Jump to".
 */
async function yearFilterOf(ctx, def, scope) {
  if (def.dataType !== 'date') {
    return null;
  }
  const config = await ctx.api.get(`/api/discover/search${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`, ctx.shared);
  const filter = (config.body?.filters ?? []).find((f) => f.type === 'date' && f.filter.toLowerCase() === def.id.toLowerCase());
  return filter ? filter.filter : null;
}

/** The years chosen (?from, ?to), in order; null where not given. */
function chosenYears(q) {
  let from = yearParam(q.get('from'));
  let to = yearParam(q.get('to'));
  if (from !== null && to !== null && from > to) {
    [from, to] = [to, from];
  }
  return { from, to, active: from !== null || to !== null };
}

function yearLink(ctx, from, to, label, count, selected) {
  return html`<a href="${withQuery(ctx.url, { from, to, page: null, startsWith: null })}"${selected ? html` class="selected" aria-current="true"` : ''}>${label}<span class="count">${count}</span></a>`;
}

/**
 * The year filter of a browse by date: links to the years that have items
 * (or to their decades when there are too many years), and two lists, "from"
 * and "to", that offer only those years. A plain GET form: no script needed.
 */
function yearNav(ctx, info, within, chosen) {
  const { t } = ctx;
  const q = ctx.query;
  const links = [];
  if (info.years) {
    links.push(...info.years.map((y) => yearLink(ctx, y.year, y.year, y.year, y.count, chosen.from === y.year && chosen.to === y.year)));
  } else {
    links.push(...info.ranges.map((r) => yearLink(ctx, r.from, r.to, r.from === r.to ? r.from : `${r.from}–${r.to}`, r.count,
      chosen.from === r.from && chosen.to === r.to)));
  }
  const inner = !info.years && within?.years?.length
    ? html`<p class="year-links year-links-inner">${within.years.map((y) => yearLink(ctx, y.year, y.year, y.year, y.count, chosen.from === y.year && chosen.to === y.year))}</p>`
    : '';
  const options = yearOptions(info, chosen.from, chosen.to);
  const select = (name, value, emptyLabel) => html`<select name="${name}" id="year-${name}">
<option value=""${value === null ? ' selected' : ''}>${emptyLabel}</option>
${options.map((y) => html`<option value="${y}"${value === y ? ' selected' : ''}>${y}</option>`)}</select>`;
  return html`<div class="year-filter">
<p class="year-links"><span class="year-links-label">${t('browse.years')}</span> ${links}</p>${inner}
<form class="year-range" action="${ctx.url.pathname}">
${q.get('scope') ? html`<input type="hidden" name="scope" value="${q.get('scope')}">` : ''}
${q.get('sortDirection') ? html`<input type="hidden" name="sortDirection" value="${q.get('sortDirection')}">` : ''}
<label for="year-from">${t('browse.from')}</label> ${select('from', chosen.from, t('browse.from.any'))}
<label for="year-to">${t('browse.to')}</label> ${select('to', chosen.to, t('browse.to.any'))}
<button type="submit">${t('browse.show')}</button></form></div>`;
}

/**
 * A browse by date with a year filter: the items of the years chosen come
 * from discovery (the browse endpoint can only jump, not filter), sorted by
 * the index's own field; without a choice, the browse endpoint as before.
 */
async function yearBrowse(ctx, def, filter, scope, direction) {
  const { t } = ctx;
  const q = ctx.query;
  const chosen = chosenYears(q);
  const info = await yearsWithItems(ctx, { filter, scope });
  const within = chosen.active && !info.years
    ? await yearsWithItems(ctx, { filter, scope, within: [chosen.from ?? info.min ?? 0, chosen.to ?? info.max ?? 9999] })
    : null;
  const page = pageParam(q);
  let items;
  let heading = '';
  if (chosen.active) {
    const field = def.sortOptions?.find((o) => o.name === def.id)?.metadata ?? def.metadata?.[0] ?? 'dc.date.issued';
    const params = new URLSearchParams({ dsoType: 'ITEM', page, size: ctx.config.pageSize, sort: `${field},${direction}` });
    if (scope) {
      params.set('scope', scope);
    }
    params.set(`f.${filter}`, `[${chosen.from ?? '*'} TO ${chosen.to ?? '*'}],equals`);
    const r = await ctx.api.get(`/api/discover/search/objects?${params}`);
    if (!r.ok) {
      ctx.fail(r.status === 404 ? 404 : 400);
    }
    const found = searchPage(r.body);
    items = { list: searchObjects(r.body), number: found.number, totalPages: found.totalPages };
    const from = chosen.from ?? info.min;
    const to = chosen.to ?? info.max;
    const what = from === to
      ? t('browse.year.one', { year: from ?? '', count: found.totalElements })
      : t('browse.year.range', { from: from ?? '', to: to ?? '', count: found.totalElements });
    heading = html`<p class="year-applied"><strong>${what}</strong> <a href="${withQuery(ctx.url, { from: null, to: null, page: null })}">× ${t('browse.year.all')}</a></p>`;
  } else {
    const params = new URLSearchParams({ page, size: ctx.config.pageSize, sort: `default,${direction}` });
    if (scope) {
      params.set('scope', scope);
    }
    const r = await ctx.api.get(`/api/discover/browses/${def.id}/items?${params}`);
    if (!r.ok) {
      ctx.fail(r.status === 404 ? 404 : 400);
    }
    items = { list: list(r.body, 'items'), number: r.body.page.number, totalPages: r.body.page.totalPages };
  }
  const shown = await attachThumbnails(ctx.api, items.list, ctx.shared);
  return html`<div class="browse-tools">${yearNav(ctx, info, within, chosen)}${sortToggle(ctx, direction)}</div>
${heading}
${shown.length ? ctx.c.resultList(shown) : html`<p class="empty">${t('browse.year.none')}</p>`}
${ctx.c.pagination({ page: items.number, totalPages: items.totalPages })}`;
}

function sortToggle(ctx, direction) {
  const other = direction === 'ASC' ? 'DESC' : 'ASC';
  return html`<a class="button secondary" href="${withQuery(ctx.url, { sortDirection: other, page: null, startsWith: null })}">${ctx.t(`browse.order.${other}`)}</a>`;
}

/**
 * Renders a browse index (values, items of a value, or a hierarchy) at the
 * current URL; also used by the browse tabs of communities and collections.
 * Returns { title, heading, content, breadcrumb?, displayTitle? } or
 * { redirect } (an action of the hierarchical tree view).
 */
export async function browseView(ctx, id, fixedScope = null) {
  const { t } = ctx;
  const defResponse = await ctx.api.get(`/api/discover/browses/${encodeURIComponent(id)}`, ctx.shared);
  if (!defResponse.ok) {
    ctx.fail(404);
  }
  const def = defResponse.body;
  if (def.browseType === 'hierarchicalBrowse') {
    const view = await taxonomyView(ctx, id, def, fixedScope);
    // Angular's comcol browse tab shows the tree without its heading (displayTitle false)
    return view.redirect ? view : { ...view, title: view.heading, displayTitle: !fixedScope };
  }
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
  const yearFilter = value ? null : await yearFilterOf(ctx, def, scope);
  if (yearFilter) {
    // "Jump to" a year is now that year alone (old links, bookmarks)
    const old = /^\d{1,4}/.exec(q.get('startsWith') ?? '')?.[0];
    if (old) {
      return { redirect: withQuery(ctx.url, { startsWith: null, page: null, from: old, to: old }) };
    }
    return { title, heading: title, content: await yearBrowse(ctx, def, yearFilter, scope, direction) };
  }
  if (q.get('startsWith')) {
    common.set('startsWith', q.get('startsWith'));
  }
  let content;
  if (value || def.browseType === 'flatBrowse') {
    const params = new URLSearchParams(common);
    params.set('sort', `default,${direction}`);
    if (value) {
      params.set('filterValue', value);
    }
    const items = await ctx.api.get(`/api/discover/browses/${id}/items?${params}`);
    if (!items.ok) {
      ctx.fail(items.status === 404 ? 404 : 400);
    }
    content = html`${value ? html`<h2${hierarchyPath(value) ? html` title="${hierarchyPath(value)}"` : ''}>${t('browse.items-for', { value: hierarchyLeaf(value) })}</h2><p><a href="${withQuery(ctx.url, { value: null, page: null })}"><span aria-hidden="true">←</span> ${t('browse.back')}</a></p>` : ''}
${value ? '' : html`<div class="browse-tools">${startsWithNav(ctx, def)}${sortToggle(ctx, direction)}</div>`}
${ctx.c.resultList(await attachThumbnails(ctx.api, list(items.body, 'items'), ctx.shared))}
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
${values.length ? html`<ul class="entries">${values.map((e) => html`<li><a href="${withQuery(ctx.url, { value: e.value, page: null, startsWith: null })}">${hierarchyLabel(e.value)}</a> <span class="count">${e.count}</span></li>`)}</ul>` : html`<p class="empty">${t('browse.none')}</p>`}
${ctx.c.pagination({ page: entries.body.page.number, totalPages: entries.body.page.totalPages })}`;
  }
  return { title: value ? `${title}: ${hierarchyLeaf(value)}` : title, heading: title, content };
}

export default {
  name: 'browse',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./browse.css', import.meta.url));
    app.pageScript('browse-taxonomy', new URL('./taxonomy.js', import.meta.url));
    app.messages({
      en: {
        'browse.title': 'Browse {name}', 'browse.jump': 'Jump to:', 'browse.starts': 'or type the beginning',
        'browse.year': 'year', 'browse.go': 'Go',
        'browse.years': 'Year of publication:', 'browse.from': 'Years from', 'browse.to': 'to', 'browse.show': 'Show',
        'browse.from.any': 'the oldest', 'browse.to.any': 'the newest',
        'browse.year.one': 'Items from {year}: {count}', 'browse.year.range': 'Items from {from}–{to}: {count}',
        'browse.year.all': 'all years', 'browse.year.none': 'No items from these years.', 'browse.order.ASC': 'Ascending', 'browse.order.DESC': 'Descending',
        'browse.items-for': 'Items for “{value}”', 'browse.back': 'Back to the list',
        'browse.none': 'No entries.',
        'browse.hierarchy.empty': 'Nothing to browse yet: no item has a category of this vocabulary.',
      },
      pl: {
        'browse.title': 'Przeglądaj {name}', 'browse.jump': 'Przejdź do:', 'browse.starts': 'albo wpisz początek',
        'browse.year': 'rok', 'browse.go': 'Idź',
        'browse.years': 'Rok wydania:', 'browse.from': 'Lata od', 'browse.to': 'do', 'browse.show': 'Pokaż',
        'browse.from.any': 'najstarszych', 'browse.to.any': 'najnowszych',
        'browse.year.one': 'Pozycje z roku {year}: {count}', 'browse.year.range': 'Pozycje z lat {from}–{to}: {count}',
        'browse.year.all': 'wszystkie lata', 'browse.year.none': 'Brak pozycji z tych lat.', 'browse.order.ASC': 'Rosnąco', 'browse.order.DESC': 'Malejąco',
        'browse.items-for': 'Pozycje dla „{value}”', 'browse.back': 'Wróć do listy',
        'browse.none': 'Brak pozycji.',
        'browse.hierarchy.empty': 'Na razie nie ma czego przeglądać: żadna pozycja nie ma kategorii z tego słownika.',
      },
    });

    app.route('/browse/:id', async (ctx) => {
      const view = await browseView(ctx, ctx.params.id);
      if (view.redirect) {
        return { redirect: view.redirect, status: 303 };
      }
      return {
        title: view.title,
        bodyClass: 'page-browse',
        body: html`${ctx.c.breadcrumbs([{ label: view.breadcrumb ?? view.heading }])}<h1>${view.heading}</h1>${view.content}`,
      };
    });
  },
};
