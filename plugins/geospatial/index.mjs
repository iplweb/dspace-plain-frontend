// Maps of geospatial metadata: browse map, item places, search map view.
//
// As dspace-angular 10.1's geospatialMapViewer:
//
//   /browse/map            "Browse by Geolocation": the point facet of the
//                          geospatial discovery configuration on a map; a
//                          marker opens /search?f.point=<value>,equals
//                          (BrowseByGeospatialDataComponent). Always served,
//                          as Angular's route; the browse menu links to it
//                          only with GEO_BROWSE_MAP=1 (enableBrowseMap).
//   item pages             "Related places": dcterms.spatial points and
//                          bounding boxes on a map (GeospatialItemPageField,
//                          untyped items, Publications and Datasets), shown
//                          for any value of the fields, GEO_ITEM_PAGE=1.
//   search results         a "Show as map" view (?view=geospatial-map): the
//                          results of the page that have points, above the
//                          list (ObjectGeospatialMapComponent), GEO_SEARCH_VIEW=1.
//
// Every map is server-rendered as a list of places first (works without
// JavaScript); geo-map.js draws the Leaflet map from the data the server
// put on the element. Leaflet and Leaflet.markercluster are vendored in
// vendor/ (BSD-2-Clause and MIT, their licence files alongside) and loaded
// as page scripts only by pages that show a map. Settings: settings.mjs.

import { list } from '../../src/core/api.mjs';
import { html } from '../../src/core/html.mjs';
import { dsoUrl, itemTitle, withQuery } from '../../src/layout/util.mjs';
import { useAngularMessages } from '../common/i18n.mjs';
import { formatPoint, mapBlock } from './map.mjs';
import messages from './messages.mjs';
import { geospatialSettings } from './settings.mjs';
import { itemPlaces, parsePoint, placesOf } from './wkt.mjs';

// Angular asks for every point at once (facet page size 99999)
const ALL_POINTS = 99999;
const MAP_VIEWS = new Set(['geospatial-map', 'geospatialMap']);

/** The page status for a REST answer that is not OK: 404 stays, other 4xx (a bad scope) is 400. */
const restFailure = (status) => (status === 404 ? 404 : status < 500 ? 400 : 500);

/**
 * The facet values of the browse map, as Angular's
 * BrowseByGeospatialDataComponent.getFacetValues(): the facet configuration
 * of the geospatial discovery configuration (SearchConfigurationService
 * .getConfig('', configuration): no scope), its first facet, then that
 * facet's values (SearchService.getFacetValuesFor with pageSize 99999 and
 * the scope of the page). Both are the same for every anonymous visitor.
 */
async function browsePoints(ctx, settings, scope) {
  const configuration = encodeURIComponent(settings.discoveryConfiguration);
  // GET /api/discover/facets?configuration=geospatial
  const config = await ctx.api.get(`/api/discover/facets?configuration=${configuration}`, ctx.shared);
  if (!config.ok) {
    ctx.fail(restFailure(config.status));
  }
  const facet = list(config.body, 'facets')[0];
  if (!facet) {
    return [];
  }
  // GET <facet self link, /api/discover/facets/point>?page=0&size=99999&configuration=geospatial[&scope=<uuid>]
  // (PaginatedSearchOptions.toRestUrl: pagination first, then configuration and scope)
  const params = new URLSearchParams({ page: 0, size: ALL_POINTS, configuration: settings.discoveryConfiguration });
  if (scope) {
    params.set('scope', scope);
  }
  const values = await ctx.api.get(`/api/discover/facets/${encodeURIComponent(facet.name)}?${params}`, ctx.shared);
  if (!values.ok) {
    ctx.fail(restFailure(values.status));
  }
  // FacetValue.value is the label (cerialize maps label to both); Angular
  // keeps points of exactly two coordinates here
  return list(values.body, 'values')
    .map((v) => ({ value: v.label, count: v.count, point: parsePoint(v.label, { planar: true }) }))
    .filter((v) => v.point);
}

/** The search a browse marker opens (Angular: /search?spc.page=1&f.point=<value>,equals&scope=…). */
function pointSearch(settings, value, scope) {
  const filter = `f.${encodeURIComponent(settings.pointFilter)}=${encodeURIComponent(value)},equals`;
  return `/search?${filter}${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`;
}

