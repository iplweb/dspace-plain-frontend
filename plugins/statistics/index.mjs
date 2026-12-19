// Usage statistics, as in dspace-angular 10.1.
//  - /statistics, /statistics/items/:id, /statistics/entities/:type/:id,
//    /statistics/communities/:id, /statistics/collections/:id: the usage
//    reports DSpace offers for the object (one REST request). The pages are
//    guarded as Angular's statisticsAdministratorGuard: canViewUsageStatistics
//    on the Site, asked with the visitor's session (anonymous visitors without
//    it go to the login page, logged-in users without it get 403). Reports
//    REST refuses for the object show "No data available", as in Angular.
//  - "Statistics" in the main menu (Angular's StatisticsMenuProvider): the
//    statistics of the object on the page, else of the repository, shown
//    when canViewUsageStatistics is granted on that object. Anonymous
//    visitors share the answer (cached pages); a logged-in user's own
//    authorizations decide for them (their pages are never cached).
//  - Labels in the page's language: months of TotalVisitsPerMonth (DSpace
//    writes them in English) and country names (from their ISO code), numbers
//    as the language writes them (labels.mjs).
//  - TopCountries also as a map in three views, Poland / Europe / World
//    (map.mjs: world.svg, poland.svg); Poland with voivodeships and city
//    dots from the statistics core's coordinates (STATISTICS_SOLR, also for
//    one object's page); the tables stay as the accessible version.
//  - /statistics: the most viewed items only when they are in the archive,
//    discoverable and not withdrawn (one Discovery search for their ids, as an
//    anonymous visitor); countries and cities of the whole repository from the
//    statistics core with STATISTICS_SOLR (solr.mjs: DSpace gives none for
//    the Site).
//  - View events: pages of items, communities and collections carry a
//    <meta name="plain-view">; a small script posts it to /_plain/view, and the
//    server forwards it to DSpace /api/statistics/viewevents (with the CSRF
//    token DSpace requires). Only real browsers run the script, cached pages
//    are counted too.
//  - Search events: the results of /search carry data-search-event (Angular's
//    trackSearch); the same script posts it to /_plain/search-event once for
//    every search shown (page load, live search, back/forward) and once more
//    with clickedObject when a result is opened; forwarded to DSpace
//    /api/statistics/searchevents.

import { dsoName, list } from '../../src/core/api.mjs';
import { isAuthorized, siteUuid } from '../../src/core/authz.mjs';
import { html, raw } from '../../src/core/html.mjs';
import { dsoUrl, isUuid } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { readBody, sendJson } from '../common/rest.mjs';
import { registerItemDownloads } from './downloads-item.mjs';
import { registerDownloads } from './downloads.mjs';
import { countryCode, countryName, monthLabel, number } from './labels.mjs';
import { POLAND_OSM_SVG, POLAND_SVG, VIEWS, WORLD_SVG, polandRegions, statsMap, voivodeshipName } from './map.mjs';
import { EUROPE } from './projection.mjs';
import { geo as solrGeo, viewItems } from './solr.mjs';

const KINDS = { items: 'item', communities: 'community', collections: 'collection' };
const MAX_BODY = 2048;
const MAX_SEARCH_BODY = 16384;

const text = (value, max = 500) => (typeof value === 'string' ? value.slice(0, max) : undefined);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);

/**
 * The search event a page posted (plugins/search: data-search-event), with
 * only the fields of Angular's StatisticsService.trackSearchEvent, or null
 * when it is not one.
 */
