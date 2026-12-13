// Quick search (plugins/iplweb-quick-search): the port of dspace-iplweb's
// quick-search.model.ts, and the endpoint against a fake DSpace — the five
// requests, fallback without the entity type filter, failed groups, the
// shared cache for anonymous visitors, logged-in visitors, the header form.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  buildGroups, discoveryQuery, fold, highlight, isSearchable, queryTokens, quickSearchRequests,
  quickSearchSettings, rankFacetValues, readScope,
} from '../contrib/plugins/iplweb-quick-search/model.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

// ---- model -------------------------------------------------------------------

test('query: words without Solr syntax, last word also as a prefix', () => {
  assert.deepEqual(queryTokens('  Arc "symplec"* AND (x) '), ['arc', 'symplec', 'and', 'x']);
  assert.equal(discoveryQuery('arc symplec'), 'arc (symplec OR symplec*)');
  assert.equal(discoveryQuery('Title:foo-bar'), 'title foo (bar OR bar*)');
  assert.equal(discoveryQuery('a'), 'a');
  assert.equal(discoveryQuery('***'), '');
  assert.equal(isSearchable('a'), false);
  assert.equal(isSearchable(' ** '), false);
  assert.equal(isSearchable('ab'), true);
});

test('fold keeps length, highlight ignores case and diacritics and finds stems', () => {
  assert.equal(fold('Łódź'), 'lodz');
  assert.deepEqual(highlight('Łódź city', 'lodz'), [{ text: 'Łódź', match: true }, { text: ' city', match: false }]);
  assert.deepEqual(highlight('Repositories', 'repository').map((s) => s.match), [true, false]);
  assert.deepEqual(highlight('', 'x'), []);
});

test('the five requests, exactly as dspace-iplweb sends them', () => {
  const r = quickSearchRequests('Arc symplec', 7);
  assert.deepEqual(r.map((x) => x.id), ['items', 'persons', 'authorNames', 'containers', 'subjects']);
  const q = encodeURIComponent('arc (symplec OR symplec*)');
  assert.equal(r[0].path, `/api/discover/search/objects?query=${q}&dsoType=ITEM&f.entityType=Person%2Cnotequals&size=7`);
  assert.equal(r[0].fallbackPath, `/api/discover/search/objects?query=${q}&dsoType=ITEM&size=7`);
  assert.equal(r[1].path, `/api/discover/search/objects?query=${q}&dsoType=ITEM&f.entityType=Person%2Cequals&size=7`);
  assert.equal(r[2].path, '/api/discover/facets/author?prefix=Arc%20symplec&size=7');
  assert.equal(r[3].path, `/api/discover/search/objects?query=${q}&dsoType=COMMUNITY&dsoType=COLLECTION&size=7`);
  assert.equal(r[4].path, '/api/discover/facets/subject?prefix=Arc%20symplec&size=7');
});

test('scope: every request also gets scope=<uuid>; anything but a UUID is ignored', () => {
  const scope = '22222222-2222-2222-2222-222222222222';
  const r = quickSearchRequests('ab', 5, scope);
  assert.ok(r.every((x) => x.path.endsWith(`&scope=${scope}`)), 'all five');
  assert.ok(r[0].fallbackPath.endsWith(`&scope=${scope}`), 'and the fallback');
  assert.equal(r[2].path, `/api/discover/facets/author?prefix=ab&size=5&scope=${scope}`);
  assert.equal(readScope(` ${scope.toUpperCase()} `), scope);
  for (const bad of ['', 'abc', `${scope}&x=1`, '../x', null]) {
    assert.equal(readScope(bad), '');
  }
});

test('settings: defaults, environment, limits', () => {
  assert.deepEqual(quickSearchSettings({}, {}), { enabled: true, resultsPerGroup: 10, cacheMs: 30000, cacheMax: 500 });
  assert.equal(quickSearchSettings({}, { QUICK_SEARCH: '0' }).enabled, false);
  assert.equal(quickSearchSettings({ quickSearch: { enabled: false } }, {}).enabled, false);
  assert.equal(quickSearchSettings({}, { QUICK_SEARCH_PER_GROUP: '99' }).resultsPerGroup, 50);
  assert.equal(quickSearchSettings({}, { QUICK_SEARCH_PER_GROUP: 'x' }).resultsPerGroup, 10);
  assert.equal(quickSearchSettings({ quickSearch: { resultsPerGroup: 3 } }, {}).resultsPerGroup, 3);
});