export default {
  name: 'geospatial',
  setup(app) {
    useAngularMessages(app);
    app.messages(messages);
    const settings = geospatialSettings(app.config);

    // Leaflet's marker images (the stylesheet's own image URLs are not used)
    app.asset('/_plugin/geospatial/leaflet/images', new URL('./vendor/leaflet/images/', import.meta.url));
    app.pageScript('geospatial-leaflet', new URL('./vendor/leaflet/leaflet.js', import.meta.url));
    app.pageScript('geospatial-markercluster', new URL('./vendor/leaflet.markercluster/leaflet.markercluster.js', import.meta.url));
    app.pageScript('geospatial-map', new URL('./geo-map.js', import.meta.url));
    app.pageStyle('geospatial-leaflet', new URL('./vendor/leaflet/leaflet.css', import.meta.url));
    app.pageStyle('geospatial-markercluster', new URL('./vendor/leaflet.markercluster/MarkerCluster.css', import.meta.url));
    app.pageStyle('geospatial-markercluster-default', new URL('./vendor/leaflet.markercluster/MarkerCluster.Default.css', import.meta.url));
    app.pageStyle('geospatial', new URL('./geo.css', import.meta.url));

    // ---- /browse/map ---------------------------------------------------------
    app.route('/browse/map', async (ctx) => {
      const { t } = ctx;
      const scope = ctx.query.get('scope') || '';
      const values = await browsePoints(ctx, settings, scope);
      const items = t('ng:browse.metadata.map.count.items');
      const points = values.map((v) => ({
        ...v.point, tip: [v.value, `(${v.count} ${items})`], href: pointSearch(settings, v.value, scope),
      }));
      const fallback = html`<h2>${t('geospatial.locations')}</h2>
<ul class="geo-places">${values.map((v, i) => html`<li><a href="${points[i].href}">${formatPoint(v.point)}</a> <span class="count">${v.count}</span></li>`)}</ul>`;
      const heading = t('ng:browse.metadata.map');
      return {
        title: heading,
        bodyClass: 'page-browse page-browse-map',
        body: html`${ctx.c.breadcrumbs([{ label: t('ng:browse.metadata.map.breadcrumbs') }])}<h1>${heading}</h1>
${mapBlock(ctx, settings, { layout: 'browse', points, label: heading, fallback, empty: t('ng:search.results.geospatial-map.empty') })}`,
      };
    });

    if (settings.browseMap) {
      // Angular's browse menu: after the browse indexes, "By Geolocation (Map)"
      app.slot('header.browse', (ctx) => html`<li><a href="/browse/map">${ctx.t('ng:menu.section.browse_global_geospatial_map')}</a></li>`);
    }

    // ---- item pages: "Related places" ------------------------------------------
    if (settings.itemPage) {
      app.slot('item.places', (ctx, data) => {
        // shown for any value, as Angular; values that are neither a point
        // nor a box are left off the map (Angular logs them to the console)
        const { values, points, boxes, fit } = itemPlaces(data.item, settings.fields);
        if (!values.length) {
          return '';
        }
        const label = ctx.t('ng:item.page.places');
        const fallback = html`<ul class="geo-places">${points.map((p) => html`<li>${formatPoint(p)}</li>`)}${boxes.map(([a, b]) => html`<li>${formatPoint({ lat: a[0], lng: a[1] })} – ${formatPoint({ lat: b[0], lng: b[1] })}</li>`)}</ul>`;
        return html`<div class="field geo-places-field"><h3>${label}</h3>
${mapBlock(ctx, settings, { layout: 'item', points, boxes, fit, label, fallback })}</div>`;
      });
    }

    // ---- search results: list / map view switch, the map ------------------------
    if (settings.searchView) {
      app.style(new URL('./switch.css', import.meta.url));
      const isMap = (ctx) => MAP_VIEWS.has(ctx.query.get('view'));
      app.slot('search.head', (ctx) => {
        const { t } = ctx;
        const map = isMap(ctx);
        // Angular's view-mode switch: list and map (plain has no grid view); a switch starts at page 1
        return html`<nav class="view-switch" aria-label="${t('geospatial.map')}">
<a class="button secondary small" href="${withQuery(ctx.url, { view: null, page: null, 'spc.page': null })}" aria-current="${String(!map)}" title="${t('ng:search.view-switch.show-list')}" rel="nofollow">${t('ng:search.view-switch.show-list')}</a>
<a class="button secondary small" href="${withQuery(ctx.url, { view: 'geospatial-map', page: null, 'spc.page': null })}" aria-current="${String(map)}" title="${t('ng:search.view-switch.show-geospatialMap')}" rel="nofollow" data-test="geospatial-view">${t('ng:search.view-switch.show-geospatialMap')}</a>
</nav>`;
      });
      app.slot('search.results', (ctx, data) => {
        if (!isMap(ctx)) {
          return '';
        }
        // the points of the results on this page (ObjectGeospatialMapComponent.mapInfo)
        const places = data.objects.filter((o) => o.type === 'item')
          .flatMap((item) => placesOf(item, settings.fields).points.map((p) => ({ ...p, tip: [itemTitle(item)], href: dsoUrl(item) })));
        const fallback = html`<ul class="geo-places">${places.map((p) => html`<li><a href="${p.href}">${p.tip[0]}</a> <span class="count">${formatPoint(p)}</span></li>`)}</ul>`;
        return mapBlock(ctx, settings, {
          layout: 'search', points: places, label: ctx.t('geospatial.search-map'), fallback, empty: ctx.t('ng:search.results.geospatial-map.empty'),
        });
      });
    }
  },
};
