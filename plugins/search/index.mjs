// Search, as in dspace-angular 10.1:
//   /search, /search/<configuration>
//   ?query=…&scope=<uuid>&sort=<field>,<ASC|DESC>&rpp=…&page=…
//   &f.<filter>=<value>,<operator>   facet filters
//   &f.dateIssued.min=…&f.dateIssued.max=…   date range
// Angular's own parameters (spc.page, spc.rpp, spc.sf, spc.sd) are accepted too,
// so links copied from the Angular UI work.
//
// The renderer (searchView) is reused for the scoped search of communities and
// collections and for the related-items tabs of entity pages
// (app.relatedSearch), with a fixed scope or fixed filters.
//
// Requests: the discovery configuration (shared), the results, and one per
// facet, all in parallel.
//
// Administrators get Angular's "Export search results as CSV" button on
// /search and on the related-items tabs (export-csv.mjs).

import { list } from '../../src/core/api.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { searchObjects, searchPage } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { findByUuid } from '../common/rest.mjs';
import { exportButton, exportState, startExport } from './export-csv.mjs';

const FACET_SIZE = 5;
const FACET_STEP = 5;
const PAGE_SIZES = [1, 5, 10, 20, 40, 60, 80, 100];
const RANGE = /^\[(\S+) TO (\S+)\],equals$/;

/** Facet counts as Angular shows them (19K). */
function compact(ctx, n) {
  return new Intl.NumberFormat(ctx.lang, { notation: 'compact' }).format(n);
}