test('facet values: whole value, then prefix, then word prefix, more items first', () => {
  const values = [{ label: 'Kipphut-Smith, S', count: 9 }, { label: 'Smith, A', count: 1 }, { label: 'Smith, B', count: 5 },
    { label: 'smi', count: 1 }, { label: 'Xsmith', count: 50 }];
  assert.deepEqual(rankFacetValues(values, 'Smi').map((v) => v.label), ['smi', 'Smith, B', 'Smith, A', 'Kipphut-Smith, S', 'Xsmith']);
});

const dso = (uuid, type, metadata, name) => ({
  _embedded: { indexableObject: { uuid, type, name, metadata: Object.fromEntries(Object.entries(metadata).map(([k, v]) => [k, [v].flat().map((value) => ({ value }))])) } },
});
const objects = (...list) => ({ _embedded: { searchResult: { _embedded: { objects: list }, page: { totalElements: list.length } } } });
const facet = (...values) => ({ _embedded: { values: values.map(([label, count]) => ({ label, count })) } });

test('groups: items, authors (persons first, names without duplicates), containers, subjects', () => {
  const groups = buildGroups({
    items: objects(
      dso('i1', 'item', { 'dc.title': 'On smiles', 'dc.contributor.author': ['A', 'B', 'C', 'D'], 'dc.date.issued': '2020-05-01', 'dspace.entity.type': 'Publication' }),
      dso('i2', 'item', { 'dc.title': 'A project', 'dspace.entity.type': 'Project' }),
      dso('p0', 'item', { 'dc.title': 'Leaked person', 'dspace.entity.type': 'Person' }),
    ),
    persons: objects(dso('p1', 'item', { 'person.familyName': 'Smith', 'person.givenName': 'Ann', 'person.jobTitle': 'Prof', 'dspace.entity.type': 'Person' })),
    authorNames: facet(['Smith, Ann', 3], ['Smith, Bob', 2]),
    containers: objects(dso('c1', 'community', {}, 'Smiths'), dso('c2', 'collection', { 'dc.title': 'Smith papers' })),
    subjects: undefined,
  }, 'smi', 10);
  assert.deepEqual(groups.map((g) => g.id), ['items', 'authors', 'containers']);
  const [items, authors, containers] = groups;
  assert.equal(items.results.length, 2, 'Person entities left out of items');
  assert.equal(items.results[0].href, '/entities/publication/i1');
  assert.equal(items.results[0].detail.map((s) => s.text).join(''), 'A; B; C … · 2020');
  assert.equal(items.results[0].badge, null);
  assert.deepEqual(items.results[1].badge, { entity: 'Project' });
  assert.deepEqual(authors.results.map((r) => r.label), ['Smith, Ann', 'Smith, Bob']);
  assert.equal(authors.results[0].href, '/entities/person/p1');
  assert.equal(authors.results[1].href, '/search?f.author=Smith%2C+Bob%2Cequals');
  assert.equal(authors.results[1].id, 'qs-authors-1');
  assert.deepEqual(containers.results.map((r) => r.href), ['/communities/c1', '/collections/c2']);
});

