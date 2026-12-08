// Maps (plugins/geospatial), against a fake DSpace: the browse map
// (/browse/map, the REST calls of dspace-angular 10.1's
// BrowseByGeospatialDataComponent), the "Related places" field of item pages
// and the map view of search results; all with a list of places that works
// without JavaScript.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { geospatialFromEnv, geospatialSettings } from '../plugins/geospatial/settings.mjs';
import { itemPlaces, parseBoundingBox, parsePoint, placesOf } from '../plugins/geospatial/wkt.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const PUB = '44444444-4444-4444-4444-444444444444';
const SCOPE = '33333333-3333-3333-3333-333333333333';
const ISTANBUL = 'POINT(28.97953 41.015137)';
const KRAKOW = 'Point(+19.94 +50.06)';

let dspace;
let on;
let off;

async function startSite(geospatial) {
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10, geospatial,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs',
    '../plugins/item/index.mjs', '../plugins/entities/index.mjs', '../plugins/browse/index.mjs',
    '../plugins/geospatial/index.mjs', '../plugins/ops/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

const md = (pairs) => Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, [].concat(v).map((value) => ({ value }))]));

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/facets', () => ({
    json: { configuration: 'geospatial', _embedded: { facets: [{ name: 'point', facetType: 'text', _links: { self: { href: `${dspace.rest}/api/discover/facets/point` } } }] } },
  }));
  dspace.on('GET /api/discover/facets/point', () => ({
    json: {
      name: 'point', page: { number: 0, size: 99999 },
      _embedded: { values: [{ label: ISTANBUL, count: 3 }, { label: KRAKOW, count: 1 }, { label: 'not a point', count: 9 }] },
    },
  }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: {
      uuid: ITEM, type: 'item', name: 'Places', metadata: md({
        'dc.title': 'Places', 'dc.identifier.citation': 'Cite me', 'dc.identifier.uri': 'http://hdl.example/1',
        'dcterms.spatial': [ISTANBUL, '{w=19.8, s=50.0, n=50.1, e=20.1}', 'somewhere'],
      }),
    },
  }));
  dspace.on(`GET /api/core/items/${PUB}`, () => ({
    json: {
      uuid: PUB, type: 'item', name: 'Paper', entityType: 'Publication', metadata: md({
        'dc.title': 'Paper', 'dc.identifier.citation': 'Cite me', 'dc.rights': 'CC0', 'dcterms.spatial': KRAKOW,
      }),
    },
  }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: {
            objects: [
              { _embedded: { indexableObject: { uuid: ITEM, type: 'item', name: 'Places', metadata: md({ 'dc.title': 'Places', 'dcterms.spatial': ISTANBUL }) } } },
              { _embedded: { indexableObject: { uuid: PUB, type: 'item', name: 'No place', metadata: md({ 'dc.title': 'No place' }) } } },
            ],
          },
          page: { number: 0, size: 10, totalElements: 2, totalPages: 1 },
        },
      },
    },
  }));
  on = await startSite({ browseMap: true, itemPage: true, searchView: true });
  off = await startSite(undefined);
});
after(async () => {
  on.server.close();
  off.server.close();
  await dspace.close();
});

const get = (site, path) => fetch(`${site.base}${path}`, { headers: { 'Accept-Language': 'en' } });
const since = (n) => dspace.state.requests.slice(n);
/** The data-geo-map attribute of a page, parsed. */
function mapData(page) {
  const m = /data-geo-map="([^"]*)"/.exec(page);
  return m && JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
}

