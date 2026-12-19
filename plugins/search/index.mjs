// Search, as in dspace-angular 10.1:
//   /search, /search/<configuration>
//   ?query=…&scope=<uuid>&sort=<field>,<ASC|DESC>&rpp=…&page=…
//   &f.<filter>=<value>,<operator>   facet filters
//   &f.dateIssued.min=…&f.dateIssued.max=…   date range
//   &view=list|cards|grid|covers   Angular's view-mode switch (ds-view-mode-switch): the
//                     results as a list (default), as a grid of cards, or (not
//                     in Angular) as horizontal cards with a small cover or as
//                     pages with their whole covers;
//                     plugins add modes with app.searchViewModes.push(…)
// Angular's own parameters (spc.page, spc.rpp, spc.sf, spc.sd) are accepted too,
// so links copied from the Angular UI work.
//
// The renderer (searchView) is reused for the scoped search of communities and
// collections and for the related-items tabs of entity pages
// (app.relatedSearch), with a fixed scope or fixed filters.
//
// Requests: the discovery configuration (shared), the results, and one per
// facet, all in parallel; a date filter also gets the years that have items in
// the scope for its "Start" and "End" lists (plugins/common/years.mjs, shared).
//
// Administrators get Angular's "Export search results as CSV" button on
// /search and on the related-items tabs (export-csv.mjs).