/** Label of a facet value as Angular shows it. */
function valueLabel(ctx, filter, value) {
  const key = `ng:search.filters.${filter}.${value}`;
  const text = ctx.t(key);
  return text === key ? value : text;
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
 *                    csvExport (Angular's showCsvExport: the CSV export button for administrators)
 * @returns {Promise<{redirect?: string, error?: string, body?: any, head?: any, data?: object}>}
 */
export async function searchView(ctx, o) {
  const { t } = ctx;
  const basePath = o.basePath ?? '/search';
  const keep = [...(o.scope ? [] : ['scope']), ...(o.keep ?? [])];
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
  const sort = read.sort || o.defaultSort || '';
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
  const more = Number(ctx.query.get(`more.${ctx.query.get('more')}`)) || 0;

  const resultParams = new URLSearchParams(common);
  resultParams.set('page', page - 1);
  resultParams.set('size', size);
  resultParams.set('embed', 'thumbnail');
  if (sort && sort !== 'score,DESC') {
    resultParams.set('sort', sort);
  }
  const [results, communities, feed, scopeObject, csv, ...facetValues] = await Promise.all([
    ctx.api.get(`/api/discover/search/objects?${resultParams}`),
    o.scopes === false ? [] : topCommunities(ctx),
    opensearchEnabled(ctx),
    scope && !o.scope ? findByUuid(ctx, scope, ctx.shared) : null,
    o.csvExport && ctx.user ? exportState(ctx) : null,
    ...facets.map((f) => {
      const fp = new URLSearchParams(common);
      const wanted = FACET_SIZE + (ctx.query.get('more') === f.filter ? Math.max(FACET_STEP, more) : 0);
      fp.set('size', wanted + 1);
      return ctx.api.get(`/api/discover/facets/${f.filter}?${fp}`).then((r) => ({ filter: f, wanted, r }));
    }),
  ]);
  if (results.status === 400 || results.status === 422) {
    return { error: results.body?.message ?? 'Bad query' };
  }
  if (!results.ok) {
    ctx.fail(results.status === 404 ? 404 : 500);
  }
  const data = {
    basePath, params, configuration, scope, size, sort, sortOptions, feed, defaultSort: o.defaultSort,
    communities, scopeName: scopeObject?.name ?? null,
    // Angular's searchConfig: the configuration only when one is chosen (route, ?configuration=)
    csv: csv && { state: csv, configuration: o.configuration || ctx.query.get('configuration') || '', fixed: o.fixed ?? [] },
    objects: searchObjects(results.body),
    page: searchPage(results.body),
    facets: facetValues.map(({ filter, wanted, r }) => {
      const values = list(r.body, 'values');
      return { name: filter.filter, type: filter.type, open: filter.openByDefault, values: values.slice(0, wanted), more: values.length > wanted, wanted };
    }),
  };
  const head = feed
    ? html`<link rel="alternate" type="application/atom+xml" title="${t('ng:feed.description')}" href="${feedUrl(data)}">` : '';
  return { data, head, body: render(ctx, data, o) };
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
<label>${t(`ng:search.filters.filter.${facet.name}.min.label`)} <input name="${key}.min" inputmode="numeric" size="6" value="${params.get(`${key}.min`) ?? ''}" placeholder="${t(`ng:search.filters.filter.${facet.name}.min.placeholder`)}"></label>
<label>${t(`ng:search.filters.filter.${facet.name}.max.label`)} <input name="${key}.max" inputmode="numeric" size="6" value="${params.get(`${key}.max`) ?? ''}" placeholder="${t(`ng:search.filters.filter.${facet.name}.max.placeholder`)}"></label>
<button type="submit" class="small">${t('ng:search.filters.search.submit')}</button></form>`;
  } else if (facet.type === 'text' || facet.type === 'hierarchical') {
    const placeholder = t(`ng:search.filters.filter.${facet.name}.label`);
    extra = html`<form class="facet-search" action="${basePath}">${hiddenInputs(base, ['more'])}
<input name="fq.${facet.name}" placeholder="${placeholder.startsWith('ng:') ? facetHead(ctx, facet.name) : placeholder}" aria-label="${facetHead(ctx, facet.name)}">
<button type="submit" class="small">${t('ng:search.filters.search.submit')}</button></form>`;
  }
  const open = facet.open || applied.length || params.has(`f.${facet.name}.min`) || params.has(`f.${facet.name}.max`) || ctx.query.get('more') === facet.name;
  return html`<details class="facet"${open ? ' open' : ''}><summary>${facetHead(ctx, facet.name)}</summary>
<ul>${items}</ul>${showMore}${showLess}${extra}</details>`;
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
<input type="search" name="query" value="${data.params.get('query') ?? ''}" placeholder="${t('ng:search.search-form.placeholder')}" aria-label="${t('ng:search.form.search')}">
<button type="submit">${t('ng:search.form.search')}</button>
</form>`;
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
  for (const key of ['query', ...(o.keep ?? []), ...(o.scope ? [] : ['scope'])]) {
    if (data.params.get(key)) {
      reset.set(key, data.params.get(key));
    }
  }
  const hasFilters = [...data.params.keys()].some((k) => k.startsWith('f.'));
  const facets = data.facets.filter((f) => f.values.length);
  return html`${o.form === false ? '' : searchBox(ctx, data, o)}
<div class="search-layout">
  <aside class="facets" aria-label="${t('ng:search.filters.head')}">
    <h2 class="facets-title">${t('ng:search.filters.head')}</h2>
    ${facets.map((f) => facetBlock(ctx, data, f))}
    <p><a class="button secondary small${hasFilters ? '' : ' disabled'}" href="${urlWith(data.basePath, reset)}">${t('ng:search.filters.reset')}</a></p>
    <h2 class="facets-title">${t('ng:search.sidebar.settings.title')}</h2>
    ${settings(ctx, data)}
  </aside>
  <section class="results-section">
    <h2 class="results-title">${t('ng:search.results.head')}</h2>
    ${data.csv ? exportButton(ctx, {
    ...data.csv, query: data.params.get('query') ?? '', scope: data.scope, params: data.params, total: data.page.totalElements,
  }) : ''}
    <div class="search-head">
      <p class="showing">${page.totalElements ? showing : ''}</p>
      ${data.feed ? html`<a class="rss" href="${feedUrl(data)}" title="${t('ng:feed.description')}" rel="nofollow">RSS</a>` : ''}
      ${ctx.slot('search.head', data)}
    </div>
    ${appliedChips(ctx, data)}
    ${ctx.slot('search.results', data)}
    ${data.objects.length ? ctx.c.resultList(data.objects) : html`<p class="empty">${t('ng:search.results.empty')}</p>`}
    ${ctx.c.pagination({ page: page.number, totalPages: page.totalPages })}
  </section>
</div>`;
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
    app.messages({
      en: { 'search.remove': 'Remove filter', 'search.error': 'The search could not be run: {message}' },
      pl: { 'search.remove': 'Usuń filtr', 'search.error': 'Nie udało się wyszukać: {message}' },
    });

    app.component('typeBadge', (ctx, dso) => html`<span class="badge">${dso.type === 'item' || !dso.type ? badgeFor(ctx, dso) : ctx.t(`ng:${dso.type}.listelement.badge`)}</span>`);
    app.component('itemCard', (ctx, item, next) => {
      const card = String(next(ctx, item));
      const badge = String(ctx.c.typeBadge(item));
      return raw(card.replace(/(<div class="card-body">\s*)(<span class="badge">[^<]*<\/span>)?/, `$1${badge}`));
    });

    app.searchView = searchView;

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
      return html`<section class="related-search">${nav}${view.body}</section>`;
    };

    const page = async (ctx, configuration) => {
      const { t } = ctx;
      // Angular shows the CSV export on /search, not on /search/<configuration>
      const view = await searchView(ctx, { configuration, csvExport: configuration === null });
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
    app.route('/search', (ctx) => page(ctx, null));
    app.route('/search/:configuration', (ctx) => page(ctx, ctx.params.configuration));

    app.siteFeatures('administratorOf');
    app.endpoint('POST', '/_plain/search-export', (req, res, ctx) => startExport(ctx));
  },
};