test('WKT points and bounding boxes as Angular parses them', () => {
  assert.deepEqual(parsePoint('POINT(28.97953 41.015137)'), { lat: 41.015137, lng: 28.97953 });
  assert.deepEqual(parsePoint('point (+19.94 +50.06)'), { lat: 50.06, lng: 19.94 });
  assert.deepEqual(parsePoint('POINT Z (1 2 3)'), { lat: 2, lng: 1 });
  // the browse map keeps two-coordinate points only (Angular: coordinates.length === 2)
  assert.equal(parsePoint('POINT Z (1 2 3)', { planar: true }), null);
  assert.deepEqual(parsePoint('POINT(1 2)', { planar: true }), { lat: 2, lng: 1 });
  // Angular does not check the range of points
  assert.deepEqual(parsePoint('POINT(200 10)'), { lat: 10, lng: 200 });
  assert.equal(parsePoint('LINESTRING(1 2, 3 4)'), null);
  assert.equal(parsePoint(''), null);
  assert.deepEqual(parseBoundingBox('{w=19.8, s=50.0, n=50.1, e=20.1}'), [[50, 19.8], [50.1, 20.1]]);
  assert.deepEqual(parseBoundingBox('1,2,3,4'), [[2, 1], [3, 4]]);
  assert.equal(parseBoundingBox(ISTANBUL), null);
  assert.equal(parseBoundingBox('1,2,3'), null);
  // Angular: split(',', 4) and parseFloat
  assert.deepEqual(parseBoundingBox('1,2,3,4,5'), [[2, 1], [3, 4]]);
  assert.deepEqual(parseBoundingBox('1deg,2,3,4'), [[2, 1], [3, 4]]);
  assert.equal(parseBoundingBox('1,x,3,4'), null);
  assert.equal(parseBoundingBox('1,95,3,4'), null);
  assert.deepEqual(placesOf({ metadata: md({ 'dcterms.spatial': [ISTANBUL, 'x'] }) }, ['dcterms.spatial']).points, [{ lat: 41.015137, lng: 28.97953 }]);
});

test('item places: what the map is fitted to, as Angular\'s drawSimpleValueMarkers', () => {
  const places = (...values) => itemPlaces({ metadata: md({ 'dcterms.spatial': values }) }, ['dcterms.spatial']);
  const BOX = '1,2,3,4';
  // a single point: its bounds (Leaflet then zooms to the tiles' maximum, 18)
  assert.deepEqual(places(ISTANBUL).fit, [[41.015137, 28.97953]]);
  // a single box: the box
  assert.deepEqual(places(BOX).fit, [[2, 1], [3, 4]]);
  // more values: the points only, the boxes are drawn but not fitted
  assert.deepEqual(places(ISTANBUL, BOX).fit, [[41.015137, 28.97953]]);
  assert.deepEqual(places(BOX, BOX).fit, []);
  // nothing parseable: the field is still there, the map stays on the default centre
  assert.deepEqual(places('somewhere'), { values: ['somewhere'], points: [], boxes: [], fit: [] });
});

