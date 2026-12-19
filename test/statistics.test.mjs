// Statistics pages (plugins/statistics): months and countries in the page's
// language (labels.mjs), the map in three views (map.mjs, world.svg, poland.svg), the most viewed
// items of /statistics limited to items an anonymous visitor may find, and
// the repository's countries and cities from the statistics core
// (STATISTICS_SOLR, solr.mjs), against a fake DSpace and a fake Solr.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { countryCode, countryName, monthLabel, monthOf, number } from '../plugins/statistics/labels.mjs';
import { VOIVODESHIPS } from '../plugins/statistics/geo-data.mjs';
import { classLimits, classOf, defaultView, statsMap, voivodeshipAt } from '../plugins/statistics/map.mjs';
import { ASPECT, EUROPE_VIEW, POLAND_VIEW, WORLD_VIEW, poland } from '../plugins/statistics/projection.mjs';
import { clearGeo, geoFromSolr, geoUrl, scopeQuery } from '../plugins/statistics/solr.mjs';
import { countryRows } from '../plugins/statistics/index.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const HIDDEN = '44444444-4444-4444-4444-444444444444';
const GONE = '55555555-5555-5555-5555-555555555555';
// a statistics core's answer (JSON facets): countries with their cities and coordinates, the most viewed cities
const SOLR_ANSWER = { facets: {
  count: 149,
  countries: { buckets: [
    { val: 'PL', count: 146, cities: { buckets: [
      { val: 'Wiązów', count: 127, lat: 50.814, lon: 17.2021 },
      { val: 'Ursus', count: 19, lat: 52.1952, lon: 20.8842 },
    ] } },
    { val: 'US', count: 3, cities: { buckets: [{ val: 'Nowhere', count: 3 }] } },
  ] },
  cities: { buckets: [{ val: 'Wiązów', count: 127 }, { val: 'Ursus', count: 19 }] },
} };
// the most viewed items per map view: views from Poland, Europe, everywhere
const ITEMS_ANSWER = { facets: {
  count: 19,
  pl: { buckets: [{ val: ITEM, count: 5 }] },
  eu: { buckets: [{ val: ITEM, count: 6 }] },
  world: { buckets: [{ val: HIDDEN, count: 9 }, { val: ITEM, count: 7 }, { val: GONE, count: 3 }] },
} };
const t = (key, vars) => `${key}${vars ? JSON.stringify(vars) : ''}`;

// ---- labels ---------------------------------------------------------------------

test('months: DSpace\'s English "MMMM yyyy" read back and written in the page\'s language', () => {
  assert.deepEqual(monthOf('June 2026'), { year: 2026, month: 6 });
  assert.deepEqual(monthOf('czerwiec 2026'), { year: 2026, month: 6 });
  assert.deepEqual(monthOf('Juni 2026'), { year: 2026, month: 6 });
  assert.deepEqual(monthOf('2026-10'), { year: 2026, month: 10 });
  assert.deepEqual(monthLabel('October 2026', 'pl'), { text: 'październik 2026', iso: '2026-10' });
  assert.deepEqual(monthLabel('June 2026', 'en'), { text: 'June 2026', iso: '2026-06' });
  // not a month: as DSpace sent it
  assert.deepEqual(monthLabel('Q3 2026', 'pl'), { text: 'Q3 2026', iso: null });
  assert.deepEqual(monthLabel(null, 'pl'), { text: '', iso: null });
  assert.equal(monthOf('2026-13'), null);
});