import { attachThumbnails, list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { hierarchyLabel, searchObjects, searchPage, withQuery } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { dsLoading } from '../common/loading.mjs';
import { findByUuid } from '../common/rest.mjs';
import { yearOptions, yearParam, yearsWithItems } from '../common/years.mjs';
import { exportButton, exportState, startExport } from './export-csv.mjs';
import { DEFAULT_COLUMNS, DEFAULT_VIEWS, currentCoverColumns } from './views.mjs';

const FACET_SIZE = 5;
const FACET_STEP = 5;
const PAGE_SIZES = [1, 5, 10, 20, 40, 60, 80, 100];
const RANGE = /^\[(\S+) TO (\S+)\],equals$/;

// Icons of the view-mode switch (Font Awesome's fa-list, fa-th-large, fa-map in Angular)
const ICONS = {
  list: '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="currentColor" d="M40 48h48a24 24 0 0 1 24 24v48a24 24 0 0 1-24 24H40a24 24 0 0 1-24-24V72a24 24 0 0 1 24-24Zm152 16h288a32 32 0 0 1 0 64H192a32 32 0 0 1 0-64Zm0 160h288a32 32 0 0 1 0 64H192a32 32 0 0 1 0-64Zm0 160h288a32 32 0 0 1 0 64H192a32 32 0 0 1 0-64ZM40 208h48a24 24 0 0 1 24 24v48a24 24 0 0 1-24 24H40a24 24 0 0 1-24-24v-48a24 24 0 0 1 24-24Zm0 160h48a24 24 0 0 1 24 24v48a24 24 0 0 1-24 24H40a24 24 0 0 1-24-24v-48a24 24 0 0 1 24-24Z"/></svg>',
  grid: '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="currentColor" d="M48 32h144a48 48 0 0 1 48 48v96a48 48 0 0 1-48 48H48a48 48 0 0 1-48-48V80a48 48 0 0 1 48-48Zm272 0h144a48 48 0 0 1 48 48v96a48 48 0 0 1-48 48H320a48 48 0 0 1-48-48V80a48 48 0 0 1 48-48ZM48 288h144a48 48 0 0 1 48 48v96a48 48 0 0 1-48 48H48a48 48 0 0 1-48-48v-96a48 48 0 0 1 48-48Zm272 0h144a48 48 0 0 1 48 48v96a48 48 0 0 1-48 48H320a48 48 0 0 1-48-48v-96a48 48 0 0 1 48-48Z"/></svg>',
  // a sheet with a folded corner (Font Awesome's fa-file), the covers view
  covers: '<svg viewBox="0 0 384 512" aria-hidden="true"><path fill="currentColor" d="M0 64C0 28.7 28.7 0 64 0h160v128c0 17.7 14.3 32 32 32h128v288c0 35.3-28.7 64-64 64H64c-35.3 0-64-28.7-64-64V64zm384 64H256V0l128 128z"/></svg>',
  // two rows of a small sheet and two lines of text, the cards view
  cards: '<svg viewBox="0 0 512 512" aria-hidden="true" fill="currentColor"><rect x="16" y="40" width="112" height="168" rx="16"/><rect x="168" y="64" width="328" height="44" rx="22"/><rect x="168" y="140" width="232" height="44" rx="22"/><rect x="16" y="304" width="112" height="168" rx="16"/><rect x="168" y="328" width="328" height="44" rx="22"/><rect x="168" y="404" width="232" height="44" rx="22"/></svg>',
  map: '<svg viewBox="0 0 576 512" aria-hidden="true"><path fill="currentColor" d="M384 476.1 192 421.2V35.9l192 54.9v385.3zm32-1.2V88.4l127.1-50.8A24 24 0 0 1 576 59.9v338.8a24 24 0 0 1-15.1 22.3L416 474.9zM15.1 95.1 160 37.2v386.4L32.9 474.4A24 24 0 0 1 0 452.1V117.4a24 24 0 0 1 15.1-22.3z"/></svg>',
  sliders: '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="currentColor" d="M0 416a32 32 0 0 0 32 32h54.7a80 80 0 0 0 146.6 0H480a32 32 0 0 0 0-64H233.3a80 80 0 0 0-146.6 0H32a32 32 0 0 0-32 32zm128 0a32 32 0 1 1 64 0 32 32 0 1 1-64 0zm192-160a32 32 0 1 1 64 0 32 32 0 1 1-64 0zm32-80a80 80 0 0 0-73.3 48H32a32 32 0 0 0 0 64h246.7a80 80 0 0 0 146.6 0H480a32 32 0 0 0 0-64h-54.7A80 80 0 0 0 352 176zm-160-48a32 32 0 1 1 0-64 32 32 0 1 1 0 64zm73.3-64A80 80 0 0 0 118.7 64H32a32 32 0 0 0 0 64h86.7a80 80 0 0 0 146.6 0H480a32 32 0 0 0 0-64H265.3z"/></svg>',
  back: '<svg viewBox="0 0 448 512" aria-hidden="true"><path fill="currentColor" d="M438.6 278.6a32 32 0 0 0 0-45.3l-160-160a32 32 0 0 0-45.3 45.3L338.8 224H32a32 32 0 0 0 0 64h306.7L233.4 393.4a32 32 0 0 0 45.3 45.3l160-160z"/></svg>',
};

/**
 * Angular's view modes of search results (ViewMode): id, the value of ?view=,
 * other values accepted for it, the label, the icon, data-test. The first one
 * is the default. A plugin adds its own mode with app.searchViewModes.push(…)
 * (plugins/geospatial: the map) and renders it through the slot search.results.
 */
export const DEFAULT_VIEW_MODES = [
  { id: 'list', param: 'list', label: 'ng:search.view-switch.show-list', icon: ICONS.list, test: 'list-view' },
  // not in Angular: horizontal cards, a small whole cover beside the title, authors and abstract
  { id: 'cards', param: 'cards', label: 'search.view-switch.show-cards', icon: ICONS.cards, test: 'cards-view' },
  { id: 'grid', param: 'grid', label: 'ng:search.view-switch.show-grid', icon: ICONS.grid, test: 'grid-view' },
  // not in Angular: the whole covers, as pages
  { id: 'covers', param: 'covers', label: 'search.view-switch.show-covers', icon: ICONS.covers, test: 'covers-view' },
];
export const VIEW_ICONS = ICONS;

/**
 * The live search (results and filters loaded in place, docs/live-search.md):
 * a page script of the pages with a search; searchView asks for it. Plugins
 * that call searchView without this plugin register it too (twice is harmless).
 */
export function useLiveSearch(app) {
  app.pageScript('live-search', new URL('./search.js', import.meta.url));
}

/** The view mode of the request (?view=…), the first mode when unknown. */
export function currentViewMode(ctx) {
  const modes = ctx.app.searchViewModes ?? DEFAULT_VIEW_MODES;
  const wanted = ctx.query.get('view');
  return modes.find((m) => m.param === wanted || m.aliases?.includes(wanted)) ?? modes[0];
}

/** Facet counts as Angular shows them (19K). */
function compact(ctx, n) {
  return new Intl.NumberFormat(ctx.lang, { notation: 'compact' }).format(n);
}

/** Label of a facet value as Angular shows it. */
function valueLabel(ctx, filter, value) {
  const key = `ng:search.filters.${filter}.${value}`;
  const text = ctx.t(key);
  // a hierarchical vocabulary's value ("Field::Discipline"): the last segment, the path as the tooltip
  return text === key ? hierarchyLabel(value) : text;
}

function facetHead(ctx, name) {
  const key = `ng:search.filters.filter.${name}.head`;
  const text = ctx.t(key);
  return text === key ? name : text;
}

/** Normalizes the visitor's parameters (Angular aliases included). */
function readParams(ctx, keep) {
  const q = ctx.query;
  const params = new URLSearchParams();
  for (const key of ['query', ...keep]) {
    if (q.get(key)) {
      params.set(key, q.get(key));
    }
  }
  for (const [key, value] of q.entries()) {
    if (key.startsWith('f.') && value !== '') {
      params.append(key, value);
    }
  }
  const sort = q.get('sort') || (q.get('spc.sf') ? `${q.get('spc.sf')},${(q.get('spc.sd') || 'DESC').toUpperCase()}` : '');
  const rpp = Number(q.get('rpp') || q.get('spc.rpp'));
  const page = Math.max(1, Number.parseInt(q.get('page') || q.get('spc.page') || '1', 10) || 1);
  return { params, sort, rpp, page };
}

/** f.* parameters as the REST API wants them (date ranges as [min TO max]). */
function restFilters(params, fixed) {
  const out = [];
  const ranges = new Map();
  for (const [key, value] of params.entries()) {
    const m = /^f\.(.+)\.(min|max)$/.exec(key);
    if (m) {
      ranges.set(m[1], { ...ranges.get(m[1]), [m[2]]: value });
    } else if (key.startsWith('f.')) {
      out.push([key, value]);
    }
  }
  for (const [name, { min = '*', max = '*' }] of ranges) {
    out.push([`f.${name}`, `[${min} TO ${max}],equals`]);
  }
  return [...out, ...fixed];
}

function urlWith(basePath, params, changes = {}) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    next.delete(key);
    if (value != null && value !== '') {
      next.set(key, value);
    }
  }
  const s = next.toString();
  return s ? `${basePath}?${s}` : basePath;
}