test('settings: Angular defaults, environment variables', () => {
  const s = geospatialSettings({});
  assert.deepEqual([s.browseMap, s.itemPage, s.searchView], [false, false, false]);
  assert.equal(s.tileUrl, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.deepEqual(s.centre, [41.015137, 28.97953]);
  assert.deepEqual(s.fields, ['dcterms.spatial']);
  const env = geospatialFromEnv({
    GEO_BROWSE_MAP: '1', GEO_ITEM_PAGE: 'off', GEO_FIELDS: 'dcterms.spatial, dc.coverage.spatial', GEO_CENTRE: '52.2, 21',
    GEO_TILE_URL: 'https://tiles.example/{z}/{x}/{y}.png',
  });
  assert.deepEqual(env, {
    browseMap: true, itemPage: false, fields: ['dcterms.spatial', 'dc.coverage.spatial'], centre: [52.2, 21], tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
  });
  assert.throws(() => geospatialFromEnv({ GEO_CENTRE: 'Warsaw' }), /GEO_CENTRE/);
});

test('/browse/map: the REST calls of Angular, markers linking to a point search, a list without JavaScript', async () => {
  const n = dspace.state.requests.length;
  const r = await get(on, '/browse/map');
  assert.equal(r.status, 200);
  const page = await r.text();
  const asked = since(n).filter((q) => q.path.startsWith('/api/discover/facets'));
  assert.deepEqual(asked.map((q) => `${q.path}?${q.query}`), [
    '/api/discover/facets?configuration=geospatial',
    '/api/discover/facets/point?page=0&size=99999&configuration=geospatial',
  ]);
  assert.match(page, /<title>Browse by Geolocation/);
  assert.match(page, /<h1>Browse by Geolocation<\/h1>/);
  const istanbul = '/search?f.point=POINT(28.97953%2041.015137),equals';
  assert.ok(page.includes(`<a href="${istanbul.replace(/&/g, '&amp;')}">41.0151, 28.9795</a> <span class="count">3</span>`), page);
  assert.match(page, /50\.06, 19\.94<\/a> <span class="count">1<\/span>/);
  assert.doesNotMatch(page, /not a point/);
  const data = mapData(page);
  assert.equal(data.layout, 'browse');
  assert.deepEqual(data.points[0], { lat: 41.015137, lng: 28.97953, tip: [ISTANBUL, '(3 items)'], href: istanbul });
  assert.match(data.icons.icon, /^\/_plugin\/geospatial\/leaflet\/images\/marker-icon\.png\?v=/);
  // Leaflet, the cluster plugin and the map script, only on pages with a map
  assert.match(page, /<script src="\/_plain\/page\/geospatial-leaflet\.[^"]+" defer><\/script><script src="\/_plain\/page\/geospatial-markercluster\.[^"]+" defer><\/script><script src="\/_plain\/page\/geospatial-map\.[^"]+" defer>/);
  assert.match(page, /<link rel="stylesheet" href="\/_plain\/page\/geospatial-leaflet\.[^"]+">/);
  // the files are served, the marker images too
  const leaflet = /<script src="(\/_plain\/page\/geospatial-leaflet\.[^"]+)"/.exec(page)[1];
  assert.match(await (await get(on, leaflet)).text(), /Leaflet 1\.9\.4/);
  assert.equal((await get(on, data.icons.icon)).headers.get('content-type'), 'image/png');
  // tiles are images from https: (the CSP allows any https: image)
  assert.match(r.headers.get('content-security-policy'), /img-src 'self' data: https:/);
  // the browse menu links to the map (Angular's enableBrowseMap)
  assert.match(page, /<li><a href="\/browse\/map">By Geolocation \(Map\)<\/a><\/li>/);
});

test('/browse/map?scope=: the scope goes to the facet values and the marker searches', async () => {
  const n = dspace.state.requests.length;
  const page = await (await get(on, `/browse/map?scope=${SCOPE}`)).text();
  const asked = since(n).filter((q) => q.path.startsWith('/api/discover/facets'));
  assert.deepEqual(asked.map((q) => `${q.path}?${q.query}`), [
    '/api/discover/facets?configuration=geospatial',
    `/api/discover/facets/point?page=0&size=99999&configuration=geospatial&scope=${SCOPE}`,
  ]);
  assert.ok(mapData(page).points.every((p) => p.href.endsWith(`&scope=${SCOPE}`)));
});

test('/browse/map without points: the empty notice', async () => {
  dspace.on('GET /api/discover/facets/point', () => ({ json: { _embedded: { values: [] } } }));
  try {
    const page = await (await get(on, '/browse/map')).text();
    assert.match(page, /<p class="empty">No results on this page with geospatial locations<\/p>/);
    assert.equal(mapData(page).empty, 'No results on this page with geospatial locations');
  } finally {
    dspace.on('GET /api/discover/facets/point', () => ({ json: { _embedded: { values: [{ label: ISTANBUL, count: 3 }] } } }));
  }
});