export function searchEventBody(event) {
  if (!event || typeof event !== 'object' || !event.page || typeof event.page !== 'object'
    || !event.sort || typeof event.sort !== 'object') {
    return null;
  }
  const body = {
    page: {
      size: count(event.page.size), totalElements: count(event.page.totalElements),
      totalPages: count(event.page.totalPages), number: count(event.page.number),
    },
    sort: { by: text(event.sort.by, 100) ?? 'score', order: text(event.sort.order, 4) === 'asc' ? 'asc' : 'desc' },
  };
  if (text(event.query, 1000)) {
    body.query = text(event.query, 1000);
  }
  if (text(event.configuration, 100)) {
    body.configuration = text(event.configuration, 100);
  }
  if (isUuid(event.scope ?? '')) {
    body.scope = event.scope;
  }
  if (Array.isArray(event.appliedFilters) && event.appliedFilters.length) {
    body.appliedFilters = event.appliedFilters.slice(0, 50).map((f) => ({
      filter: text(f?.filter, 100), operator: text(f?.operator, 20), value: text(f?.value), label: text(f?.label),
    }));
  }
  if (event.clickedObject !== undefined) {
    if (!isUuid(String(event.clickedObject))) {
      return null;
    }
    body.clickedObject = event.clickedObject;
  }
  return body;
}

const REST_PATHS = { item: 'items', community: 'communities', collection: 'collections' };

/** REST path of an object below /api ('/core/items/<uuid>'), or null for the Site. */
function restPath(dso) {
  return dso && REST_PATHS[dso.type] ? `/core/${REST_PATHS[dso.type]}/${dso.uuid}` : null;
}

const views = (p) => count(p?.values?.views);

function bars(points, { t, lang }) {
  if (!points.length) {
    return html`<p class="empty">${t('stats.none')}</p>`;
  }
  const max = Math.max(1, ...points.map(views));
  return html`<div class="stat-bars">${points.map((p) => {
    const month = monthLabel(p.label ?? p.id, lang);
    const label = month.iso ? html`<time datetime="${month.iso}">${month.text}</time>` : month.text;
    return html`<div class="stat-bar"><span class="label">${label}</span>
<span class="track"><span class="fill" style="width:${(views(p) / max * 100).toFixed(1)}%"></span></span>
<span class="value">${number(views(p), lang)}</span></div>`;
  })}</div>`;
}

/**
 * rows: [{ label, href?, views }]. `heading`: what the rows are (countries,
 * items…), `measure`: what the numbers count. Both name the columns for
 * screen readers (hidden headers: the section's heading says it on screen),
 * and each row's name is its header (WCAG 1.3.1).
 */
function table(rows, { t, lang }, { heading = t('stats.object'), measure = t('stats.views') } = {}) {
  if (!rows.length) {
    return html`<p class="empty">${t('stats.none')}</p>`;
  }
  return html`<table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">${heading}</th><th scope="col">${measure}</th></tr></thead>
<tbody>${rows.map((r) => html`<tr><th scope="row">${r.href ? html`<a href="${r.href}">${r.label}</a>` : r.label}</th><td class="num">${number(r.views, lang)}</td></tr>`)}</tbody></table>`;
}

const rowsOf = (points) => points.map((p) => ({ label: p.label ?? '', views: views(p) }));

/** TopCountries points (or the statistics core's countries) as [{ code, label, views }], named in the page's language. */
export function countryRows(points, lang) {
  const byKey = new Map();
  for (const p of points) {
    const code = p.code ?? countryCode(p);
    const key = code ?? `label:${p.label}`;
    const row = byKey.get(key) ?? { code, label: (code && countryName(code, lang)) || p.label || code || '', views: 0 };
    row.views += p.views ?? views(p);
    byKey.set(key, row);
  }
  return [...byKey.values()].sort((a, b) => b.views - a.views);
}

/**
 * The Site's TotalVisits points (most viewed items) that an anonymous visitor
 * may find: one Discovery search for their ids, which leaves out withdrawn,
 * non-discoverable, private and deleted items. Rows named as the item is now,
 * linking to it; [] when Discovery does not answer.
 */
export async function topItems(ctx, points) {
  const found = await visibleItems(ctx, points.map((p) => p.id));
  return points.filter((p) => found.has(p.id) && found.get(p.id).name)
    .map((p) => ({ label: found.get(p.id).name, href: dsoUrl(found.get(p.id)), views: views(p) }));
}

