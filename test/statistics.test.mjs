// Statistics pages (plugins/statistics): months and countries in the page's
// language (labels.mjs), the world map (map.mjs, world.svg), the most viewed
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
import { classLimits, classOf, worldMap } from '../plugins/statistics/map.mjs';
import { clearSiteGeo, siteGeoFromSolr, siteGeoUrl } from '../plugins/statistics/solr.mjs';
import { countryRows } from '../plugins/statistics/index.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const HIDDEN = '44444444-4444-4444-4444-444444444444';
const GONE = '55555555-5555-5555-5555-555555555555';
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

test('map: <use> of world.svg per country with views, darkest for the most, a summary and a legend', () => {
  const out = String(worldMap([{ code: 'PL', views: 146 }, { code: 'DE', views: 2 }, { code: null, views: 7 }, { code: 'FR', views: 0 }],
    { t, lang: 'en', href: '/w.svg?v=1' }));
  assert.match(out, /<svg viewBox="0 0 1000 445" role="img" aria-label="stats\.map\.summary\{&quot;count&quot;:&quot;2&quot;,&quot;top&quot;:&quot;Poland&quot;,&quot;views&quot;:&quot;146&quot;\}"/);
  assert.match(out, /<use href="\/w\.svg\?v=1#world" class="stat-map-0"\/>/);
  assert.match(out, /<g class="stat-map-5"><title>Poland: 146<\/title><use href="\/w\.svg\?v=1#PL"\/><\/g>/);
  assert.match(out, /<g class="stat-map-1"><title>Germany: 2<\/title><use href="\/w\.svg\?v=1#DE"\/><\/g>/);
  assert.doesNotMatch(out, /#FR"/);
  assert.match(out, /<li><span class="stat-swatch stat-map-5"><\/span>55–146<\/li>/);
  // few views: the classes used are the darkest ones
  assert.match(String(worldMap([{ code: 'PL', views: 2 }], { t, lang: 'en', href: '/w.svg' })), /<g class="stat-map-5">/);
  assert.equal(worldMap([], { t, lang: 'en', href: '/w.svg' }), '');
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

test('Solr: one facet query of views without bots, its answer as countries and cities', () => {
  const url = new URL(siteGeoUrl('http://solr:8983/solr/statistics'));
  assert.equal(url.pathname, '/solr/statistics/select');
  assert.deepEqual(url.searchParams.getAll('fq'), ['-(statistics_type:[* TO *] AND -statistics_type:view)', '-isBot:true']);
  assert.deepEqual(url.searchParams.getAll('facet.field'), ['countryCode', 'city']);
  assert.equal(url.searchParams.get('rows'), '0');
  assert.deepEqual(siteGeoFromSolr({ facet_counts: { facet_fields: { countryCode: ['PL', 146, 'DE', 2, '--', 1, 'XX'], city: ['Wiązów', 127, '', 3] } } }), {
    countries: [{ code: 'PL', views: 146 }, { code: 'DE', views: 2 }],
    cities: [{ label: 'Wiązów', views: 127 }],
  });
  assert.equal(siteGeoFromSolr({ error: 'x' }), null);
});

// ---- pages ----------------------------------------------------------------------

let dspace;
let solr;
let solrAnswer;
let site;
before(async () => {
  dspace = await fakeDSpace();
  solr = http.createServer((req, res) => {
    solr.requests.push(req.url);
    if (solrAnswer === null) {
      res.writeHead(500).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(solrAnswer));
  });
  solr.requests = [];
  await new Promise((r) => solr.listen(0, '127.0.0.1', r));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
    statistics: { solr: `http://127.0.0.1:${solr.address().port}/solr`, solrCore: 'statistics', ttlMs: 60000 },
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
  solrAnswer = { facet_counts: { facet_fields: { countryCode: ['PL', 146, 'US', 3], city: ['Wiązów', 127, 'Ursus', 19] } } };
  clearSiteGeo();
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
  assert.match(text, /<td>Niemcy<\/td><td class="num">1<\/td>/);
  assert.match(text, /<td>Polska<\/td><td class="num">5<\/td>/);
  assert.match(text, /<use href="\/_plugin\/statistics\/world\.svg\?v=[\w-]+#PL"\/>/);
  assert.match(text, /<title>Niemcy: 1<\/title>/);
  assert.match(text, /aria-label="Mapa świata: wyświetlenia według krajów \(liczba krajów: 2; najwięcej: Polska, 5\)/);
  assert.match(text, /<h2>Miasta<\/h2><table class="meta"><tbody><tr><td>Wiązów<\/td>/);
  // the repository's countries are for /statistics only
  assert.equal(solr.requests.length, 0);
  // in English: English names
  const en = await (await get(`/statistics/items/${ITEM}`, 'en')).text();
  assert.match(en, /June 2026/);
  assert.match(en, /<td>Poland<\/td>/);
  assert.match(en, /<td class="num">12,345<\/td>/);
});

test('/statistics: the most viewed items an anonymous visitor may find, linked; the repository\'s countries and cities from Solr', async () => {
  const text = await (await get('/statistics')).text();
  assert.match(text, /<h2>Najczęściej wyświetlane pozycje<\/h2><table class="meta"><tbody><tr><td><a href="\/items\/22222222-2222-2222-2222-222222222222">Paper<\/a><\/td><td class="num">7<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(text, /not discoverable|Deleted|Old title|handle\/1\/2/);
  // one Discovery search for the ids that are UUIDs
  assert.deepEqual(dspace.state.discoveryQueries, [`search.resourceid:(${HIDDEN} OR ${ITEM} OR ${GONE})`]);
  assert.match(text, /<h2>Miasta<\/h2><table class="meta"><tbody><tr><td>Wiązów<\/td><td class="num">127<\/td><\/tr><tr><td>Ursus<\/td>/);
  assert.match(text, /<h2>Kraje<\/h2>/);
  assert.match(text, /<td>Polska<\/td><td class="num">146<\/td><\/tr><tr><td>Stany Zjednoczone<\/td><td class="num">3<\/td>/);
  assert.match(text, /<g class="stat-map-5"><title>Polska: 146<\/title>/);
  // the Solr answer is kept: a second page does not ask again
  await (await get('/statistics', 'en')).text();
  assert.equal(solr.requests.length, 1);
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

test('world.svg is served as an SVG with a long cache life', async () => {
  const url = site.app.assetUrl('/_plugin/statistics/world.svg');
  const r = await fetch(`${site.base}${url}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
  assert.match(r.headers.get('cache-control'), /immutable|max-age=\d{6,}/);
  assert.match(await r.text(), /<path id="PL"/);
});