test('item page: "Related places" after the citation (untyped), points and boxes', async () => {
  const page = await (await get(on, `/items/${ITEM}`)).text();
  const places = page.indexOf('<h3>Related places</h3>');
  assert.ok(places > page.indexOf('Cite me') && places < page.indexOf('http://hdl.example/1'), 'between citation and URI');
  assert.match(page, /<li>41\.0151, 28\.9795<\/li>/);
  assert.match(page, /<li>50, 19\.8 – 50\.1, 20\.1<\/li>/);
  const data = mapData(page);
  assert.equal(data.layout, 'item');
  assert.deepEqual(data.points, [{ lat: 41.015137, lng: 28.97953 }]);
  assert.deepEqual(data.boxes, [[[50, 19.8], [50.1, 20.1]]]);
  // three values: fitted to the points (Angular uses a box only when it is the one value)
  assert.deepEqual(data.fit, [[41.015137, 28.97953]]);
  assert.match(page, /geospatial-map\.[^"]+" defer>/);
});

test('item page: Publication shows the places after the licence', async () => {
  const page = await (await get(on, `/items/${PUB}`)).text();
  const places = page.indexOf('<h3>Related places</h3>');
  assert.ok(places > page.indexOf('CC0'), 'after the licence');
  assert.ok(places < page.indexOf('/full"'), 'before the full item link');
  // one point: fitted to it with Leaflet's defaults, as Angular (zoom 18, the tiles' maximum)
  assert.deepEqual(mapData(page).fit, [[50.06, 19.94]]);
  const script = /<script src="(\/_plain\/page\/geospatial-map\.[^"]+)"/.exec(page)[1];
  const code = await (await get(on, script)).text();
  assert.match(code, /map\.fitBounds\(L\.latLngBounds\(data\.fit\)\);/);
  assert.match(code, /maxZoom: 18, minZoom: 1/);
});

test('search: list / map switch; the map view draws the results of the page that have points', async () => {
  const list = await (await get(on, '/search?query=x')).text();
  // a third mode of the search's view-mode switch (list, grid, map), Angular's view=geospatialMap
  assert.match(list, /<div class="view-mode-switch">/);
  assert.match(list, /href="\/search\?query=x&amp;view=geospatialMap" aria-current="false" aria-label="Show as map"[^>]*data-test="geospatial-view"/);
  assert.doesNotMatch(list, /data-geo-map/);
  assert.doesNotMatch(list, /geospatial-leaflet/);
  const n = dspace.state.requests.length;
  const map = await (await get(on, '/search?query=x&view=geospatial-map')).text();
  // the same search request as the list view
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.equal(search.query.get('view'), null);
  assert.equal(search.query.get('query'), 'x');
  const data = mapData(map);
  assert.equal(data.layout, 'search');
  assert.deepEqual(data.points, [{ lat: 41.015137, lng: 28.97953, tip: ['Places'], href: `/items/${ITEM}` }]);
  assert.match(map, new RegExp(`<a href="/items/${ITEM}">Places</a> <span class="count">41.0151, 28.9795</span>`));
  assert.match(map, /aria-current="true" aria-label="Show as map"/);
  // the result list stays under the map, as in Angular
  assert.ok(map.indexOf('data-geo-map') < map.lastIndexOf(`/items/${PUB}`));
  // Angular's own button URL (view=geospatialMap) works too
  assert.ok(mapData(await (await get(on, '/search?view=geospatialMap')).text()));
});

test('off by default (as Angular): no menu entry, item field or map view mode; /browse/map still answers', async () => {
  const home = await (await get(off, `/items/${ITEM}`)).text();
  assert.doesNotMatch(home, /Related places/);
  assert.doesNotMatch(home, /\/browse\/map/);
  assert.doesNotMatch(home, /geospatial/);
  const search = await (await get(off, '/search?query=x&view=geospatial-map')).text();
  assert.doesNotMatch(search, /Show as map|data-geo-map/);
  const browse = await get(off, '/browse/map');
  assert.equal(browse.status, 200);
  assert.ok(mapData(await browse.text()));
});