/** The items of these ids an anonymous visitor may find (one Discovery search): Map uuid -> item; empty when Discovery does not answer. */
async function visibleItems(ctx, ids) {
  const uuids = [...new Set(ids.filter((id) => isUuid(String(id ?? ''))))];
  const found = new Map();
  if (!uuids.length) {
    return found;
  }
  const query = encodeURIComponent(`search.resourceid:(${uuids.join(' OR ')})`);
  const r = await ctx.publicApi.get(`/api/discover/search/objects?dsoType=ITEM&size=${uuids.length}&query=${query}`, ctx.shared);
  for (const o of r.ok ? list(r.body?._embedded?.searchResult ?? {}, 'objects') : []) {
    const item = o?._embedded?.indexableObject;
    if (item?.uuid && item.withdrawn !== true && item.discoverable !== false && item.inArchive !== false) {
      found.set(item.uuid, item);
    }
  }
  return found;
}

// /statistics: list lengths offered, and how many countries the "leave out" choice offers
const ROWS = ['10', '25', '50', 'all'];
const EXCLUDE_CHOICES = 8;

/**
 * The choices of /statistics from its query: rows (list length: 10, 25, 50 or
 * all), only (PL: views from Poland only), without (ISO codes of countries
 * left out, e.g. a crawler's country).
 */
export function siteGeoParams(query) {
  const rows = ROWS.includes(query?.get('rows')) ? query.get('rows') : '10';
  const view = VIEWS.includes(query?.get('view')) ? query.get('view') : null;
  const only = query?.get('only') === 'PL' ? 'PL' : null;
  const without = [...new Set((query?.getAll('without') ?? []).filter((c) => /^[A-Z]{2}$/.test(c)))].slice(0, 30);
  return { rows, view, only, without: only ? [] : without };
}

/** The statistics core's countries, cities and city points with the countries chosen left out. */
export function filterGeo(geo, p) {
  const keep = (code) => (p.only ? code === p.only : !p.without.includes(code));
  const filtered = Boolean(p.only || p.without.length);
  return {
    countries: geo.countries.filter((c) => keep(c.code)),
    // the cities of the countries kept (each country's most viewed); unfiltered: the repository's most viewed
    cities: filtered
      ? (geo.countryCities ?? []).filter((c) => keep(c.country)).sort((a, b) => b.views - a.views).map((c) => ({ label: c.label, views: c.views }))
      : geo.cities,
    points: (geo.points ?? []).filter((c) => keep(c.country)),
  };
}

/** The first rows of a list (all with 'all'), and a line "10 of 187" with a link to all when some are left out. */
function limited(rows, p, ctx, link, { partial = false, heading } = {}) {
  if (p.rows === 'all' || rows.length <= Number(p.rows)) {
    return table(rows, ctx, { heading });
  }
  const shown = rows.slice(0, Number(p.rows));
  // partial: only the top of the list is known (the most viewed items), so no total
  const text = partial ? '' : html`${ctx.t('stats.shown', { shown: number(shown.length, ctx.lang), total: number(rows.length, ctx.lang) })} `;
  return html`${table(shown, ctx, { heading })}<p class="stat-more">${text}<a href="${link}">${ctx.t(partial ? 'stats.show.more' : 'stats.show.all')}</a></p>`;
}

/** The query of /statistics for these choices (link to the full lists). */
function siteQuery(p, rows, view = p.view) {
  const q = new URLSearchParams();
  if (rows !== '10') {
    q.set('rows', rows);
  }
  if (view) {
    q.set('view', view);
  }
  if (p.only) {
    q.set('only', p.only);
  }
  for (const c of p.without) {
    q.append('without', c);
  }
  const text = q.toString();
  return `/statistics${text ? `?${text}` : ''}`;
}

