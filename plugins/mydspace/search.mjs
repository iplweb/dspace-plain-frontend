// The search of MyDSpace and of the workflow administration page, as
// dspace-angular's ds-search does it for them (shared/search): a fixed set of
// discovery configurations (workspace, workflow, supervisedWorkspace,
// otherWorkspace, supervision), the configuration switch, facets, applied
// filters, sort, page size and pages. The result list is rendered by the
// caller (task cards with actions instead of plain item cards).
//
// URL parameters: configuration, query, sort=<field>,<ASC|DESC>, rpp, page,
// f.<filter>=<value>,<operator>, f.<filter>.min/max; Angular's spc.page,
// spc.rpp, spc.sf, spc.sd are accepted too.
//
// Requests: the discovery configuration (shared cache) and the results with
// their facets embedded (DSpace embeds the facet values in
// /api/discover/search/objects); a facet is asked for separately only when
// the visitor wants more of its values than DSpace embeds.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { hierarchyLabel } from '../../src/layout/util.mjs';
import { dsLoading } from '../common/loading.mjs';

export const PAGE_SIZES = [1, 5, 10, 20, 40, 60, 80, 100];

/**
 * The live search's page script (plugins/search/search.js), registered by
 * every plugin that renders this search (the same id and file as the search
 * plugin's: registering it twice is harmless), so it is there without it.
 */
export function useLiveSearch(app) {
  app.pageScript('live-search', new URL('../search/search.js', import.meta.url));
}
const FACET_SIZE = 5;
const FACET_STEP = 5;
const RANGE = /^\[(\S+) TO (\S+)\],equals$/;
const OPERATOR = /,(equals|query|authority|notequals|contains|notcontains|notauthority)$/;

function compact(ctx, n) {
  return new Intl.NumberFormat(ctx.lang, { notation: 'compact' }).format(n);
}

function valueLabel(ctx, filter, value) {
  const key = `ng:search.filters.${filter}.${value}`;
  const text = ctx.t(key);
  return text === key ? hierarchyLabel(value) : text;
}