async function topCommunities(ctx) {
  const r = await ctx.api.get('/api/core/communities/search/top?size=100&sort=dc.title,ASC', ctx.shared);
  return list(r.body, 'communities');
}

async function opensearchEnabled(ctx) {
  const r = await ctx.api.get('/api/config/properties/websvc.opensearch.enable', ctx.shared);
  return r.ok && r.body?.values?.[0] === 'true';
}

/**
 * Runs a search and renders it.
 * @param {object} o  basePath, configuration, scope (fixed), fixed ([[key, value]]),
 *                    keep (extra URL parameters to keep), form (search box), scopes (scope selector),
 *                    csvExport (Angular's showCsvExport: the CSV export button for administrators),
 *                    quickSearch (false: the query field without data-quick-search, the hook
 *                    of a quick-search plugin; fixed-filter searches never have it),
 *                    defaultSort ("<field>,ASC|DESC" without ?sort=), fallbackSort (used
 *                    instead when defaultSort is not one of the configuration's sort options)
 * @returns {Promise<{redirect?: string, error?: string, body?: any, head?: any, data?: object}>}
 */
export async function searchView(ctx, o) {
  const { t } = ctx;
  const basePath = o.basePath ?? '/search';
  // the view mode stays when filters, sorting or the query change (Angular: queryParamsHandling merge)
  const keep = [...(o.scope ? [] : ['scope']), ...(o.keep ?? []), 'view', 'cols'];
  // facet value search: ?fq.author=smi → f.author=smi,query
  for (const [key, value] of ctx.query.entries()) {
    if (key.startsWith('fq.')) {
      const next = new URLSearchParams(ctx.query);
      next.delete(key);
      next.delete('page');
      if (value.trim()) {
        next.append(`f.${key.slice(3)}`, `${value.trim()},query`);
      }
      return { redirect: `${basePath}?${next}` };
    }
  }
  const read = readParams(ctx, keep);
  const { params, rpp, page } = read;
  const configuration = o.configuration || ctx.query.get('configuration') || 'default';
  const scope = o.scope || params.get('scope') || '';
  const size = PAGE_SIZES.includes(rpp) ? rpp : ctx.config.pageSize;
  const filters = restFilters(params, o.fixed ?? []);

  const common = new URLSearchParams({ configuration });
  if (params.get('query')) {
    common.set('query', params.get('query'));
  }
  if (scope) {
    common.set('scope', scope);
  }
  for (const [key, value] of filters) {
    common.append(key, value);
  }
  const config = await ctx.api.get(`/api/discover/search?configuration=${encodeURIComponent(configuration)}`
    + `${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`, ctx.shared);
  const facets = (config.body?.filters ?? []).filter((f) => f.hasFacets);
  const sortOptions = config.body?.sortOptions ?? [];
  const defaultSort = o.fallbackSort && !sortValues(sortOptions).includes(o.defaultSort) ? o.fallbackSort : o.defaultSort;
  const sort = read.sort || defaultSort || '';
  const more = Number(ctx.query.get(`more.${ctx.query.get('more')}`)) || 0;
  const facetValues = (f) => {
    const fp = new URLSearchParams(common);
    const wanted = FACET_SIZE + (ctx.query.get('more') === f.filter ? Math.max(FACET_STEP, more) : 0);
    fp.set('size', wanted + 1);
    // a date filter's "from" and "to" lists: the years that have items in the scope (shared cache)
    return Promise.all([
      ctx.api.get(`/api/discover/facets/${encodeURIComponent(f.filter)}?${fp}`),
      f.type === 'date' ? yearsWithItems(ctx, { filter: f.filter, scope, fixed: o.fixed ?? [] }) : null,
    ]).then(([r, years]) => ({ filter: f, wanted, r, years }));
  };
  const facetData = ({ filter, wanted, r, years }) => {
    const values = list(r.body, 'values');
    return {
      name: filter.filter, type: filter.type, open: filter.openByDefault, values: values.slice(0, wanted), more: values.length > wanted, wanted, years,
    };
  };

  // live search (search.js): one facet alone, one REST request
  const fragment = ctx.fragment ?? null;
  if (fragment?.startsWith('facet:')) {
    const filter = facets.find((f) => f.filter === fragment.slice('facet:'.length));
    if (!filter) {
      ctx.fail(404);
    }
    const facet = facetData(await facetValues(filter));
    ctx.sendFragment(facet.values.length ? facetBlock(ctx, { params, basePath }, facet) : '');
  }
  // the results alone (fragment "search"), or a page for a visitor running
  // JavaScript: the filters as placeholders, filled in by search.js
  const lazy = fragment === 'search' || (fragment === null && ctx.clientJs);

  const resultParams = new URLSearchParams(common);
  resultParams.set('page', page - 1);
  resultParams.set('size', size);
  const view = currentViewMode(ctx);
  if (view.id === 'grid' || view.id === 'covers' || view.id === 'cards') {
    resultParams.append('embed', 'logo'); // community / collection cards show their logo
  }
  if (sort && sort !== 'score,DESC') {
    resultParams.set('sort', sort);
  }
  const [results, communities, feed, scopeObject, csv, ...loaded] = await Promise.all([
    ctx.api.get(`/api/discover/search/objects?${resultParams}`),
    o.scopes === false ? [] : topCommunities(ctx),
    opensearchEnabled(ctx),
    scope && !o.scope ? findByUuid(ctx, scope, ctx.shared) : null,
    o.csvExport && ctx.user ? exportState(ctx) : null,
    ...(lazy ? [] : facets.map(facetValues)),
  ]);
  if (results.status === 400 || results.status === 422) {
    return { error: results.body?.message ?? 'Bad query' };
  }
  if (!results.ok) {
    ctx.fail(results.status === 404 ? 404 : 500);
  }
  const data = {
    basePath, params, configuration, scope, size, sort, sortOptions, feed, defaultSort, view,
    communities, scopeName: scopeObject?.name ?? null,
    // Angular's searchConfig: the configuration only when one is chosen (route, ?configuration=)
    csv: csv && { state: csv, configuration: o.configuration || ctx.query.get('configuration') || '', fixed: o.fixed ?? [] },
    objects: await attachThumbnails(ctx.api, searchObjects(results.body), ctx.shared)
      .then((objects) => (view.id === 'covers' || view.id === 'cards' ? attachItemCounts(ctx, objects) : objects)),
    page: searchPage(results.body),
    lazy,
    facetConfigs: facets,
    facets: loaded.map(facetData),
    searchEvent: o.trackStatistics ? searchEvent(results.body, { params, configuration, scope, sort, page }) : null,
  };
  // plugins may load more for their components (contrib iplweb-portal: the collections' icons)
  await ctx.app.runHooks('search.loaded', ctx, data);
  const head = feed
    ? html`<link rel="alternate" type="application/atom+xml" title="${t('ng:feed.description')}" href="${feedUrl(data)}">` : '';
  const body = render(ctx, data, o);
  ctx.useScript('live-search');
  if (fragment === 'search') {
    ctx.sendFragment(body);
  }
  return { data, head, body };
}