/** The form of /statistics: Poland only, countries left out (the most viewed ones offered), list length. */
function siteForm(ctx, p, allCountries) {
  const { t, lang } = ctx;
  const offered = allCountries.filter((c) => c.code && c.code !== 'PL').slice(0, EXCLUDE_CHOICES).map((c) => c.code);
  for (const c of p.without) {
    if (!offered.includes(c)) {
      offered.push(c);
    }
  }
  const checked = (on) => (on ? raw(' checked') : '');
  return html`<form method="get" action="/statistics" class="dl-form stat-filter" id="stat-filter">
<fieldset class="stat-countries"><legend>${t('stats.filter.countries')}</legend>
<label class="inline"><input type="radio" name="only" value=""${checked(!p.only)}> ${t('stats.filter.all')}</label>
<label class="inline"><input type="radio" name="only" value="PL"${checked(p.only === 'PL')}> ${t('stats.filter.poland')}</label>
</fieldset>
${offered.length ? html`<fieldset class="stat-without"><legend>${t('stats.filter.without')}</legend>
${offered.map((c) => html`<label class="inline"><input type="checkbox" name="without" value="${c}"${checked(p.without.includes(c))}> ${countryName(c, lang) || c}</label>`)}
</fieldset>` : ''}
<div class="ui-field"><label for="stat-rows">${t('stats.filter.rows')}</label><select id="stat-rows" name="rows">
${ROWS.map((n) => html`<option value="${n}"${n === p.rows ? raw(' selected') : ''}>${n === 'all' ? t('stats.filter.rows.all') : n}</option>`)}</select></div>
<p class="dl-submit"><button type="submit" class="button">${t('stats.filter.show')}</button></p>
</form>`;
}

/**
 * /statistics: the map first, with its choices; beside it the lists of the
 * view shown (Poland: voivodeships and Polish cities; Europe: European
 * countries and cities; World: all), below it the most viewed items with views
 * from that view's countries. Switching the view (no script) switches them too.
 */
async function siteGeoSection(ctx, geo) {
  const { t, lang } = ctx;
  const p = siteGeoParams(ctx.query);
  const all = countryRows(geo.countries, lang);
  const g = filterGeo(geo, p);
  const rows = countryRows(g.countries, lang);
  const settings = ctx.config.statistics ?? {};
  const views = (settings.mapViews ?? VIEWS).filter((v) => VIEWS.includes(v));
  const keep = (code) => (p.only ? code === p.only : !p.without.includes(code));
  const inView = { pl: (c) => c === 'PL', eu: (c) => EUROPE.has(c), world: () => true };
  const cities = (view) => (geo.countryCities ?? []).filter((c) => keep(c.country) && inView[view](c.country))
    .sort((a, b) => b.views - a.views).map((c) => ({ label: c.label, views: c.views }));
  const regions = [...polandRegions(g.points).regions].sort((a, b) => b[1] - a[1])
    .map(([code, n]) => ({ label: voivodeshipName(code, lang), views: n }));
  const list = (view, title, data, heading) => html`<div class="stat-list"><h3>${t(title)}</h3>${limited(data, p, ctx, siteQuery(p, 'all', view), { heading: t(heading) })}</div>`;
  const panels = {
    pl: html`${list('pl', 'stats.regions', regions, 'stats.region')}${list('pl', 'stats.cities.pl', cities('pl'), 'stats.city')}`,
    eu: html`${list('eu', 'stats.countries.eu', rows.filter((r) => EUROPE.has(r.code)), 'stats.country')}${list('eu', 'stats.cities.eu', cities('eu'), 'stats.city')}`,
    world: html`${list('world', 'stats.TopCountries', rows, 'stats.country')}${list('world', 'stats.TopCities', cities('world'), 'stats.city')}`,
  };
  // the most viewed items of each view: views from its countries (Solr), named as they are now (Discovery)
  const items = await viewItems(settings, p);
  let below = null;
  if (items) {
    const found = await visibleItems(ctx, views.flatMap((v) => items[v].map((i) => i.id)));
    below = {};
    for (const v of views) {
      const named = items[v].filter((i) => found.get(i.id)?.name)
        .map((i) => ({ label: found.get(i.id).name, href: dsoUrl(found.get(i.id)), views: i.views }));
      below[v] = html`<h3>${t(`stats.items.${v}`)}</h3>${limited(named, p, ctx, siteQuery(p, 'all', v), { partial: true, heading: t('stats.item') })}`;
    }
  }
  const map = statsMap(rows, g.points, {
    t, lang, worldHref: ctx.app.assetUrl(WORLD_SVG), polandHref: ctx.app.assetUrl(POLAND_SVG), ...zoomOptions(ctx),
    views, defaultView: p.view ?? (p.only === 'PL' ? 'pl' : settings.mapDefault),
    radioName: 'view', form: 'stat-filter', tips: settings.mapTooltips !== false, panels, below,
  });
  const note = p.only || p.without.length
    ? html`<p class="stat-filter-note">${t(p.only ? 'stats.filter.note.poland' : 'stats.filter.note.without', { countries: p.without.map((c) => countryName(c, lang) || c).join(', ') })}</p>` : '';
  return {
    hasItems: Boolean(below),
    html: html`<section class="report report-countries"><h2>${t('stats.geo')}</h2>${siteForm(ctx, p, all)}${note}
${map || html`<p class="empty">${t('stats.none')}</p>`}</section>`,
  };
}