test('groups in the visitor\'s language: subjects tagged with another one left out, names of communities and collections', () => {
  const tagged = (uuid, type, titles) => ({ _embedded: { indexableObject: { uuid, type, name: titles[0][0], metadata: { 'dc.title': titles.map(([value, language]) => ({ value, language })) } } } });
  const answers = {
    containers: objects(tagged('c1', 'community', [['Wydawnictwo Akademii Pożarniczej', 'pl'], ['Fire University Press', 'en']])),
    subjects: facet(['pożary lasów', 5], ['forest fires', 4], ['pożarnictwo', 3], ['nauki o bezpieczeństwie', 2], ['pożar CFD', 1]),
    subjectFacts: {
      'pożary lasów': { language: 'pl', whole: null },
      'forest fires': { language: 'en', whole: null },
      'pożarnictwo': { language: '', whole: null },
      'nauki o bezpieczeństwie': { language: '', whole: 'Dziedzina nauk społecznych::nauki o bezpieczeństwie' },
      // 'pożar CFD': not looked up (failed): shown
    },
  };
  const pl = Object.fromEntries(buildGroups(answers, 'po', 10, '', 'pl').map((g) => [g.id, g.results]));
  assert.deepEqual(pl.containers.map((r) => r.label), ['Wydawnictwo Akademii Pożarniczej']);
  assert.deepEqual(pl.subjects.map((r) => r.label), ['pożary lasów', 'pożarnictwo', 'pożar CFD', 'nauki o bezpieczeństwie']);
  const discipline = pl.subjects.find((r) => r.label === 'nauki o bezpieczeństwie');
  assert.equal(discipline.href, `/search?f.subject=${encodeURIComponent('Dziedzina nauk społecznych::nauki o bezpieczeństwie').replace(/%20/g, '+')}%2Cequals`);
  assert.equal(discipline.detail.map((x) => x.text).join(''), 'Dziedzina nauk społecznych', 'the field under the discipline');
  const en = Object.fromEntries(buildGroups(answers, 'po', 10, '', 'en-GB').map((g) => [g.id, g.results]));
  assert.deepEqual(en.containers.map((r) => r.label), ['Fire University Press']);
  assert.deepEqual(en.subjects.map((r) => r.label), ['pożarnictwo', 'pożar CFD', 'forest fires', 'nauki o bezpieczeństwie'], 'in the order of the query ("po")');
  // without facts (an older caller): every value
  assert.equal(buildGroups({ subjects: answers.subjects }, 'po', 10).find((g) => g.id === 'subjects').results.length, 5);
});

// ---- endpoint -------------------------------------------------------------------

let dspace;
let site;

async function startSite(config = {}) {
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, ...config,
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../contrib/plugins/iplweb-quick-search/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { app, server, base: `http://127.0.0.1:${server.address().port}` };
}

const searches = () => dspace.state.requests.filter((r) => r.path.startsWith('/api/discover/'));

before(async () => {
  dspace = await fakeDSpace();
  site = await startSite();
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.requests.length = 0;
  site.app.quickSearchCache.clear();
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    if (query.getAll('dsoType').includes('COMMUNITY')) {
      return { json: objects(dso('c1', 'collection', { 'dc.title': 'Physics <b>' })) };
    }
    if (query.get('f.entityType') === 'Person,equals') {
      return { json: objects() };
    }
    return { json: objects(dso('i1', 'item', { 'dc.title': `Title for ${query.get('query')}` })) };
  });
  dspace.on('GET /api/discover/facets/author', () => ({ json: facet(['Smith, Ann', 2]) }));
  dspace.on('GET /api/discover/facets/subject', () => ({ status: 422, json: { message: 'no such facet' } }));
});

test('endpoint: five requests in parallel, an HTML fragment, then the cache', async () => {
  const r = await fetch(`${site.base}/_iplweb/quick-search?q=phy`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(r.headers.get('x-quick-search-cache'), 'miss');
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  const body = await r.text();
  assert.equal(searches().length, 5);
  assert.match(body, /<div id="qs-list" role="listbox"/);
  assert.match(body, /id="qs-g-items">Items</);
  assert.match(body, /href="\/items\/i1"><span class="qs-main"><span class="qs-title">Title for \(<mark>phy<\/mark>/);
  assert.match(body, /<mark>Phy<\/mark>sics &lt;b&gt;/, 'names are escaped');
  assert.match(body, /<span class="qs-badge">Collection<\/span>/);
  assert.match(body, /href="\/search\?f.author=Smith%2C\+Ann%2Cequals"/);
  assert.match(body, /aria-label="2 items">2</);
  assert.doesNotMatch(body, /qs-g-subjects/, 'a facet the repository does not have: no group');
  assert.match(body, /id="qs-all" href="\/search\?query=phy">/);
  assert.match(body, /data-qs-status="3 results"/);

  const again = await fetch(`${site.base}/_iplweb/quick-search?q=phy`);
  await again.text();
  assert.equal(again.headers.get('x-quick-search-cache'), 'hit');
  assert.equal(searches().length, 5, 'no REST requests for a cached query');
});

test('endpoint: identical concurrent queries run once; language of the visitor', async () => {
  const [a, b] = await Promise.all([1, 2].map(() => fetch(`${site.base}/_iplweb/quick-search?q=con`, { headers: { Cookie: 'plain_lang=pl' } })));
  const texts = await Promise.all([a.text(), b.text()]);
  assert.equal(searches().length, 5);
  assert.deepEqual([a, b].map((x) => x.headers.get('x-quick-search-cache')).sort(), ['joined', 'miss']);
  assert.match(texts[0], /Publikacje/);
  assert.match(texts[0], /Pokaż wszystkie wyniki dla „con”/);
});

test('endpoint: items fall back to the search without the entity type filter (400/422)', async () => {
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    if (query.has('f.entityType')) {
      return { status: 400, json: { message: 'unknown filter' } };
    }
    return { json: objects(dso('i9', 'item', { 'dc.title': 'Fallback' })) };
  });
  const body = await (await fetch(`${site.base}/_iplweb/quick-search?q=fall`)).text();
  assert.match(body, /<mark>Fall<\/mark>back/);
  const paths = searches().map((r) => `${r.path}?${r.query}`);
  assert.ok(paths.some((p) => p.includes('dsoType=ITEM') && !p.includes('entityType')), 'fallback request sent');
  // a missing filter is the repository's configuration: the answer is complete and cached
  const again = await fetch(`${site.base}/_iplweb/quick-search?q=fall`);
  await again.text();
  assert.equal(again.headers.get('x-quick-search-cache'), 'hit');
});