/**
 * The item counts of the communities and collections among the results (the
 * covers and cards views show them on their sheets): archivedItemsCount, which
 * DSpace leaves at -1, filled in by a search in each one's scope (shared
 * between visitors for a while, as the thumbnails). A count that cannot be
 * told is left out.
 */
async function attachItemCounts(ctx, objects) {
  const comcols = objects.filter((o) => (o?.type === 'community' || o?.type === 'collection') && o.uuid
    && !(Number.isFinite(o.archivedItemsCount) && o.archivedItemsCount >= 0));
  await Promise.all(comcols.map(async (o) => {
    try {
      const r = await ctx.api.get(`/api/discover/search/objects?dsoType=ITEM&size=1&scope=${o.uuid}`, ctx.shared);
      const n = r.ok ? r.body?._embedded?.searchResult?.page?.totalElements : null;
      if (Number.isFinite(n)) {
        o.archivedItemsCount = n;
      }
    } catch (error) {
      // a timeout or reset: this sheet goes without its count, the page is still rendered
      console.error('item count', o.uuid, error);
    }
  }));
  return objects;
}

/**
 * The body of Angular's search event (SearchService.trackSearch, posted to
 * /api/statistics/searchevents by StatisticsService.trackSearchEvent): the
 * statistics plugin's script posts it once for every search shown.
 */
function searchEvent(body, { params, configuration, scope, sort, page }) {
  const info = searchPage(body);
  const [by, order] = (sort || 'score,DESC').split(',');
  const event = {
    page: { size: info.size, totalElements: info.totalElements, totalPages: info.totalPages, number: page },
    sort: { by, order: (order || 'DESC').toLowerCase() },
    configuration,
  };
  if (params.get('query')) {
    event.query = params.get('query');
  }
  if (scope) {
    event.scope = scope;
  }
  const applied = (body?.appliedFilters ?? []).map((f) => ({
    filter: f.filter, operator: f.operator, value: f.value, label: f.label,
  }));
  if (applied.length) {
    event.appliedFilters = applied;
  }
  return event;
}

function feedUrl(data) {
  const p = new URLSearchParams({ format: 'atom', query: data.params.get('query') || '*' });
  if (data.scope) {
    p.set('scope', data.scope);
  }
  return `/opensearch/search?${p}`;
}

function hiddenInputs(params, skip) {
  return [...params.entries()].filter(([k]) => !skip.includes(k)).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
}