/** The countries' table with the map (Poland / Europe / World); points: city coordinates from Solr, or null. */
/** The maps' zoom (STATISTICS_MAP_ZOOM) and, with it, the OpenStreetMap layer of Poland. */
function zoomOptions(ctx) {
  const on = ctx.config.statistics?.mapZoom !== false;
  return { zoom: on, osmHref: on ? ctx.app.assetUrl(POLAND_OSM_SVG) : null };
}

function countriesSection(ctx, rows, points) {
  const { t, lang } = ctx;
  const settings = ctx.config.statistics ?? {};
  const map = statsMap(rows, points, {
    t, lang, worldHref: ctx.app.assetUrl(WORLD_SVG), polandHref: ctx.app.assetUrl(POLAND_SVG), ...zoomOptions(ctx),
    views: settings.mapViews, defaultView: settings.mapDefault, tips: settings.mapTooltips !== false,
  });
  return html`<section class="report report-countries"><h2>${t('stats.TopCountries')}</h2>
<div class="stat-geo">${map}<div class="stat-geo-table">${table(rows, ctx, { heading: t('stats.country') })}</div></div></section>`;
}

async function statisticsPage(ctx, kind, id) {
  const { t } = ctx;
  if (kind !== 'site' && !isUuid(id)) {
    ctx.fail(404);
  }
  const objectPath = kind === 'site' ? `/core/sites/${await siteUuid(ctx.publicApi, ctx.shared)}` : `/core/${REST_PATHS[kind]}/${id}`;
  const uri = encodeURIComponent(ctx.api.objectUri(objectPath));
  const [allowed, reports, object, geo] = await Promise.all([
    // statisticsAdministratorGuard: canViewUsageStatistics on the Site, with the visitor's session
    isAuthorized(ctx, 'canViewUsageStatistics'),
    // UsageReportDataService.searchStatistics(uri): the reports of the object
    ctx.api.get(`/api/statistics/usagereports/search/object?uri=${uri}`),
    kind === 'site' ? null : ctx.api.get(`/api${objectPath}`),
    // the statistics core: the repository's countries and cities; an object's city coordinates
    solrGeo(ctx.config.statistics, kind === 'site' ? 'site' : { kind, uuid: id }),
  ]);
  if (!allowed) {
    ctx.requireLogin(); // anonymous: to the login page, as Angular's guard
    ctx.fail(403);
  }
  if (object && !object.ok) {
    ctx.fail(404);
  }
  // a person or an organisation has no name of its own in DSpace (person.*, organization.*)
  const name = object ? dsoName(object.body) : ctx.config.siteName;
  const found = reports.ok ? list(reports.body, 'usagereports') : [];
  const siteGeo = kind === 'site' && geo ? await siteGeoSection(ctx, geo) : null;
  const sections = await Promise.all(found.map(async (r) => {
    const type = r['report-type'];
    const points = Array.isArray(r.points) ? r.points : [];
    if (type === 'TopCountries') {
      return countriesSection(ctx, countryRows(points, ctx.lang), geo?.points ?? null);
    }
    if (kind === 'site' && type === 'TotalVisits') {
      if (siteGeo?.hasItems) {
        return ''; // below the map, by the view's countries
      }
      return html`<section class="report"><h2>${t('stats.TopItems')}</h2>${table(await topItems(ctx, points), ctx, { heading: t('stats.item') })}</section>`;
    }
    const body = type === 'TotalVisitsPerMonth' ? bars(points, ctx)
      : table(rowsOf(points), ctx, {
        TotalDownloads: { heading: t('stats.file'), measure: t('stats.downloads') }, TopCities: { heading: t('stats.city') },
      }[type]);
    return html`<section class="report"><h2>${t(`stats.${type}`)}</h2>${body}</section>`;
  }));
  if (siteGeo) {
    // the map first, with its choices, its lists and its most viewed items; then DSpace's other reports
    sections.unshift(siteGeo.html);
  }
  const back = object ? dsoUrl(object.body) : '/';
  // site administrators: the file downloads over a period (downloads.mjs), of
  // this community or collection; an item's downloads over time (downloads-item.mjs)
  const scoped = kind === 'community' || kind === 'collection' ? `?scope=${id}` : '';
  const downloadsHref = kind === 'item' ? `/statistics/downloads/items/${id}` : `/statistics/downloads${scoped}`;
  const downloads = ctx.session && await ctx.can('administratorOf')
    ? html`<p class="stat-downloads"><a class="button secondary" href="${downloadsHref}">${t(kind === 'item' ? 'dl.item.link' : 'dl.link')}</a></p>` : '';
  return {
    title: `${t('stats.title')}: ${name}`,
    head: html`<meta name="robots" content="noindex">`,
    body: html`${ctx.c.breadcrumbs([{ href: back, label: name }, { label: t('stats.title') }])}
<h1>${t('stats.title')}: ${name}</h1>${downloads}<div class="reports">${sections}</div>
${found.length ? '' : html`<p class="empty">${t('ng:statistics.page.no-data')}</p>`}`,
  };
}