test('endpoint: a failed request leaves its group empty and the answer is not cached', async () => {
  dspace.on('GET /api/discover/facets/author', () => ({ status: 500, json: { message: 'boom' } }));
  const warn = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    const body = await (await fetch(`${site.base}/_iplweb/quick-search?q=fail`)).text();
    assert.match(body, /Title for/);
    assert.doesNotMatch(body, /Smith/);
    const again = await fetch(`${site.base}/_iplweb/quick-search?q=fail`);
    await again.text();
    assert.equal(again.headers.get('x-quick-search-cache'), 'miss');
  } finally {
    console.warn = warn;
  }
  assert.ok(warned.some((w) => w.includes('authorNames failed (HTTP 500)')));
});

test('endpoint: scope=<uuid> limits the five REST searches and the links; cached apart', async () => {
  const scope = '22222222-2222-2222-2222-222222222222';
  const r = await fetch(`${site.base}/_iplweb/quick-search?q=phy&scope=${scope}`);
  const body = await r.text();
  assert.equal(r.headers.get('x-quick-search-cache'), 'miss');
  const sent = searches();
  assert.equal(sent.length, 5);
  assert.ok(sent.every((s) => s.query.get('scope') === scope), 'every REST search has the scope');
  assert.match(body, new RegExp(`id="qs-all" href="/search\\?query=phy&amp;scope=${scope}"`));
  assert.match(body, new RegExp(`href="/search\\?f.author=Smith%2C\\+Ann%2Cequals&amp;scope=${scope}"`));

  // the same query without a scope is another search
  const plain = await fetch(`${site.base}/_iplweb/quick-search?q=phy`);
  await plain.text();
  assert.equal(plain.headers.get('x-quick-search-cache'), 'miss');
  assert.equal(searches().length, 10);
  assert.ok(searches().slice(5).every((s) => !s.query.has('scope')));

  // not a UUID: no scope at all
  dspace.state.requests.length = 0;
  site.app.quickSearchCache.clear();
  const json = await (await fetch(`${site.base}/_iplweb/quick-search?q=phy&scope=x%26y&format=json`)).json();
  assert.equal(json.scope, null);
  assert.equal(json.all, '/search?query=phy');
  assert.ok(searches().every((s) => !s.query.has('scope')));
  const scoped = await (await fetch(`${site.base}/_iplweb/quick-search?q=phy&scope=${scope}&format=json`)).json();
  assert.equal(scoped.scope, scope);
  assert.equal(scoped.all, `/search?query=phy&scope=${scope}`);
});

test('endpoint: too short or only syntax → the hint, no REST requests; nothing found', async () => {
  for (const q of ['', 'a', '**']) {
    const body = await (await fetch(`${site.base}/_iplweb/quick-search?q=${encodeURIComponent(q)}`)).text();
    assert.match(body, /Type at least 2 characters/);
  }
  assert.equal(searches().length, 0);
  dspace.on('GET /api/discover/search/objects', () => ({ json: objects() }));
  dspace.on('GET /api/discover/facets/author', () => ({ json: facet() }));
  const body = await (await fetch(`${site.base}/_iplweb/quick-search?q=${encodeURIComponent('<x>"')}`)).text();
  assert.match(body, /Nothing found for “&lt;x&gt;&quot;”/);
  assert.match(body, /href="\/search\?query=%3Cx%3E%22"/);
  assert.doesNotMatch(body, /<x>/);
});