test('countries: the code from the id or from the name in any language, the name in the page\'s language', () => {
  assert.equal(countryCode({ id: 'de', label: 'whatever' }), 'DE');
  // DSpace: name in its default.locale, id null
  assert.equal(countryCode({ id: null, label: 'Polska' }), 'PL');
  assert.equal(countryCode({ id: null, label: 'Germany' }), 'DE');
  assert.equal(countryCode({ id: null, label: 'Niemcy' }), 'DE'); // not East Germany (DD)
  assert.equal(countryCode({ id: null, label: 'Czech Republic' }), 'CZ'); // Java's older name
  assert.equal(countryCode({ id: null, label: 'Unknown Country' }), null);
  assert.equal(countryName('DE', 'pl'), 'Niemcy');
  assert.equal(countryName('DE', 'en'), 'Germany');
  assert.equal(countryName(null, 'pl'), null);
  assert.equal(number(12345, 'en'), '12,345');
  // rows: one per country (a name and a code of the same country add up), unknown ones kept by label
  assert.deepEqual(countryRows([
    { id: null, label: 'Poland', values: { views: 2 } }, { id: 'PL', label: 'Polska', values: { views: 3 } },
    { id: null, label: 'Atlantis', values: { views: 9 } },
  ], 'pl'), [{ code: null, label: 'Atlantis', views: 9 }, { code: 'PL', label: 'Polska', views: 5 }]);
});

// ---- map ------------------------------------------------------------------------

test('map scale: one class per count up to five, then geometric classes up to the largest count', () => {
  assert.deepEqual(classLimits(0), []);
  assert.deepEqual(classLimits(3), [1, 2, 3]);
  assert.deepEqual(classLimits(146), [1, 4, 8, 21, 55]);
  const limits = classLimits(100000);
  assert.equal(limits.length, 5);
  assert.ok(limits.every((v, i) => i === 0 || v > limits[i - 1]));
  assert.equal(classOf(0, limits), 0);
  assert.equal(classOf(1, limits), 1);
  assert.equal(classOf(100000, limits), 5);
});

const opts = (extra = {}) => ({ t, lang: 'en', worldHref: '/w.svg?v=1', polandHref: '/p.svg?v=2', ...extra });
const POINTS = [
  { country: 'PL', label: 'Wiązów', lat: 50.814, lon: 17.2021, views: 147 },
  { country: 'PL', label: 'Ursus', lat: 52.1952, lon: 20.8842, views: 19 },
  { country: 'DE', label: 'Berlin', lat: 52.52, lon: 13.4, views: 5 },
];

test('map: the view shown first is the smallest holding every country with views, unless set', () => {
  assert.equal(defaultView([{ code: 'PL', views: 3 }], 'auto'), 'pl');
  assert.equal(defaultView([{ code: 'PL', views: 3 }, { code: 'DE', views: 1 }], 'auto'), 'eu');
  assert.equal(defaultView([{ code: 'PL', views: 3 }, { code: 'US', views: 1 }], 'auto'), 'world');
  assert.equal(defaultView([{ code: 'PL', views: 3 }], 'world'), 'world');
  // only the views offered
  assert.equal(defaultView([{ code: 'PL', views: 3 }], 'auto', ['eu', 'world']), 'world');
  assert.equal(defaultView([{ code: 'PL', views: 3 }, { code: 'DE', views: 1 }], 'auto', ['pl', 'eu']), 'eu');
});

test('map: cities placed in their voivodeships', () => {
  assert.equal(voivodeshipAt(...poland(17.2021, 50.814)), 'PL-DS'); // Wiązów
  assert.equal(voivodeshipAt(...poland(20.8842, 52.1952)), 'PL-MZ'); // Ursus (Warsaw)
  assert.equal(voivodeshipAt(...poland(19.94, 50.06)), 'PL-MA'); // Kraków
  assert.equal(voivodeshipAt(...poland(18.65, 54.35)), 'PL-PM'); // Gdańsk
  assert.equal(voivodeshipAt(...poland(13.4, 52.52)), null); // Berlin
  assert.equal(Object.keys(VOIVODESHIPS).length, 16);
  assert.equal(VOIVODESHIPS['PL-MZ'].pl, 'mazowieckie');
});