export default {
  name: 'statistics',
  setup(app) {
    useAngularMessages(app);
    app.style(new URL('./statistics.css', import.meta.url));
    app.asset(WORLD_SVG, new URL('./world.svg', import.meta.url));
    app.asset(POLAND_SVG, new URL('./poland.svg', import.meta.url));
    app.asset(POLAND_OSM_SVG, new URL('./poland-osm.svg', import.meta.url));
    app.siteFeatures('canViewUsageStatistics'); // in the layout's one site-features request
    app.script(new URL('./beacon.js', import.meta.url));
    app.script(new URL('./map-tips.js', import.meta.url));
    app.script(new URL('./map-zoom.js', import.meta.url));
    app.messages({
      en: {
        'stats.title': 'Statistics', 'stats.link': 'View usage statistics', 'stats.none': 'No data yet.',
        'stats.TotalVisits': 'Total visits', 'stats.TotalVisitsPerMonth': 'Visits per month',
        'stats.TotalDownloads': 'File downloads', 'stats.TopCountries': 'Top countries', 'stats.TopCities': 'Top cities',
        'stats.TopItems': 'Most viewed items',
        'stats.object': 'Name', 'stats.country': 'Country', 'stats.city': 'City', 'stats.region': 'Voivodeship', 'stats.item': 'Item', 'stats.file': 'File',
        'stats.views': 'Views', 'stats.downloads': 'Downloads',
        'stats.geo': 'Views by country and city',
        'stats.filter.countries': 'Countries', 'stats.filter.all': 'All', 'stats.filter.poland': 'Poland only',
        'stats.filter.without': 'Leave out', 'stats.filter.rows': 'List length', 'stats.filter.rows.all': 'all',
        'stats.filter.show': 'Show',
        'stats.filter.note.poland': 'Views from Poland only.',
        'stats.filter.note.without': 'Left out: {countries}.',
        'stats.regions': 'Voivodeships', 'stats.cities.pl': 'Cities in Poland',
        'stats.countries.eu': 'Countries of Europe', 'stats.cities.eu': 'Cities in Europe',
        'stats.items.pl': 'Most viewed items: views from Poland', 'stats.items.eu': 'Most viewed items: views from Europe',
        'stats.items.world': 'Most viewed items',
        'stats.shown': '{shown} of {total} shown.', 'stats.show.all': 'Show all', 'stats.show.more': 'Show more',
        'stats.map.summary.world': 'World map of views by country (countries: {count}; most: {top}, {views}). The table has all the figures.',
        'stats.map.summary.eu': 'Map of Europe, views by country (countries with views: {count}; most: {top}, {views}). The table has all the figures.',
        'stats.map.summary.pl': 'Map of Poland (views from Poland: {views}; no city locations). The tables have all the figures.',
        'stats.map.summary.pl-cities': 'Map of Poland: voivodeships by views and {count} cities (most: {top}, {views}). The tables have all the figures.',
        'stats.map.legend': 'Views', 'stats.map.none': 'none', 'stats.map.cities': 'cities',
        'stats.map.zoom.in': 'Zoom in', 'stats.map.zoom.out': 'Zoom out', 'stats.map.zoom.reset': 'Whole map',
        'stats.map.zoom.hint': 'Ctrl (⌘) + mouse wheel zooms the map; on a touch screen two fingers.',
        'stats.map.osm': 'Counties and place names:',
        'stats.map.views': 'Map view', 'stats.map.view.pl': 'Poland', 'stats.map.view.eu': 'Europe', 'stats.map.view.world': 'World',
        'stats.map.approximate': 'Cities are located by the visitors\' IP addresses, which is approximate (often the provider\'s location).',
      },
      pl: {
        'stats.title': 'Statystyki', 'stats.link': 'Statystyki wyświetleń', 'stats.none': 'Brak danych.',
        'stats.TotalVisits': 'Wyświetlenia', 'stats.TotalVisitsPerMonth': 'Wyświetlenia w miesiącach',
        'stats.TotalDownloads': 'Pobrania plików', 'stats.TopCountries': 'Kraje', 'stats.TopCities': 'Miasta',
        'stats.TopItems': 'Najczęściej wyświetlane pozycje',
        'stats.geo': 'Wyświetlenia według krajów i miast',
        'stats.filter.countries': 'Kraje', 'stats.filter.all': 'Wszystkie', 'stats.filter.poland': 'Tylko Polska',
        'stats.filter.without': 'Pomiń', 'stats.filter.rows': 'Długość list', 'stats.filter.rows.all': 'wszystkie',
        'stats.filter.show': 'Pokaż',
        'stats.filter.note.poland': 'Tylko wyświetlenia z Polski.',
        'stats.filter.note.without': 'Pominięte: {countries}.',
        'stats.regions': 'Województwa', 'stats.cities.pl': 'Miasta w Polsce',
        'stats.countries.eu': 'Kraje Europy', 'stats.cities.eu': 'Miasta w Europie',
        'stats.items.pl': 'Najczęściej wyświetlane pozycje: wyświetlenia z Polski', 'stats.items.eu': 'Najczęściej wyświetlane pozycje: wyświetlenia z Europy',
        'stats.items.world': 'Najczęściej wyświetlane pozycje',
        'stats.shown': 'Pokazano {shown} z {total}.', 'stats.show.all': 'Pokaż wszystkie', 'stats.show.more': 'Pokaż więcej',
        'stats.object': 'Nazwa', 'stats.country': 'Kraj', 'stats.city': 'Miasto', 'stats.region': 'Województwo', 'stats.item': 'Pozycja', 'stats.file': 'Plik',
        'stats.views': 'Wyświetlenia', 'stats.downloads': 'Pobrania',
        'stats.map.summary.world': 'Mapa świata: wyświetlenia według krajów (liczba krajów: {count}; najwięcej: {top}, {views}). Pełne dane są w tabeli.',
        'stats.map.summary.eu': 'Mapa Europy: wyświetlenia według krajów (liczba krajów z wyświetleniami: {count}; najwięcej: {top}, {views}). Pełne dane są w tabeli.',
        'stats.map.summary.pl': 'Mapa Polski (wyświetlenia z Polski: {views}; bez położenia miast). Pełne dane są w tabelach.',
        'stats.map.summary.pl-cities': 'Mapa Polski: województwa według wyświetleń i miasta (liczba miast: {count}; najwięcej: {top}, {views}). Pełne dane są w tabelach.',
        'stats.map.legend': 'Wyświetlenia', 'stats.map.none': 'brak', 'stats.map.cities': 'miasta',
        'stats.map.zoom.in': 'Powiększ', 'stats.map.zoom.out': 'Pomniejsz', 'stats.map.zoom.reset': 'Cała mapa',
        'stats.map.zoom.hint': 'Ctrl (⌘) + kółko myszy powiększa mapę; na ekranie dotykowym dwa palce.',
        'stats.map.osm': 'Powiaty i nazwy miejscowości:',
        'stats.map.views': 'Widok mapy', 'stats.map.view.pl': 'Polska', 'stats.map.view.eu': 'Europa', 'stats.map.view.world': 'Świat',
        'stats.map.approximate': 'Miasta ustalane są z adresów IP odwiedzających, więc tylko w przybliżeniu (często to siedziba dostawcy internetu).',
      },
    });

    app.route('/statistics', (ctx) => statisticsPage(ctx, 'site'));
    registerDownloads(app); // before /statistics/:kind/:id
    registerItemDownloads(app);
    app.route('/statistics/:kind/:id', (ctx) => {
      const kind = KINDS[ctx.params.kind];
      if (!kind) {
        ctx.fail(404);
      }
      return statisticsPage(ctx, kind, ctx.params.id);
    });

    app.route('/statistics/entities/:type/:id', (ctx) => statisticsPage(ctx, 'item', ctx.params.id));

    // "Statistics" in the main menu, as Angular's StatisticsMenuProvider:
    // isAuthorized(canViewUsageStatistics, <object on the page, else the Site>),
    // linking to /statistics + the object's route (getDSORoute)
    app.component('document', async (ctx, page, next) => {
      const dso = page?.item ?? page?.dso ?? null;
      const allowed = await isAuthorized(ctx, 'canViewUsageStatistics', restPath(dso));
      ctx.plainStats = { allowed, href: restPath(dso) ? `/statistics${dsoUrl(dso)}` : '/statistics' };
      return next(ctx, page);
    });
    app.slot('header.nav', (ctx) => (ctx.plainStats?.allowed
      ? html`<a href="${ctx.plainStats.href}">${ctx.t('ng:menu.section.statistics')}</a>` : ''));
    app.slot('head', (ctx, page) => {
      const dso = page.item ?? page.dso;
      return dso ? html`<meta name="plain-view" content="${dso.type}:${dso.uuid}">` : '';
    });

    app.endpoint('POST', '/_plain/view', async (req, res, ctx) => {
      ctx.checkOrigin(); // the page script's beacon: another site must not count views
      let event;
      try {
        event = JSON.parse(await readBody(req, MAX_BODY));
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof RangeError)) {
          throw error;
        }
        res.writeHead(400).end();
        return;
      }
      if (!['item', 'community', 'collection'].includes(event.type) || !isUuid(event.id)) {
        res.writeHead(400).end();
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/statistics/viewevents', {
        targetId: event.id, targetType: event.type, referrer: String(event.referrer ?? '').slice(0, 500),
      }, { headers: { Referer: String(event.referrer ?? '').slice(0, 500) } });
      res.writeHead(answer.ok ? 204 : 502, { 'Cache-Control': 'no-store' });
      res.end();
    });

    // Search events (Angular's trackSearch): beacon.js posts the event of the
    // search shown (data-search-event), forwarded to DSpace
    app.endpoint('POST', '/_plain/search-event', async (req, res, ctx) => {
      ctx.checkOrigin(); // the page script's beacon: another site must not count views
      let body;
      try {
        body = searchEventBody(JSON.parse(await readBody(req, MAX_SEARCH_BODY)));
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof RangeError)) {
          throw error;
        }
        body = null;
      }
      if (!body) {
        res.writeHead(400).end();
        return;
      }
      const answer = await sendJson(ctx, req, 'POST', '/api/statistics/searchevents', body);
      res.writeHead(answer.ok ? 204 : 502, { 'Cache-Control': 'no-store' });
      res.end();
    });
  },
};