function facetBlock(ctx, data, facet) {
  const { t } = ctx;
  const { params, basePath } = data;
  const base = new URLSearchParams(params);
  base.delete('page');
  const applied = params.getAll(`f.${facet.name}`);
  const items = facet.values.map((v) => {
    const href = new URL(v._links.search.href);
    let next = new URLSearchParams(base);
    let selected = false;
    // DSpace's link repeats the filters already applied and appends this
    // value's own filter last: only that one says what this value is.
    const own = href.searchParams.getAll(`f.${facet.name}`).at(-1);
    for (const [key, value] of own === undefined ? [] : [[`f.${facet.name}`, own]]) {
      const range = RANGE.exec(value);
      if (range) {
        selected = params.get(`${key}.min`) === range[1] && params.get(`${key}.max`) === range[2];
        next.set(`${key}.min`, range[1]);
        next.set(`${key}.max`, range[2]);
      } else if (applied.includes(value)) {
        selected = true;
        const rest = next.getAll(key).filter((x) => x !== value);
        next.delete(key);
        rest.forEach((x) => next.append(key, x));
      } else {
        next.append(key, value);
      }
    }
    if (selected && RANGE.test(href.searchParams.get(`f.${facet.name}`) ?? '')) {
      next.delete(`f.${facet.name}.min`);
      next.delete(`f.${facet.name}.max`);
    }
    next = urlWith(basePath, next);
    return html`<li${selected ? html` class="selected"` : ''}><a href="${next}" rel="nofollow">${selected ? '☑ ' : ''}${valueLabel(ctx, facet.name, v.label)}</a> <span class="count">${compact(ctx, v.count)}</span></li>`;
  });
  const showMore = facet.more
    ? html`<a class="more" href="${urlWith(basePath, base, { more: facet.name, [`more.${facet.name}`]: facet.wanted - FACET_SIZE + FACET_STEP })}" rel="nofollow">${t('ng:search.filters.filter.show-more')}</a>` : '';
  const showLess = facet.wanted > FACET_SIZE
    ? html`<a class="more" href="${urlWith(basePath, base, { more: null, [`more.${facet.name}`]: null })}" rel="nofollow">${t('ng:search.filters.filter.show-less')}</a>` : '';
  let extra = '';
  if (facet.type === 'date') {
    const key = `f.${facet.name}`;
    extra = html`<form class="facet-range" action="${basePath}">${hiddenInputs(base, [`${key}.min`, `${key}.max`, 'more'])}
${yearSelect(ctx, facet, 'min', params.get(`${key}.min`))}
${yearSelect(ctx, facet, 'max', params.get(`${key}.max`))}
<button type="submit" class="small">${t('ng:search.filters.search.submit')}</button></form>`;
  } else if (facet.type === 'text' || facet.type === 'hierarchical') {
    const placeholder = t(`ng:search.filters.filter.${facet.name}.label`);
    extra = html`<form class="facet-search" action="${basePath}">${hiddenInputs(base, ['more'])}
<input name="fq.${facet.name}" placeholder="${placeholder.startsWith('ng:') ? facetHead(ctx, facet.name) : placeholder}" aria-label="${facetHead(ctx, facet.name)}">
<button type="submit" class="small">${t('ng:search.filters.search.submit')}</button></form>`;
  }
  const { selected, open } = facetState(ctx, params, facet.name, facet.open);
  return html`<details class="facet" data-facet="${facet.name}"${selected ? ' data-applied' : ''}${open ? ' open' : ''}><summary>${facetHead(ctx, facet.name)}</summary>
<ul>${items}</ul>${showMore}${showLess}${extra}</details>`;
}

/**
 * "Start" or "End" of a date filter: a list of the years that have items in
 * the scope (plugins/common/years.mjs) instead of Angular's text field, so no
 * year without items can be chosen. A value from a link (a full date, a year
 * without items) stays selectable as it is.
 */
function yearSelect(ctx, facet, end, value) {
  const { t } = ctx;
  const key = `f.${facet.name}.${end}`;
  const info = facet.years ?? { years: [], min: null, max: null };
  const chosen = value ?? '';
  const year = yearParam(chosen);
  const options = yearOptions(info, year).map(String);
  if (chosen && !options.includes(chosen)) {
    options.push(chosen);
  }
  const empty = end === 'min' ? t('search.year.oldest') : t('search.year.newest');
  return html`<label>${t(`ng:search.filters.filter.${facet.name}.${end}.label`)} <select name="${key}">
<option value=""${chosen ? '' : ' selected'}>${empty}</option>
${options.map((y) => html`<option value="${y}"${y === chosen ? ' selected' : ''}>${y}</option>`)}</select></label>`;
}

/**
 * Angular: a filter is open when the configuration says so (openByDefault)
 * or when a value is applied (SearchFilterComponent expands it); here also
 * while "Show more" pages through it.
 */
function facetState(ctx, params, name, openByDefault) {
  const selected = params.getAll(`f.${name}`).length > 0 || params.has(`f.${name}.min`) || params.has(`f.${name}.max`);
  return { selected, open: Boolean(openByDefault || selected || ctx.query.get('more') === name) };
}

/**
 * A filter whose values search.js loads (fragment "facet:<name>"): its
 * heading, open or closed as it will be, and Angular's loading message.
 */
function facetPlaceholder(ctx, params, filter) {
  const { selected, open } = facetState(ctx, params, filter.filter, filter.openByDefault);
  return html`<details class="facet" data-facet="${filter.filter}" data-live-facet="${filter.filter}" aria-busy="true"${selected ? ' data-applied' : ''}${open ? ' open' : ''}><summary>${facetHead(ctx, filter.filter)}</summary>
${dsLoading(ctx.t('ng:loading.default'), { className: 'facet-loading' })}</details>`;
}