test('map: three views as radio tabs, the right one checked; countries, voivodeships and city dots', () => {
  const out = String(statsMap([{ code: 'PL', views: 166 }, { code: 'DE', views: 5 }, { code: 'MT', views: 1 }, { code: null, views: 7 }, { code: 'FR', views: 0 }],
    POINTS, opts({ defaultView: 'auto' })));
  // a group of radios, one per view, Europe first (Poland, Germany, Malta), labels as tabs
  assert.match(out, /<fieldset class="stat-maps"><legend class="stat-sr">stats\.map\.views<\/legend>/);
  assert.match(out, /<input type="radio" class="stat-sr stat-map-radio-pl" name="stat-map" id="stat-map-pl" value="pl"><input type="radio" class="stat-sr stat-map-radio-eu" name="stat-map" id="stat-map-eu" value="eu" checked><input type="radio" class="stat-sr stat-map-radio-world"/);
  assert.match(out, /<label for="stat-map-world" class="stat-map-tab-world">stats\.map\.view\.world<\/label>/);
  assert.equal(out.match(/<figure class="stat-map stat-map-view-/g).length, 3);
  // world and Europe: countries on world.svg, a dot for Malta; not France (no views) or the unknown one
  assert.match(out, /<g class="stat-map-5"><title>Poland: 166<\/title><use href="\/w\.svg\?v=1#PL"\/><\/g>/);
  assert.match(out, /<g class="stat-map-2"><title>Germany: 5<\/title><use href="\/w\.svg\?v=1#DE"\/><\/g>/);
  assert.match(out, /<title>Malta: 1<\/title><circle class="stat-map-small" cx="[\d.]+" cy="[\d.]+" r="[\d.]+"\/>/);
  assert.doesNotMatch(out, /#FR"/);
  // Poland: voivodeships by their cities' views (Berlin is not in Poland), a dot per Polish city
  assert.match(out, /<g class="stat-map-5"><title>Lower Silesian: 147<\/title><use href="\/p\.svg\?v=2#PL-DS"\/><\/g>/);
  assert.match(out, /<g class="stat-map-3"><title>Masovian: 19<\/title><use href="\/p\.svg\?v=2#PL-MZ"\/><\/g>/);
  assert.match(out, /<circle class="stat-city" cx="[\d.]+" cy="[\d.]+" r="22\.0" data-r="22\.0"><title>Wiązów: 147<\/title><\/circle>/);
  assert.match(out, /<title>Ursus: 19<\/title>/);
  assert.doesNotMatch(out, /Berlin/);
  assert.match(out, /stats\.map\.approximate/);
  assert.match(out, /<li><span class="stat-swatch stat-map-5"><\/span>61–166<\/li>/);
  assert.match(out, /aria-label="stats\.map\.summary\.pl-cities\{&quot;count&quot;:&quot;2&quot;,&quot;top&quot;:&quot;Wiązów&quot;,&quot;views&quot;:&quot;147&quot;\}"/);
});

test('map: without city points Poland in one colour; one view: no tabs; no views: nothing', () => {
  const out = String(statsMap([{ code: 'PL', views: 2 }], null, opts({ defaultView: 'auto' })));
  assert.match(out, /id="stat-map-pl" value="pl" checked/);
  assert.match(out, /<g class="stat-map-5"><title>Poland: 2<\/title><use href="\/p\.svg\?v=2#poland"\/><\/g>/);
  assert.doesNotMatch(out, /stat-city|stats\.map\.approximate/);
  const one = String(statsMap([{ code: 'PL', views: 2 }], null, opts({ views: ['world'] })));
  assert.doesNotMatch(one, /type="radio"|<fieldset/);
  assert.match(one, /^<figure class="stat-map"><svg viewBox="0 -55\.3 1000 555\.6"/);
  assert.equal(statsMap([], POINTS, opts()), '');
  assert.equal(statsMap([{ code: 'PL', views: 0 }], POINTS, opts()), '');
});

test('map views: the same proportions (nothing moves when switching)', () => {
  const ratio = (box) => { const [, , w, h] = box.split(' ').map(Number); return w / h; };
  for (const box of [WORLD_VIEW, EUROPE_VIEW, POLAND_VIEW]) {
    assert.ok(Math.abs(ratio(box) - ASPECT) < 0.01, box);
  }
});

test('poland.svg and geo-data.mjs: 16 voivodeships by ISO 3166-2, small', () => {
  const svg = readFileSync(new URL('../plugins/statistics/poland.svg', import.meta.url), 'utf8');
  assert.ok(svg.length < 30 * 1024, `${svg.length} bytes`);
  assert.equal([...svg.matchAll(/<path id="PL-[A-Z]{2}" d="[^"]+"\/>/g)].length, 16);
  assert.match(svg, /<g id="poland">/);
  assert.match(svg, /Natural Earth/);
  assert.doesNotMatch(svg, /fill=|stroke=|style=|<script/);
  assert.ok(readFileSync(new URL('../plugins/statistics/geo-data.mjs', import.meta.url)).length < 40 * 1024);
});

test('world.svg: small (< 150 KB), one path per country by ISO code, no Antarctica, no colours of its own', () => {
  const svg = readFileSync(new URL('../plugins/statistics/world.svg', import.meta.url), 'utf8');
  assert.ok(svg.length < 150 * 1024, `${svg.length} bytes`);
  const ids = [...svg.matchAll(/<path id="([A-Z]{2})" d="[^"]+"\/>/g)].map((m) => m[1]);
  assert.ok(ids.length > 200, String(ids.length));
  for (const code of ['PL', 'DE', 'US', 'FR', 'NO', 'MT', 'SG', 'LU', 'XK']) {
    assert.ok(ids.includes(code), code);
  }
  assert.ok(!ids.includes('AQ'));
  assert.match(svg, /<g id="world">/);
  assert.match(svg, /Natural Earth/);
  assert.doesNotMatch(svg, /fill=|stroke=|style=|<script/);
});

test('Solr: one facet query per scope (DSpace\'s filters), its answer as countries, cities and city points', () => {
  assert.equal(scopeQuery('site'), 'type:(2 OR 3 OR 4)');
  assert.equal(scopeQuery({ kind: 'item', uuid: ITEM }), `type:2 AND id:${ITEM}`);
  assert.equal(scopeQuery({ kind: 'community', uuid: ITEM }), `type:4 AND id:${ITEM}`);
  assert.equal(scopeQuery({ kind: 'item', uuid: 'x OR *:*' }), null);
  const url = new URL(geoUrl('http://solr:8983/solr/statistics', 'type:(2 OR 3 OR 4)'));
  assert.equal(url.pathname, '/solr/statistics/select');
  assert.deepEqual(url.searchParams.getAll('fq'), ['-(statistics_type:[* TO *] AND -statistics_type:view)', '-isBot:true']);
  const facet = JSON.parse(url.searchParams.get('json.facet'));
  assert.equal(facet.countries.field, 'countryCode');
  assert.deepEqual(facet.countries.facet.cities.facet, { lat: 'max(latitude)', lon: 'max(longitude)' });
  assert.equal(facet.cities.limit, 100);
  assert.equal(url.searchParams.get('facet.pivot'), null); // slow on latitude/longitude without docValues
  assert.equal(url.searchParams.get('rows'), '0');
  assert.deepEqual(geoFromSolr(SOLR_ANSWER), {
    countries: [{ code: 'PL', views: 146 }, { code: 'US', views: 3 }],
    cities: [{ label: 'Wiązów', views: 127 }, { label: 'Ursus', views: 19 }],
    countryCities: [{ country: 'PL', label: 'Wiązów', views: 127 }, { country: 'PL', label: 'Ursus', views: 19 }, { country: 'US', label: 'Nowhere', views: 3 }],
    points: [{ country: 'PL', label: 'Wiązów', lat: 50.814, lon: 17.2021, views: 127 }, { country: 'PL', label: 'Ursus', lat: 52.1952, lon: 20.8842, views: 19 }],
  });
  assert.deepEqual(geoFromSolr({ facets: {
    count: 3,
    countries: { buckets: [{ val: 'PL', count: 1, cities: { buckets: [{ val: 'X', count: 1, lat: 99, lon: 1 }] } }, { val: '--', count: 1 }, { val: 'XX' }] },
    cities: { buckets: [{ val: '', count: 3 }] },
  } }), { countries: [{ code: 'PL', views: 1 }], cities: [], countryCities: [{ country: 'PL', label: 'X', views: 1 }], points: [] });
  assert.deepEqual(geoFromSolr({ facets: { count: 0 } }), { countries: [], cities: [], countryCities: [], points: [] });
  assert.equal(geoFromSolr({ error: 'x' }), null);
});

// ---- pages ----------------------------------------------------------------------

let dspace;
let solr;
let solrAnswer;
let itemsAnswer;
let solrDelayMs = 0;
let site;
before(async () => {
  dspace = await fakeDSpace();
  solr = http.createServer((req, res) => {
    solr.requests.push(req.url);
    if (solrAnswer === null) {
      res.writeHead(500).end();
      return;
    }
    // the most viewed items of each map view (its json.facet has pl, eu, world), else countries and cities
    const facet = new URL(req.url, 'http://x').searchParams.get('json.facet') ?? '';
    const answer = JSON.stringify(facet.includes('"world"') ? itemsAnswer : solrAnswer);
    setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(answer), solrDelayMs);
  });
  solr.requests = [];
  await new Promise((r) => solr.listen(0, '127.0.0.1', r));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
    statistics: { solr: `http://127.0.0.1:${solr.address().port}/solr`, solrCore: 'statistics', ttlMs: 60000, waitMs: 300 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/chrome/index.mjs',
    '../plugins/info/index.mjs', '../plugins/item/index.mjs', '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  // canViewUsageStatistics for everybody
  dspace.on('GET /api/authz/authorizations/search/object', (req, q) => ({
    json: { _embedded: { authorizations: [{ id: `x_${q.query.get('feature')}_y` }] }, page: { totalElements: 1 } },
  }));
  dspace.state.features = new Set(['canViewUsageStatistics']);
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: { uuid: ITEM, type: 'item', name: 'Paper', metadata: {} } }));
  dspace.on('GET /api/statistics/usagereports/search/object', (req, q) => {
    const uri = q.query.get('uri');
    if (uri.includes('/sites/')) {
      // most viewed items: one public, one not discoverable, one deleted, one URL DSpace could not resolve
      return { json: { _embedded: { usagereports: [{ id: 's_TotalVisits', 'report-type': 'TotalVisits', points: [
        { id: HIDDEN, label: 'Test item (not discoverable)', type: 'item', values: { views: 9 } },
        { id: ITEM, label: 'Old title', type: 'item', values: { views: 7 } },
        { id: GONE, label: 'Deleted', type: 'item', values: { views: 5 } },
        { id: 'http://x/handle/1/2', label: 'http://x/handle/1/2', type: 'item', values: { views: 1 } },
      ] }] } } };
    }
    return { json: { _embedded: { usagereports: [
      { id: 'i_TotalVisits', 'report-type': 'TotalVisits', points: [{ id: ITEM, label: 'Paper', values: { views: 12345 } }] },
      { id: 'i_TotalVisitsPerMonth', 'report-type': 'TotalVisitsPerMonth', points: [
        { id: 'June 2026', label: 'June 2026', values: { views: 0 } }, { id: 'December 2026', label: 'December 2026', values: { views: 6 } },
      ] },
      { id: 'i_TopCountries', 'report-type': 'TopCountries', points: [
        { id: null, label: 'Polska', values: { views: 5 } }, { id: null, label: 'Germany', values: { views: 1 } },
      ] },
      { id: 'i_TopCities', 'report-type': 'TopCities', points: [{ id: 'Wiązów', label: 'Wiązów', values: { views: 5 } }] },
    ] } } };
  });
  dspace.on('GET /api/discover/search/objects', (req, q) => {
    dspace.state.discoveryQueries.push(q.query.get('query'));
    // Discovery finds only what an anonymous visitor may find: not HIDDEN, not GONE
    const objects = q.query.get('query').includes(ITEM)
      ? [{ _embedded: { indexableObject: { uuid: ITEM, type: 'item', name: 'Paper', discoverable: true, withdrawn: false, inArchive: true } } }]
      : [];
    return { json: { _embedded: { searchResult: { _embedded: { objects }, page: { totalElements: objects.length } } } } };
  });
});
after(async () => {
  site.server.close();
  solr.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.discoveryQueries = [];
  solr.requests = [];
  solrAnswer = SOLR_ANSWER;
  itemsAnswer = ITEMS_ANSWER;
  solrDelayMs = 0;
  clearGeo();
});

const get = (path, lang = 'pl') => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { 'Accept-Language': lang } });

test('item statistics in Polish: months and countries in Polish, numbers as Polish writes them, the map', async () => {
  const r = await get(`/statistics/items/${ITEM}`);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /<time datetime="2026-06">czerwiec 2026<\/time>/);
  assert.match(text, /<time datetime="2026-12">grudzień 2026<\/time>/);
  assert.doesNotMatch(text, /June|December/);
  assert.match(text, /<td class="num">12\s345<\/td>/); // Polish groups from five digits
  assert.match(text, /<th scope="row">Niemcy<\/th><td class="num">1<\/td>/);
  assert.match(text, /<th scope="row">Polska<\/th><td class="num">5<\/td>/);
  assert.match(text, /<use href="\/_plugin\/statistics\/world\.svg\?v=[\w-]+#PL"\/>/);
  assert.match(text, /<title>Niemcy: 1<\/title>/);
  assert.match(text, /aria-label="Mapa świata: wyświetlenia według krajów \(liczba krajów: 2; najwięcej: Polska, 5\)/);
  assert.match(text, /<h2>Miasta<\/h2><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Miasto<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row">Wiązów<\/th>/);
  // Poland and Germany: Europe first; tabs in Polish
  assert.match(text, /id="stat-map-eu" value="eu" checked/);
  assert.match(text, /<label for="stat-map-pl" class="stat-map-tab-pl">Polska<\/label><label for="stat-map-eu" class="stat-map-tab-eu">Europa<\/label><label for="stat-map-world" class="stat-map-tab-world">Świat<\/label>/);
  // the item's city points from the statistics core, with DSpace's query for the item
  assert.equal(solr.requests.length, 1);
  assert.equal(new URL(solr.requests[0], 'http://x').searchParams.get('q'), `type:2 AND id:${ITEM}`);
  assert.match(text, /<title>dolnośląskie: 127<\/title><use href="\/_plugin\/statistics\/poland\.svg\?v=[\w-]+#PL-DS"\/>/);
  assert.match(text, /<p class="stat-map-note">Miasta ustalane są z adresów IP/);
  // the repository's countries are for /statistics only
  assert.doesNotMatch(text, /Stany Zjednoczone/);
  // in English: English names
  const en = await (await get(`/statistics/items/${ITEM}`, 'en')).text();
  assert.match(en, /June 2026/);
  assert.match(en, /<th scope="row">Poland<\/th>/);
  assert.match(en, /<td class="num">12,345<\/td>/);
});

test('/statistics: the map first, beside it the lists of the view shown, below it the most viewed items of that view', async () => {
  const text = await (await get('/statistics')).text();
  // the most viewed items an anonymous visitor may find, linked, by the views of each map view (Solr)
  assert.match(text, /<div class="stat-geo-below stat-below-world"><h3>Najczęściej wyświetlane pozycje<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Pozycja<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row"><a href="\/items\/22222222-2222-2222-2222-222222222222">Paper<\/a><\/th><td class="num">7<\/td><\/tr><\/tbody><\/table>/);
  assert.match(text, /<div class="stat-geo-below stat-below-pl"><h3>Najczęściej wyświetlane pozycje: wyświetlenia z Polski<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Pozycja<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row"><a href="\/items\/22222222-2222-2222-2222-222222222222">Paper<\/a><\/th><td class="num">5<\/td>/);
  assert.doesNotMatch(text, /not discoverable|Deleted|Old title|handle\/1\/2/);
  // one Discovery search for the ids of every view (DSpace's own report of the Site is not shown then)
  assert.deepEqual(dspace.state.discoveryQueries, [`search.resourceid:(${ITEM} OR ${HIDDEN} OR ${GONE})`]);
  assert.doesNotMatch(text, /<h2>Najczęściej wyświetlane pozycje<\/h2>/);
  // beside the map, the lists of each view
  assert.match(text, /<div class="stat-geo-panel stat-panel-world"><div class="stat-list"><h3>Kraje<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Kraj<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row">Polska<\/th><td class="num">146<\/td><\/tr><tr><th scope="row">Stany Zjednoczone<\/th><td class="num">3<\/td>/);
  assert.match(text, /<h3>Miasta<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Miasto<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row">Wiązów<\/th><td class="num">127<\/td><\/tr><tr><th scope="row">Ursus<\/th>/);
  assert.match(text, /<div class="stat-geo-panel stat-panel-pl"><div class="stat-list"><h3>Województwa<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Województwo<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row">dolnośląskie<\/th><td class="num">127<\/td><\/tr><tr><th scope="row">mazowieckie<\/th><td class="num">19<\/td>/);
  assert.match(text, /<h3>Miasta w Polsce<\/h3>/);
  assert.match(text, /<div class="stat-geo-panel stat-panel-eu"><div class="stat-list"><h3>Kraje Europy<\/h3><table class="meta stat-table"><thead class="visually-hidden"><tr><th scope="col">Kraj<\/th><th scope="col">Wyświetlenia<\/th><\/tr><\/thead>\n<tbody><tr><th scope="row">Polska<\/th><td class="num">146<\/td><\/tr><\/tbody>/);
  assert.match(text, /<g class="stat-map-5"><title>Polska: 146<\/title>/);
  // the view's radios belong to the form (its submit keeps the view); the tooltips are on
  assert.match(text, /<input type="radio" class="stat-sr stat-map-radio-world" name="view" id="stat-map-world" value="world" form="stat-filter" checked>/);

  // zoom: the buttons (shown by map-zoom.js), the OpenStreetMap layer of Poland, its credit
  assert.match(text, /<fieldset class="stat-maps stat-maps-panels" data-stat-tips data-stat-zoom>/);
  assert.match(text, /<div class="stat-zoom" hidden><button type="button" data-zoom="in" aria-label="Powiększ"/);
  assert.match(text, /<use href="\/_plugin\/statistics\/poland-osm\.svg[^"]*#counties" class="stat-counties"\/>/);
  assert.match(text, /<text class="stat-place-1" x="[\d.]+" y="[\d.]+">Warszawa<\/text>/);
  assert.match(text, /Powiaty i nazwy miejscowości: <a href="https:\/\/www\.openstreetmap\.org\/copyright">© OpenStreetMap<\/a>/);
  assert.equal((await get("/_plugin/statistics/poland-osm.svg")).status, 200);
  assert.match(text, /<title>Wiązów: 127<\/title>/);
  // the Solr answers are kept: a second page does not ask again
  await (await get('/statistics', 'en')).text();
  assert.equal(solr.requests.length, 2);
  // ?view=pl: Poland shown first
  assert.match(await (await get('/statistics?view=pl')).text(), /id="stat-map-pl" value="pl" form="stat-filter" checked/);
});

test('/statistics without an answer from Solr: the most viewed items only', async () => {
  solrAnswer = null;
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const r = await get('/statistics');
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.match(text, /Najczęściej wyświetlane pozycje/);
    assert.doesNotMatch(text, /<h2>Kraje<\/h2>|<h2>Miasta<\/h2>/);
  } finally {
    console.error = original;
  }
  assert.match(errors.join('\n'), /statistics: Solr .*HTTP 500/);
});

test('world.svg and poland.svg are served as SVG with a long cache life', async () => {
  for (const [file, id] of [['world.svg', 'PL'], ['poland.svg', 'PL-MZ']]) {
    const url = site.app.assetUrl(`/_plugin/statistics/${file}`);
    const r = await fetch(`${site.base}${url}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
    assert.match(r.headers.get('cache-control'), /immutable|max-age=\d{6,}/);
    assert.match(await r.text(), new RegExp(`<path id="${id}"`));
  }
});

test('/statistics with a slow Solr: the page does not wait for it; the answer comes in the background, for the next pages', async () => {
  solrDelayMs = 700; // longer than the page waits (waitMs 300), as 8.7 million events can take
  const first = await (await get('/statistics')).text();
  assert.doesNotMatch(first, /<th scope="row">Polska<\/th><td class="num">146<\/td>/);
  await new Promise((r) => setTimeout(r, 900));
  const second = await (await get('/statistics')).text();
  assert.match(second, /<th scope="row">Polska<\/th><td class="num">146<\/td>/);
  assert.match(second, /<title>Wiązów: 127<\/title>/);
  assert.equal(solr.requests.length, 2); // one query each (countries, items), not one per page
});


test('/statistics: lists of 10 by default with a link to all, Poland only, countries left out', async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ val: `Miasto ${i + 1}`, count: 100 - i, lat: 50 + i / 10, lon: 20 }));
  solrAnswer = { facets: {
    count: 1000,
    countries: { buckets: [
      { val: 'CN', count: 900, cities: { buckets: [{ val: 'Changqiao', count: 900, lat: 31.2, lon: 121.4 }] } },
      { val: 'PL', count: 90, cities: { buckets: many } },
      { val: 'US', count: 10, cities: { buckets: [{ val: 'Boston', count: 10, lat: 42.3, lon: -71 }] } },
    ] },
    cities: { buckets: [{ val: 'Changqiao', count: 900 }, ...many.map((c) => ({ val: c.val, count: c.count }))] },
  } };
  const text = await (await get('/statistics')).text();
  assert.match(text, /Pokazano 10 z 14\. <a href="\/statistics\?rows=all&amp;view=world">Pokaż wszystkie<\/a>/);
  assert.match(text, /Pokazano 10 z 12\. <a href="\/statistics\?rows=all&amp;view=pl">/); // the Polish cities
  assert.doesNotMatch(text, /<th scope="row">Miasto 12<\/th>/);
  // the most viewed countries but Poland offered to leave out
  assert.match(text, /<input type="checkbox" name="without" value="CN"> Chiny<\/label>/);
  assert.doesNotMatch(text, /name="without" value="PL"/);

  const all = await (await get('/statistics?rows=all')).text();
  assert.match(all, /<th scope="row">Miasto 12<\/th>/);
  assert.match(all, /<option value="all" selected>wszystkie<\/option>/);

  const noChina = await (await get('/statistics?without=CN&rows=all')).text();
  assert.doesNotMatch(noChina, /<th scope="row">Chiny<\/th>|<th scope="row">Changqiao<\/th>/);
  assert.match(noChina, /<th scope="row">Polska<\/th><td class="num">90<\/td>/);
  assert.match(noChina, /<th scope="row">Boston<\/th>/);
  assert.match(noChina, /name="without" value="CN" checked/);
  assert.match(noChina, /Pominięte: Chiny/);
  // the most viewed items without the views from China
  const facets = solr.requests.map((u) => new URL(u, 'http://x').searchParams.get('json.facet') ?? '');
  assert.ok(facets.some((f) => f.includes('type:2 AND -countryCode:(CN)')));

  const poland = await (await get('/statistics?only=PL&without=CN')).text();
  assert.doesNotMatch(poland, /<th scope="row">Stany Zjednoczone<\/th>|<th scope="row">Boston<\/th>|<th scope="row">Changqiao<\/th>/);
  assert.match(poland, /id="stat-map-pl" value="pl" form="stat-filter" checked/);
  assert.match(poland, /Tylko wyświetlenia z Polski/);
  // one answer of countries and cities for every choice; the items by the countries chosen
  assert.equal(solr.requests.filter((u) => !(new URL(u, 'http://x').searchParams.get('json.facet') ?? '').includes('"world"')).length, 1);
});