function facetHead(ctx, name) {
  const key = `ng:search.filters.filter.${name}.head`;
  const text = ctx.t(key);
  return text === key ? name : text;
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

function hiddenInputs(params, skip) {
  return [...params.entries()].filter(([k]) => !skip.includes(k)).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
}

/** The visitor's parameters, normalized (Angular's aliases accepted). */
export function readParams(query) {
  const params = new URLSearchParams();
  for (const key of ['configuration', 'query']) {
    if (query.get(key)) {
      params.set(key, query.get(key));
    }
  }
  for (const [key, value] of query.entries()) {
    if (key.startsWith('f.') && value !== '') {
      params.append(key, value);
    }
  }
  const sort = query.get('sort') || (query.get('spc.sf') ? `${query.get('spc.sf')},${(query.get('spc.sd') || 'DESC').toUpperCase()}` : '');
  if (sort) {
    params.set('sort', sort);
  }
  const rpp = Number(query.get('rpp') || query.get('spc.rpp'));
  if (PAGE_SIZES.includes(rpp)) {
    params.set('rpp', String(rpp));
  }
  const page = Math.max(1, Number.parseInt(query.get('page') || query.get('spc.page') || '1', 10) || 1);
  return { params, sort, rpp: PAGE_SIZES.includes(rpp) ? rpp : 10, page };
}

/** f.* parameters as REST wants them (date ranges as [min TO max]). */
export function restFilters(params) {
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
  return out;
}

/**
 * Runs the search.
 * @param {object} ctx
 * @param {object} o  basePath, configuration, embeds (REST embed values), keep (extra params)
 * @returns {Promise<{ redirect?, error?, data? }>}
 */
export async function discover(ctx, o) {
  // facet value search: ?fq.submitter=ann → f.submitter=ann,query
  for (const [key, value] of ctx.query.entries()) {
    if (key.startsWith('fq.')) {
      const next = new URLSearchParams(ctx.query);
      next.delete(key);
      next.delete('page');
      if (value.trim()) {
        next.append(`f.${key.slice(3)}`, `${value.trim()},query`);
      }
      return { redirect: `${o.basePath}?${next}` };
    }
  }
  const { params, rpp, page } = readParams(ctx.query);
  params.set('configuration', o.configuration);
  const config = await ctx.api.get(`/api/discover/search?configuration=${encodeURIComponent(o.configuration)}`, ctx.shared);
  const sortOptions = config.body?.sortOptions ?? [];
  // Angular: the first sort option of the configuration is the default
  const first = sortOptions[0];
  const defaultSort = first ? `${first.name},${(first.sortOrder || 'desc').toUpperCase()}` : '';
  const sortable = new Set(sortOptions.map((s) => s.name));
  let sort = params.get('sort') || defaultSort;
  if (!sortable.has(sort.split(',')[0]) || !/,(ASC|DESC)$/i.test(sort)) {
    sort = defaultSort;
  }
  const filters = restFilters(params);
  const common = new URLSearchParams({ configuration: o.configuration });
  if (params.get('query')) {
    common.set('query', params.get('query'));
  }
  for (const [key, value] of filters) {
    common.append(key, value);
  }
  const rp = new URLSearchParams(common);
  if (sort) {
    rp.set('sort', sort);
  }
  rp.set('page', String(page - 1));
  rp.set('size', String(rpp));
  for (const e of o.embeds ?? []) {
    rp.append('embed', e);
  }
  const moreName = ctx.query.get('more');
  const moreCount = Number(ctx.query.get(`more.${moreName}`)) || 0;
  const facetConfigs = (config.body?.filters ?? []).filter((f) => f.hasFacets);
  const [results, extra] = await Promise.all([
    ctx.api.get(`/api/discover/search/objects?${rp}`),
    moreName && facetConfigs.some((f) => f.filter === moreName)
      ? (() => {
        const fp = new URLSearchParams(common);
        fp.set('size', String(FACET_SIZE + Math.max(FACET_STEP, moreCount) + 1));
        return ctx.api.get(`/api/discover/facets/${encodeURIComponent(moreName)}?${fp}`);
      })()
      : null,
  ]);
  if (results.status === 400 || results.status === 422) {
    return { error: results.body?.message ?? 'Bad query' };
  }
  if (!results.ok) {
    ctx.fail(results.status === 401 || results.status === 403 ? 403 : 500);
  }
  const embedded = new Map((results.body?._embedded?.facets ?? []).map((f) => [f.name, f]));
  const facets = facetConfigs.map((fc) => {
    const wanted = FACET_SIZE + (moreName === fc.filter ? Math.max(FACET_STEP, moreCount) : 0);
    const source = moreName === fc.filter && extra?.ok ? list(extra.body, 'values') : list(embedded.get(fc.filter), 'values');
    return {
      name: fc.filter, type: fc.type, open: fc.openByDefault, values: source.slice(0, wanted), more: source.length > wanted, wanted,
    };
  });
  const result = results.body?._embedded?.searchResult;
  return {
    data: {
      basePath: o.basePath,
      params,
      configuration: o.configuration,
      sort,
      defaultSort,
      size: rpp,
      sortOptions,
      facets,
      results: (result?._embedded?.objects ?? []).map((r) => ({
        object: r._embedded?.indexableObject, hitHighlights: r.hitHighlights ?? {},
      })).filter((r) => r.object),
      page: result?.page ?? { number: 0, size: rpp, totalPages: 0, totalElements: 0 },
    },
  };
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
    for (const [key, value] of href.searchParams.entries()) {
      if (key !== `f.${facet.name}`) {
        continue;
      }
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
  } else if (facet.type === 'text' || facet.type === 'hierarchical' || facet.type === 'authority') {
    const placeholder = t(`ng:search.filters.filter.${facet.name}.label`);
    extra = html`<form class="facet-search" action="${basePath}">${hiddenInputs(base, ['more'])}
<input name="fq.${facet.name}" placeholder="${placeholder.startsWith('ng:') ? facetHead(ctx, facet.name) : placeholder}" aria-label="${facetHead(ctx, facet.name)}">
<button type="submit" class="small">${t('ng:search.filters.search.submit')}</button></form>`;
  }
  // data-facet, data-applied: as on /search (the dspace theme keeps the filters' open state)
  const selected = applied.length || params.has(`f.${facet.name}.min`) || params.has(`f.${facet.name}.max`);
  const open = facet.open || selected || ctx.query.get('more') === facet.name;
  return html`<details class="facet" data-facet="${facet.name}"${selected ? ' data-applied' : ''}${open ? ' open' : ''}><summary>${facetHead(ctx, facet.name)}</summary>
<ul>${items}</ul>${showMore}${showLess}${extra}</details>`;
}

function appliedChips(ctx, data) {
  // labels of authority values (f.namedresourcetype=workflow,authority -> "Workflow")
  const labels = new Map();
  for (const f of data.facets) {
    for (const v of f.values) {
      if (v.authorityKey) {
        labels.set(`${f.name}|${v.authorityKey}`, v.label);
      }
    }
  }
  const chips = [];
  for (const [key, value] of data.params.entries()) {
    if (!key.startsWith('f.')) {
      continue;
    }
    const m = /^f\.(.+?)(\.(min|max))?$/.exec(key);
    const name = m[1];
    const labelKey = `ng:search.filters.applied.${key}`;
    const label = ctx.t(labelKey) === labelKey ? facetHead(ctx, name) : ctx.t(labelKey);
    const bare = value.replace(OPERATOR, '');
    const shown = m[3] ? value : valueLabel(ctx, name, labels.get(`${name}|${bare}`) ?? bare);
    const next = new URLSearchParams(data.params);
    const rest = next.getAll(key).filter((v) => v !== value);
    next.delete(key);
    next.delete('page');
    rest.forEach((v) => next.append(key, v));
    chips.push(html`<a class="chip" href="${urlWith(data.basePath, next)}" rel="nofollow" title="${ctx.t('search.remove')}">${label}: ${shown} ✕</a>`);
  }
  return chips.length ? html`<div class="applied">${chips}</div>` : '';
}

function settings(ctx, data) {
  const { t } = ctx;
  const options = data.sortOptions.map((o) => {
    const dir = (o.sortOrder || 'desc').toUpperCase();
    const key = `ng:sorting.${o.name}.${dir}`;
    return { value: `${o.name},${dir}`, label: t(key) === key ? `${o.name} ${dir}` : t(key) };
  });
  return html`<form class="sort" action="${data.basePath}">
${hiddenInputs(data.params, ['sort', 'rpp', 'page'])}
<label>${t('ng:search.sidebar.settings.sort-by')} <select name="sort" data-autosubmit>${options.map((o) => html`<option value="${o.value}"${data.sort === o.value ? ' selected' : ''}>${o.label}</option>`)}</select></label>
<label>${t('ng:search.sidebar.settings.rpp')} <select name="rpp" data-autosubmit>${PAGE_SIZES.map((n) => html`<option${data.size === n ? ' selected' : ''}>${n}</option>`)}</select></label>
<noscript><button type="submit">OK</button></noscript>
</form>`;
}

/** Angular's search-switch-configuration: shown when there is more than one configuration. */
function switcher(ctx, data, configurations) {
  if (!configurations || configurations.length < 2) {
    return '';
  }
  const { t } = ctx;
  return html`<form class="sort switch-configuration" action="${data.basePath}">
<label>${t('ng:search.switch-configuration.title')} <select name="configuration" data-autosubmit>${configurations.map((c) => html`<option value="${c}"${c === data.configuration ? ' selected' : ''}>${t(`ng:mydspace.show.${c}`)}</option>`)}</select></label>
<noscript><button type="submit">OK</button></noscript>
</form>`;
}

/**
 * Renders the search page body around the results.
 * o: { configurations, placeholder (text), results (html), heading (text) }
 */
export function renderDiscover(ctx, data, o) {
  const { t } = ctx;
  const { page } = data;
  const from = page.totalElements ? page.number * page.size + 1 : 0;
  const to = Math.min(page.totalElements, (page.number + 1) * page.size);
  const reset = new URLSearchParams({ configuration: data.configuration });
  if (data.params.get('query')) {
    reset.set('query', data.params.get('query'));
  }
  const hasFilters = [...data.params.keys()].some((k) => k.startsWith('f.'));
  const facets = data.facets.filter((f) => f.values.length);
  // data-instant-region: instant navigation (plugins/instant, swap mode) replaces only this on the same page;
  // data-live-search: plugins/search/search.js loads other results of this path in place
  // (fragment "search": the facets come embedded in the one REST answer, so no facet fragments)
  const body = html`<div class="search-view" data-instant-region="search" data-live-search="${data.basePath}"><form class="search-form" action="${data.basePath}" role="search">
${hiddenInputs(data.params, ['query', 'page'].concat([...data.params.keys()].filter((k) => k.startsWith('f.'))))}
<input type="search" name="query" value="${data.params.get('query') ?? ''}" placeholder="${o.placeholder ?? t('ng:mydspace.search-form.placeholder')}" aria-label="${t('ng:search.form.search')}">
<button type="submit">${t('ng:search.form.search')}</button>
</form>
<div class="search-layout">
  <aside class="facets" aria-label="${t('ng:search.filters.head')}">
    ${switcher(ctx, data, o.configurations)}
    <h2 class="facets-title">${t('ng:search.filters.head')}</h2>
    ${facets.map((f) => facetBlock(ctx, data, f))}
    <p>${hasFilters
    ? html`<a class="button secondary small" href="${urlWith(data.basePath, reset)}">${t('ng:search.filters.reset')}</a>`
    // nothing to reset: a disabled button, as in plugins/search (a link would be announced and reached by Tab, WCAG 4.1.2)
    : html`<button type="button" class="button secondary small disabled" disabled>${t('ng:search.filters.reset')}</button>`}</p>
    <h2 class="facets-title">${t('ng:search.sidebar.settings.title')}</h2>
    ${settings(ctx, data)}
  </aside>
  <section class="results-section">
    <h2 class="results-title" data-instant-anchor>${o.heading ?? t('ng:search.results.head')}</h2>
    <div class="search-head">
      <p class="showing" data-instant-announce>${page.totalElements ? html`${t('ng:pagination.showing.label')}${t('ng:pagination.showing.detail', { range: `${from} - ${to}`, total: page.totalElements })}` : ''}</p>
    </div>
    ${appliedChips(ctx, data)}
    ${dsLoading(t('ng:loading.search-results'), { className: 'live-loading', hidden: true })}
    ${data.results.length ? o.results : html`<p class="empty">${t('ng:mydspace.results.no-results')}</p>`}
    ${ctx.c.pagination({ page: page.number, totalPages: page.totalPages })}
  </section>
</div></div>`;
  ctx.useScript('live-search'); // plugins/search/search.js
  if (ctx.fragment === 'search') {
    ctx.sendFragment(body);
  }
  return body;
}