function appliedChips(ctx, data) {
  const chips = [];
  for (const [key, value] of data.params.entries()) {
    if (!key.startsWith('f.')) {
      continue;
    }
    const m = /^f\.(.+?)(\.(min|max))?$/.exec(key);
    const name = m[1];
    const labelKey = `ng:search.filters.applied.${key}`;
    const label = ctx.t(labelKey) === labelKey ? facetHead(ctx, name) : ctx.t(labelKey);
    const shown = m[3] ? value : valueLabel(ctx, name, value.replace(/,(equals|query|authority|notequals|contains|notcontains|notauthority)$/, ''));
    const next = new URLSearchParams(data.params);
    const rest = next.getAll(key).filter((v) => v !== value);
    next.delete(key);
    rest.forEach((v) => next.append(key, v));
    chips.push(html`<a class="chip" href="${urlWith(data.basePath, next)}" rel="nofollow" title="${ctx.t('search.remove')}">${label}: ${shown} ✕</a>`);
  }
  return chips.length ? html`<div class="applied">${chips}</div>` : '';
}

/** The values of the sort select ("<field>,ASC|DESC"; relevance: score,DESC). */
function sortValues(sortOptions) {
  return sortOptions.map((o) => `${o.name},${(o.sortOrder || 'desc').toUpperCase()}`);
}

function settings(ctx, data) {
  const { t } = ctx;
  const options = data.sortOptions.map((o) => {
    const dir = (o.sortOrder || 'desc').toUpperCase();
    const value = o.name === 'score' ? (data.defaultSort ? 'score,DESC' : '') : `${o.name},${dir}`;
    const key = `ng:sorting.${o.name}.${dir}`;
    return { value, label: t(key) === key ? `${o.name} ${dir}` : t(key) };
  });
  const current = data.sort ?? '';
  return html`<form class="sort" action="${data.basePath}">
${hiddenInputs(data.params, ['sort', 'rpp', 'page'])}
<label>${t('ng:search.sidebar.settings.sort-by')} <select name="sort" data-autosubmit>${options.map((o) => html`<option value="${o.value}"${current === o.value ? ' selected' : ''}>${o.label}</option>`)}</select></label>
<label>${t('ng:search.sidebar.settings.rpp')} <select name="rpp" data-autosubmit>${PAGE_SIZES.map((n) => html`<option${data.size === n ? ' selected' : ''}>${n}</option>`)}</select></label>
<noscript><button type="submit">OK</button></noscript>
</form>`;
}

function searchBox(ctx, data, o) {
  const { t } = ctx;
  const scopeSelect = o.scopes === false ? '' : html`<select name="scope" aria-label="${t('ng:search.form.scope.all')}">
<option value="">${t('ng:search.form.scope.all')}</option>
${data.scope && !data.communities.some((c) => c.uuid === data.scope) ? html`<option value="${data.scope}" selected>${data.scopeName ?? data.scope}</option>` : ''}
${data.communities.map((c) => html`<option value="${c.uuid}"${c.uuid === data.scope ? ' selected' : ''}>${c.name}</option>`)}
</select>`;
  return html`<form class="search-form with-scope" action="${data.basePath}" role="search">
${scopeSelect}
${hiddenInputs(data.params, ['query', 'scope', 'page'].concat([...data.params.keys()].filter((k) => k.startsWith('f.'))))}
<input type="search" name="query" value="${data.params.get('query') ?? ''}"${o.quickSearch === false || o.fixed ? '' : html` data-quick-search="page"${o.scope ? html` data-quick-search-scope="${o.scope}"` : ''}`} placeholder="${t('ng:search.search-form.placeholder')}" aria-label="${t('ng:search.form.search')}">
<button type="submit">${t('ng:search.form.search')}</button>
</form>`;
}

/**
 * Angular's ds-view-mode-switch: one button per view mode; a switch keeps the
 * query, filters and sorting and goes back to page 1 (SearchService.setViewMode,
 * which also leaves a page size of 1 for 10).
 */
function viewSwitch(ctx, data) {
  const { t } = ctx;
  const modes = ctx.app.searchViewModes ?? DEFAULT_VIEW_MODES;
  if (modes.length < 2) {
    return ''; // one mode (SEARCH_VIEWS): nothing to switch
  }
  return html`<div class="view-mode-switch">${modes.map((m) => {
    const label = t(m.label);
    const href = withQuery(ctx.url, {
      view: m.param, page: null, 'spc.page': null, ...(data.size === 1 ? { rpp: 10, 'spc.rpp': null } : {}),
    });
    const current = m.id === data.view.id;
    return html`<a class="view-mode${current ? ' active' : ''}" href="${href}" aria-current="${String(current)}" aria-label="${label}" title="${label}" rel="nofollow" data-test="${m.test}">${raw(m.icon)}</a>`;
  })}</div>`;
}

/**
 * The covers view's "Covers in a row" switch (?cols=, COVERS_COLUMNS): one
 * link per allowed number, the current one marked; none with one number.
 * Keeps the rest of the URL and the page.
 */