test('endpoint: JSON, compression, query length limit', async () => {
  const r = await fetch(`${site.base}/_iplweb/quick-search?q=json&format=json`);
  const data = await r.json();
  assert.equal(data.query, 'json');
  assert.deepEqual(data.groups.map((g) => g.id), ['items', 'authors', 'containers']);
  assert.deepEqual(data.groups[2].results[0], {
    title: 'Physics <b>', titleSegments: [{ text: 'Physics <b>', match: false }], detail: '', detailSegments: [],
    badge: 'Collection', count: null, href: '/collections/c1',
  });
  assert.equal(data.all, '/search?query=json');

  dspace.on('GET /api/discover/search/objects', () => ({
    json: objects(...Array.from({ length: 10 }, (_, i) => dso(`i${i}`, 'item', { 'dc.title': `A long title number ${i} `.repeat(4) }))),
  }));
  const big = await fetch(`${site.base}/_iplweb/quick-search?q=long`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(big.headers.get('content-encoding'), 'gzip');
  assert.match(await big.text(), /title number 9/, 'fetch decompresses');

  const long = 'ab '.repeat(200);
  await (await fetch(`${site.base}/_iplweb/quick-search?q=${encodeURIComponent(long)}`)).text();
  const prefix = searches().find((s) => s.path === '/api/discover/facets/author' && s.query.get('prefix').startsWith('ab ab'));
  assert.ok(prefix.query.get('prefix').length <= 200);
});

test('endpoint: logged-in visitors search with their token, never cached', async () => {
  const login = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(login.status, 303);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  for (let i = 0; i < 2; i += 1) {
    const r = await fetch(`${site.base}/_iplweb/quick-search?q=mine`, { headers: { Cookie: cookie } });
    await r.text();
    assert.equal(r.headers.get('x-quick-search-cache'), 'private');
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
  }
  const mine = searches();
  assert.equal(mine.length, 10);
  assert.ok(mine.every((s) => s.user === ANN.uuid), 'with the visitor\'s token');
  assert.equal(site.app.quickSearchCache.size(), 0);
});

test('header: a plain form to /search with the texts the script needs', async () => {
  const page = await (await fetch(`${site.base}/no-such-page`, { headers: { Cookie: 'plain_lang=pl' } })).text();
  const form = /<form class="quick-search qs"[^>]*>[\s\S]*?<\/form>/.exec(page)[0];
  assert.match(form, /action="\/search"/);
  assert.match(form, /data-qs="\/_iplweb\/quick-search"/);
  assert.match(form, /data-qs-recent="Ostatnie wyszukiwania"/);
  assert.match(form, /<input type="search" name="query" data-quick-search placeholder="Szukaj tytułów, autorów, kolekcji…"/);
  assert.match(form, /title="Szukaj \(klawisz \/\)"/);
  assert.doesNotMatch(form, /role="combobox"/, 'combobox roles only with the script');
});

test('switched off: the core header form, no endpoint, no script', async () => {
  const off = await startSite({ quickSearch: { enabled: false } });
  try {
    const page = await (await fetch(`${off.base}/no-such-page`)).text();
    assert.match(page, /<form class="quick-search" action="\/search" role="search">/);
    assert.doesNotMatch(page, /data-qs=/);
    const r = await fetch(`${off.base}/_iplweb/quick-search?q=ab`);
    await r.text();
    assert.equal(r.status, 404);
    assert.equal(off.app.bundle().js.includes('dsIplwebQuickSearchRecent'), false);
  } finally {
    off.server.close();
  }
});

test('the browser scripts stay small: a loader in the bundle, the rest on first focus', async () => {
  const { readFileSync } = await import('node:fs');
  const { gzipSync } = await import('node:zlib');
  const loader = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs-loader.js', import.meta.url));
  const js = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs.js', import.meta.url));
  assert.ok(gzipSync(loader).length < 800, `qs-loader.js is ${gzipSync(loader).length} bytes gzipped`);
  assert.ok(gzipSync(js).length < 4200, `qs.js is ${gzipSync(js).length} bytes gzipped`);
  const bundle = site.app.bundle().js;
  assert.ok(bundle.includes('qsScript') && !bundle.includes('dsIplwebQuickSearchRecent'), 'only the loader in the bundle');
  const page = await (await fetch(`${site.base}/no-such-page`)).text();
  const src = /data-qs-script="([^"]+)"/.exec(page)[1];
  assert.match(src, /^\/_plain\/page\/iplweb-quick-search\.[\w-]+\.js$/);
  const r = await fetch(`${site.base}${src}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /dsIplwebQuickSearchRecent/);
});

test('S3: HOME_RECENT sets the recent submissions on the home page, 0 hides them', async () => {
  for (const [homeRecent, size] of [[3, '3'], [0, null], [undefined, '5']]) {
    const app = createApp({
      port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
      colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10, homeRecent,
    });
    for (const p of ['../src/layout/index.mjs', '../plugins/home/index.mjs']) {
      await app.use(new URL(p, import.meta.url).href);
    }
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      dspace.state.requests.length = 0;
      const page = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
      const recent = dspace.state.requests.find((r) => r.path === '/api/discover/search/objects');
      assert.equal(recent?.query.get('size') ?? null, size);
      assert.equal(/class="recent"/.test(page), size !== null);
    } finally {
      server.close();
    }
  }
});

test('while it searches: dspace-iplweb\'s small spinner at the end of the field, the results dimmed', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../contrib/plugins/iplweb-quick-search/qs.js', import.meta.url), 'utf8');
  assert.match(css, /\.qs-busy \.qs-spinner \{ display: block; animation: qs-spinner \.75s linear infinite; \}/);
  assert.match(css, /\.qs-spinner \{[^}]*width: 1rem; height: 1rem;[^}]*border: \.25em solid currentColor; border-right-color: transparent; border-radius: 50%;/);
  assert.match(css, /\.qs-busy \.qs-panel > \* \{ opacity: \.75; \}/);
  assert.doesNotMatch(css, /linear-gradient/, 'no shimmer over the field');
  assert.match(js, /el\('span', 'qs-spinner'\)/);
  assert.match(js, /spinner\.setAttribute\('aria-hidden', 'true'\)/);
});

test('endpoint: subjects in the visitor\'s language, each value looked up once, a cache per language', async () => {
  const SUBJECTS = { 'pożary lasów': 'pl', 'forest fires': 'en', 'pożarnictwo': null };
  dspace.on('GET /api/discover/facets/subject', () => ({ json: facet(['pożary lasów', 5], ['forest fires', 4], ['pożarnictwo', 3]) }));
  dspace.on('GET /api/discover/search/objects', (req, { query }) => {
    const f = query.get('f.subject')?.replace(/,equals$/, '');
    if (f) {
      assert.equal(query.get('projection'), 'allLanguages');
      return { json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: {
        uuid: 'i1', type: 'item', metadata: { 'dc.subject': [{ value: 'inne', language: 'pl' }, { value: f, language: SUBJECTS[f] }] },
      } } }] } } } } };
    }
    return { json: objects(dso('i1', 'item', { 'dc.title': 'Pożary' })) };
  });
  const lookups = () => dspace.state.requests.filter((r) => r.query?.get('f.subject')).length;
  const subjectsOf = (body) => [...body.matchAll(/href="\/search\?f\.subject=([^"&]*)/g)].map((m) => decodeURIComponent(m[1].replace(/\+/g, ' ')).replace(/,equals$/, ''));
  const pl = await (await fetch(`${site.base}/_iplweb/quick-search?q=po`, { headers: { Cookie: 'plain_lang=pl' } })).text();
  assert.deepEqual(subjectsOf(pl), ['pożary lasów', 'pożarnictwo']);
  assert.equal(lookups(), 3);
  const en = await fetch(`${site.base}/_iplweb/quick-search?q=po`, { headers: { Cookie: 'plain_lang=en' } });
  assert.equal(en.headers.get('x-quick-search-cache'), 'miss', 'not the Polish answer');
  assert.deepEqual(subjectsOf(await en.text()), ['pożarnictwo', 'forest fires']);
  assert.equal(lookups(), 3, 'the languages of the values are remembered');
});