function columnSwitch(ctx) {
  const allowed = ctx.config.results?.coverColumns ?? DEFAULT_COLUMNS;
  if (allowed.length < 2) {
    return '';
  }
  const current = currentCoverColumns(ctx);
  const label = ctx.t('search.covers.columns');
  return html`<div class="cover-columns" role="group" aria-label="${label}"><span class="cover-columns-label" aria-hidden="true">${label}</span>${allowed.map((n) => html`<a class="cover-column${n === current ? ' active' : ''}" href="${withQuery(ctx.url, { cols: n })}" aria-current="${String(n === current)}" rel="nofollow">${n}</a>`)}</div>`;
}

function render(ctx, data, o) {
  const { t } = ctx;
  const { page } = data;
  const from = page.totalElements ? page.number * page.size + 1 : 0;
  const to = Math.min(page.totalElements, (page.number + 1) * page.size);
  const showing = html`${t('ng:pagination.showing.label')}${t('ng:pagination.showing.detail', {
    range: `${from} - ${to}`, total: page.totalElements,
  })}`;
  const reset = new URLSearchParams();
  for (const key of ['query', ...(o.keep ?? []), ...(o.scope ? [] : ['scope']), 'view', 'cols']) {
    if (data.params.get(key)) {
      reset.set(key, data.params.get(key));
    }
  }
  const hasFilters = [...data.params.keys()].some((k) => k.startsWith('f.'));
  // placeholders: a browser that ran scripts before (plain_js) but has them off now gets a way to the filters
  const facets = data.lazy
    ? html`<noscript><p><a href="/_plain/nojs?next=${encodeURIComponent(ctx.url.pathname + ctx.url.search)}" rel="nofollow">${t('search.filters.nojs')}</a></p></noscript>
${data.facetConfigs.map((f) => facetPlaceholder(ctx, data.params, f))}`
    : data.facets.filter((f) => f.values.length).map((f) => facetBlock(ctx, data, f));
  const views = viewSwitch(ctx, data);
  // phones (Angular: search-controls above the results, the sidebar off-canvas):
  // the switch and "Search Tools", a link to the sidebar (themes may slide it in)
  const controls = html`<div class="search-controls">${views}
<a class="button secondary open-sidebar" href="#search-sidebar" aria-controls="search-sidebar" data-search-tools>${raw(ICONS.sliders)} ${t('ng:search.sidebar.open')}</a></div>`;
  // data-instant-region: instant navigation (plugins/instant, swap mode) replaces only this on the same page;
  // data-live-search: search.js loads other results of this path in place (its fragments "search" and "facet:<name>");
  // data-search-event: posted to DSpace's search statistics (plugins/statistics/beacon.js)
  return html`<div class="search-view" data-instant-region="search" data-live-search="${data.basePath}" data-live-facets="${data.facetConfigs.map((f) => f.filter).join(' ')}"${data.searchEvent ? html` data-search-event="${JSON.stringify(data.searchEvent)}"` : ''}>${o.form === false ? '' : searchBox(ctx, data, o)}
<div class="search-layout">
  <aside class="facets" id="search-sidebar" aria-label="${t('ng:search.filters.head')}">
    <div class="sidebar-options"><small class="results">${page.totalElements} ${t('ng:search.sidebar.results')}</small>
    <button type="button" class="close-sidebar" aria-controls="search-content" data-search-tools-close>${raw(ICONS.back)} ${t('ng:search.sidebar.close')}</button></div>
    <div class="sidebar-view-modes">${views}</div>
    <h2 class="facets-title">${t('ng:search.filters.head')}</h2>
    ${facets}
    <p>${hasFilters
    ? html`<a class="button secondary small" href="${urlWith(data.basePath, reset)}">${t('ng:search.filters.reset')}</a>`
    // nothing to reset: a disabled button (a link would be announced and reached by Tab, WCAG 4.1.2)
    : html`<button type="button" class="button secondary small disabled" disabled>${t('ng:search.filters.reset')}</button>`}</p>
    <h2 class="facets-title">${t('ng:search.sidebar.settings.title')}</h2>
    ${settings(ctx, data)}
  </aside>
  <section class="results-section" id="search-content">
    ${controls}
    <h2 class="results-title" data-instant-anchor>${t('ng:search.results.head')}</h2>
    ${data.csv ? exportButton(ctx, {
    ...data.csv, query: data.params.get('query') ?? '', scope: data.scope, params: data.params, total: data.page.totalElements,
  }) : ''}
    <div class="search-head">
      <p class="showing" data-instant-announce>${page.totalElements ? showing : ''}</p>
      ${data.feed ? html`<a class="rss" href="${feedUrl(data)}" title="${t('ng:feed.description')}" rel="nofollow">RSS</a>` : ''}
      ${data.view.id === 'covers' ? columnSwitch(ctx) : ''}
      ${ctx.slot('search.head', data)}
    </div>
    ${appliedChips(ctx, data)}
    ${dsLoading(t('ng:loading.search-results'), { className: 'live-loading', hidden: true })}
    ${ctx.slot('search.results', data)}
    ${data.objects.length ? (data.view.id === 'covers' ? ctx.c.resultCovers(data.objects, { columns: currentCoverColumns(ctx) })
      : data.view.id === 'cards' ? ctx.c.resultCards(data.objects)
      : data.view.id === 'grid' ? ctx.c.resultGrid(data.objects) : ctx.c.resultList(data.objects))
    : html`<p class="empty">${t('ng:search.results.empty')}</p>`}
    ${ctx.c.pagination({ page: page.number, totalPages: page.totalPages })}
  </section>
</div></div>`;
}

/** Angular's type badge ("Publication", "Person", "Item", …) on every item in lists. */
function badgeFor(ctx, item) {
  const type = item.entityType && item.entityType !== 'none' ? item.entityType.toLowerCase() : 'none';
  const key = `ng:${type}.listelement.badge`;
  return ctx.t(key) === key ? item.entityType : ctx.t(key);
}

export default {
  name: 'search',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./search.css', import.meta.url));
    useLiveSearch(app);
    app.messages({
      en: {
        'search.remove': 'Remove filter', 'search.error': 'The search could not be run: {message}', 'search.filters.nojs': 'Show the filters',
        'search.year.oldest': 'the oldest', 'search.year.newest': 'the newest',
        'search.view-switch.show-covers': 'Show as covers', 'search.view-switch.show-cards': 'Show as cards', 'search.covers.columns': 'Covers in a row',
      },
      pl: {
        'search.remove': 'Usuń filtr', 'search.error': 'Nie udało się wyszukać: {message}', 'search.filters.nojs': 'Pokaż filtry',
        'search.year.oldest': 'najstarsze', 'search.year.newest': 'najnowsze',
        'search.view-switch.show-covers': 'Wyświetl jako okładki', 'search.view-switch.show-cards': 'Wyświetl jako karty', 'search.covers.columns': 'Okładek w rzędzie',
      },
    });

    app.component('typeBadge', (ctx, dso) => html`<span class="badge">${dso.type === 'item' || !dso.type ? badgeFor(ctx, dso) : ctx.t(`ng:${dso.type}.listelement.badge`)}</span>`);
    app.component('itemCard', (ctx, item, next) => {
      const card = String(next(ctx, item));
      const badge = String(ctx.c.typeBadge(item));
      return raw(card.replace(/(<div class="card-body">\s*)(<span class="badge">[^<]*<\/span>)?/, `$1${badge}`));
    });

    app.searchView = searchView;
    // SEARCH_VIEWS: which of list, cards, grid and covers, in which order (the first the default)
    app.searchViewModes = (app.config.results?.views ?? DEFAULT_VIEWS)
      .map((id) => DEFAULT_VIEW_MODES.find((m) => m.id === id)).filter(Boolean);

    /** Related-items search under an entity page (Angular's tabbed-related-entities-search). */
    app.relatedSearch = async (ctx, item, tabs) => {
      const active = tabs.find((x) => x.filter === ctx.query.get('tab')) ?? tabs[0];
      const view = await searchView(ctx, {
        basePath: ctx.url.pathname,
        configuration: active.configuration,
        csvExport: true,
        fixed: [[`f.${active.filter}`, `${item.uuid},equals`]],
        keep: tabs.length > 1 ? ['tab'] : [],
      });
      if (view.redirect || view.error) {
        return view.error ? html`<p class="notice">${ctx.t('search.error', { message: view.error })}</p>` : '';
      }
      const nav = tabs.length > 1
        ? html`<nav class="tabs" role="tablist">${tabs.map((x) => html`<a role="tab" href="${ctx.url.pathname}?tab=${x.filter}"${x === active ? html` aria-selected="true" class="active"` : ''}>${ctx.t(`ng:item.page.relationships.${x.label}`)}</a>`)}</nav>`
        : '';
      return html`<section class="related-search" data-instant-region="related-search">${nav}${view.body}</section>`;
    };

    const page = async (ctx, configuration) => {
      const { t } = ctx;
      // Angular shows the CSV export, and posts search events (trackStatistics), on /search, not on /search/<configuration>
      const view = await searchView(ctx, { configuration, csvExport: configuration === null, trackStatistics: configuration === null });
      if (view.redirect) {
        return { redirect: view.redirect, status: 302 };
      }
      const query = ctx.query.get('query') ?? '';
      if (view.error) {
        return {
          title: t('ng:search.title'), status: 400, cacheable: false,
          body: html`<h1 class="visually-hidden">${t('ng:search.title')}</h1>${ctx.c.searchForm({ query })}<p class="notice">${t('search.error', { message: view.error })}</p>`,
        };
      }
      return {
        title: t('ng:search.title'),
        head: html`<meta name="robots" content="noindex, follow">${view.head}`,
        bodyClass: 'page-search',
        body: html`<h1 class="visually-hidden">${t('ng:search.title')}</h1>${view.body}`,
      };
    };
    // varyClient: visitors running JavaScript get the filters as placeholders (search.js fills them in)
    app.route('/search', (ctx) => page(ctx, null), { varyClient: true });
    app.route('/search/:configuration', (ctx) => page(ctx, ctx.params.configuration), { varyClient: true });

    app.siteFeatures('administratorOf');
    app.endpoint('POST', '/_plain/search-export', (req, res, ctx) => startExport(ctx));
  },
};
