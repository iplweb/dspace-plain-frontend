// Live search (plugins/search: search.js and the fragments) against a fake
// DSpace: the fragments ?_fragment=search and ?_fragment=facet:<name> (the
// REST requests each makes, headers, the page cache, scoped searches), the
// page with full filters for visitors without JavaScript and with
// placeholders for those running it (plain_js cookie), and the search events
// (data-search-event, /_plain/search-event).

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { searchEventBody } from '../plugins/statistics/index.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '11111111-1111-1111-1111-111111111111';
const COMMUNITY = '12121212-1212-1212-1212-121212121212';

let dspace;
let site;

const since = (n) => dspace.state.requests.slice(n);
const paths = (requests) => requests.map((r) => r.path);
// the facets' values; not the year lists of a date filter (plugins/common/years.mjs:
// size 100 for the ranges, 1 for a year; shared, so cached for every visitor)
const facetCalls = (requests) => requests
  .filter((r) => r.path.startsWith('/api/discover/facets/') && !['1', '100'].includes(r.query.get('size')))
  .map((r) => r.path);
const resultCalls = (requests) => paths(requests).filter((p) => p === '/api/discover/search/objects');

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({
    json: {
      filters: [
        { filter: 'subject', hasFacets: true, type: 'text', openByDefault: true },
        { filter: 'dateIssued', hasFacets: true, type: 'date', openByDefault: false },
        { filter: 'empty', hasFacets: true, type: 'text', openByDefault: false },
      ],
      sortOptions: [{ name: 'score', sortOrder: 'DESC' }, { name: 'dc.title', sortOrder: 'ASC' }],
    },
  }));
  dspace.on('GET /api/discover/search/objects', (req, r) => ({
    json: {
      appliedFilters: r.query.getAll('f.subject').map((v) => ({
        filter: 'subject', operator: 'equals', value: v.replace(/,equals$/, ''), label: v.replace(/,equals$/, ''),
      })),
      _embedded: {
        searchResult: {
          _embedded: {
            objects: [{ _embedded: { indexableObject: { type: 'item', uuid: ITEM, name: 'A title', metadata: { 'dc.title': [{ value: 'A title' }] } } } }],
          },
          page: { number: Number(r.query.get('page') ?? 0), size: 10, totalElements: 31, totalPages: 4 },
        },
      },
    },
  }));
  const link = (v) => ({ search: { href: `${dspace.rest}/api/discover/search/objects?f.subject=${v},equals` } });
  dspace.on('GET /api/discover/facets/subject', () => ({
    json: { name: 'subject', facetType: 'text', _embedded: { values: [{ label: 'physics', count: 12, _links: link('physics') }, { label: 'chemistry', count: 3, _links: link('chemistry') }] } },
  }));
  dspace.on('GET /api/discover/facets/dateIssued', () => ({
    json: { name: 'dateIssued', facetType: 'date', _embedded: { values: [{ label: '2000 - 2009', count: 5, _links: { search: { href: `${dspace.rest}/api/discover/search/objects?f.dateIssued=[2000 TO 2009],equals` } } }] } },
  }));
  dspace.on('GET /api/discover/facets/empty', () => ({ json: { name: 'empty', _embedded: { values: [] } } }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({
    json: { uuid: COMMUNITY, type: 'community', name: 'Theses', metadata: { 'dc.title': [{ value: 'Theses' }] } },
  }));
  dspace.on('POST /api/statistics/searchevents', () => ({ status: 201, json: {} }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs',
    '../plugins/communities/index.mjs', '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}`, app };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const JS = 'plain_js=1';
const get = (path, headers = {}) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { 'Accept-Language': 'en', ...headers } });
const fragment = (path, name, headers = {}) => get(`${path}${path.includes('?') ? '&' : '?'}_fragment=${encodeURIComponent(name)}`, { 'X-Plain-Fragment': name, ...headers });

test('live search: without JavaScript the page has the filters filled in; with it, placeholders and no facet requests', async () => {
  site.app.pageCache.clear?.();
  let n = dspace.state.requests.length;
  const plainPage = await (await get('/search?query=a1')).text();
  assert.equal(facetCalls(since(n)).length, 3, 'one request per filter, as before');
  assert.match(plainPage, /<details class="facet" data-facet="subject"[^>]* open><summary>/);
  assert.match(plainPage, /physics/);
  assert.doesNotMatch(plainPage, /data-live-facet=/);
  assert.doesNotMatch(plainPage, /data-facet="empty"/, 'a filter without values is not shown');

  n = dspace.state.requests.length;
  const res = await get('/search?query=a1', { Cookie: JS });
  const jsPage = await res.text();
  assert.equal(res.headers.get('x-cache'), 'miss', 'cached apart from the page without placeholders');
  assert.equal(facetCalls(since(n)).length, 0);
  assert.equal(resultCalls(since(n)).length, 1);
  assert.match(jsPage, /<html/);
  assert.match(jsPage, /data-live-search="\/search" data-live-facets="subject dateIssued empty"/);
  // the headings in Angular's order, open as they will be (openByDefault), Angular's loading text
  const placeholders = [...jsPage.matchAll(/<details class="facet" data-facet="(\w+)" data-live-facet="\w+" aria-busy="true"( open)?><summary>/g)]
    .map((m) => [m[1], Boolean(m[2])]);
  assert.deepEqual(placeholders, [['subject', true], ['dateIssued', false], ['empty', false]]);
  // Angular's ds-loading in each placeholder: the message in a label, then the ten dots
  const loader = '<div class="loader" aria-hidden="true">' + Array.from({ length: 10 }, (_, i) => `<span class="l-${i + 1}"></span>`).join('') + '</div>';
  assert.ok(jsPage.includes(`<div class="ds-loading facet-loading"><label class="form-label" aria-live="polite">Loading...</label>${loader}</div></details>`));
  assert.equal(jsPage.split('class="ds-loading facet-loading"').length - 1, 3);
  // and, hidden until the script waits for new results, where the results go: "Loading search results..."
  assert.ok(jsPage.includes(`<div class="ds-loading live-loading" hidden><label class="form-label" aria-live="polite">Loading search results...</label>${loader}</div>`));
  assert.doesNotMatch(jsPage, /loading-dots/);
  // the dots' animation is Angular's: 2 s, its cubic-bezier, .l-1 1 s down to .l-10 0 s; black, the text
  // colour in the dark scheme; still with prefers-reduced-motion
  const css = /<style>([\s\S]*?)<\/style>/.exec(jsPage)[1];
  assert.match(css, /\.ds-loading \.loader span \{[^}]*width: 4px; height: 4px; margin: 12px 2px; background: #000;[^}]*animation: ds-loader 2s infinite both cubic-bezier\(\.030, \.615, \.995, \.415\)/);
  assert.match(css, /\.ds-loading \.l-1 \{ animation-delay: 1s; \}/);
  assert.match(css, /\.ds-loading \.l-9 \{ animation-delay: \.1s; \}/);
  assert.match(css, /@keyframes ds-loader \{ 0% \{ transform: translateX\(-30px\); opacity: 0; \} 25% \{ opacity: 1; \} 50% \{ transform: translateX\(30px\); opacity: 0; \} 100% \{ opacity: 0; \} \}/);
  assert.match(css, /:root\[data-scheme="dark"\] \.ds-loading \.loader span \{ background: var\(--text, #fff\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ds-loading \.loader span \{ animation: none;/);
  assert.match(jsPage, /A title/, 'the results are on the page');
  // the live search is a page script of search pages, not part of every page's bundle
  const script = site.app.pageFileUrl('js', 'live-search');
  assert.ok(jsPage.includes(`<script src="${script}" defer></script>`));
  assert.ok(plainPage.includes(`<script src="${script}" defer></script>`));

  // each variant is served from the cache now
  assert.equal((await get('/search?query=a1', { Cookie: JS })).headers.get('x-cache'), 'hit');
  const again = await get('/search?query=a1');
  assert.equal(again.headers.get('x-cache'), 'hit');
  assert.match(await again.text(), /physics/);
});

test('live search: the results fragment: no layout, no facet requests, its own headers and cache entry', async () => {
  const n = dspace.state.requests.length;
  const res = await fragment('/search?query=frag&f.subject=physics%2Cequals&page=2', 'search');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-plain-fragment'), 'search');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.match(res.headers.get('vary'), /Cookie/);
  assert.match(res.headers.get('vary'), /X-Plain-Fragment/);
  const body = await res.text();
  assert.doesNotMatch(body, /<html|<header|<footer|<main/);
  assert.equal(res.headers.get('x-plain-scripts'), site.app.pageFileUrl('js', 'live-search'), 'page scripts the part needs');
  assert.match(body, /^<div class="search-view" data-instant-region="search" data-live-search="\/search"/);
  assert.equal(facetCalls(since(n)).length, 0);
  assert.equal(resultCalls(since(n)).length, 1);
  assert.match(body, /data-live-facet="subject"/);
  assert.match(body, /class="chip"/, 'the applied filters');
  assert.match(body, /class="pagination"/);
  // links rendered from the address do not carry the fragment parameter
  assert.doesNotMatch(body, /_fragment/);
  assert.match(body, /href="\/search\?query=frag&amp;f.subject=physics%2Cequals&amp;page=3"/);
  // the same fragment again: from the page cache (anonymous)
  const cached = await fragment('/search?query=frag&f.subject=physics%2Cequals&page=2', 'search');
  assert.equal(cached.headers.get('x-cache'), 'hit');
  assert.equal(cached.headers.get('x-plain-fragment'), 'search');
  // the page itself is another entry
  const page = await get('/search?query=frag&f.subject=physics%2Cequals&page=2', { Cookie: JS });
  assert.equal(page.headers.get('x-cache'), 'miss');
  assert.match(await page.text(), /<html/);
});

test('live search: a facet fragment makes exactly one REST request and is the filter alone', async () => {
  let n = dspace.state.requests.length;
  const res = await fragment('/search?query=f1&f.subject=physics%2Cequals', 'facet:subject');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-plain-fragment'), 'facet:subject');
  const body = await res.text();
  assert.deepEqual(facetCalls(since(n)), ['/api/discover/facets/subject']);
  assert.equal(resultCalls(since(n)).length, 0);
  const call = since(n).find((r) => r.path === '/api/discover/facets/subject');
  assert.equal(call.query.get('query'), 'f1');
  assert.deepEqual(call.query.getAll('f.subject'), ['physics,equals']);
  assert.match(body, /^<details class="facet" data-facet="subject" data-applied open><summary>/);
  assert.match(body, /physics/);
  assert.doesNotMatch(body, /<html|data-live-facet/);

  // a date filter keeps its range form; "Show more" asks for more values
  n = dspace.state.requests.length;
  const date = await (await fragment('/search?more=dateIssued&more.dateIssued=5', 'facet:dateIssued')).text();
  assert.match(date, /class="facet-range"/);
  assert.equal(since(n).find((r) => r.path === '/api/discover/facets/dateIssued').query.get('size'), '11');

  // no values: an empty answer (the filter goes); an unknown filter: 404
  const empty = await fragment('/search?query=f1', 'facet:empty');
  assert.equal(empty.status, 200);
  assert.equal(await empty.text(), '');
  assert.equal((await fragment('/search?query=f1', 'facet:nope')).status, 404);
});

test('live search: scripts off after the cookie was set: a <noscript> link forgets it', async () => {
  const page = await (await get('/search?query=ns', { Cookie: JS })).text();
  assert.match(page, /<noscript><p><a href="\/_plain\/nojs\?next=%2Fsearch%3Fquery%3Dns" rel="nofollow">Show the filters<\/a>/);
  const res = await get('/_plain/nojs?next=%2Fsearch%3Fquery%3Dns', { Cookie: JS });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/search?query=ns');
  assert.match(res.headers.get('set-cookie'), /^plain_js=; Path=\/; Max-Age=0/);
  assert.equal((await get('/_plain/nojs?next=%2F%2Fevil.example')).headers.get('location'), '/');
});

test('live search: a fragment is never a page: without the header the address without it', async () => {
  const res = await get('/search?query=x&_fragment=search');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/search?query=x');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('live search: scoped searches (community search tab, a configuration) have their fragments', async () => {
  let n = dspace.state.requests.length;
  const res = await fragment(`/communities/${COMMUNITY}?query=s`, 'search');
  assert.equal(res.headers.get('x-plain-fragment'), 'search');
  const body = await res.text();
  assert.match(body, new RegExp(`data-live-search="/communities/${COMMUNITY}"`));
  assert.doesNotMatch(body, /<html|dso-head/);
  const results = since(n).find((r) => r.path === '/api/discover/search/objects');
  assert.equal(results.query.get('scope'), COMMUNITY);
  assert.equal(facetCalls(since(n)).length, 0);

  n = dspace.state.requests.length;
  const facet = await fragment(`/communities/${COMMUNITY}?query=s`, 'facet:subject');
  assert.match(await facet.text(), /^<details class="facet" data-facet="subject"/);
  assert.equal(since(n).find((r) => r.path === '/api/discover/facets/subject').query.get('scope'), COMMUNITY);

  // the community page for a visitor running JavaScript: placeholders
  const page = await (await get(`/communities/${COMMUNITY}`, { Cookie: JS })).text();
  assert.match(page, /data-live-facet="subject"/);
  assert.match(page, /dso-head/);

  const configured = await (await fragment('/search/publications?view=grid', 'facet:subject')).text();
  assert.match(configured, /^<details class="facet" data-facet="subject"/);
  assert.match(configured, /f.subject=physics%2Cequals/);
  const n2 = dspace.state.requests.length;
  await fragment('/search/publications', 'search');
  assert.equal(since(n2).find((r) => r.path === '/api/discover/search/objects').query.get('configuration'), 'publications');
});

test('live search: /search carries Angular\'s search event; other searches do not', async () => {
  const page = await (await get('/search?query=ev&f.subject=physics%2Cequals&page=2&sort=dc.title,ASC')).text();
  const attr = /data-search-event="([^"]*)"/.exec(page)[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
  assert.deepEqual(JSON.parse(attr), {
    page: { size: 10, totalElements: 31, totalPages: 4, number: 2 },
    sort: { by: 'dc.title', order: 'asc' },
    configuration: 'default',
    query: 'ev',
    appliedFilters: [{ filter: 'subject', operator: 'equals', value: 'physics', label: 'physics' }],
  });
  const frag = await (await fragment('/search?query=ev', 'search')).text();
  assert.match(frag, /data-search-event=/, 'every live search shows (and posts) its own event');
  assert.doesNotMatch(await (await fragment('/search?query=ev', 'facet:subject')).text(), /data-search-event/);
  assert.doesNotMatch(await (await get('/search/publications')).text(), /data-search-event/);
  assert.doesNotMatch(await (await get(`/communities/${COMMUNITY}`)).text(), /data-search-event/);
});

test('live search: /_plain/search-event forwards only Angular\'s fields to DSpace', async () => {
  const n = dspace.state.requests.length;
  const event = {
    query: 'q', page: { size: 10, totalElements: 31, totalPages: 4, number: 1 }, sort: { by: 'score', order: 'desc' },
    configuration: 'default', scope: COMMUNITY, clickedObject: ITEM, extra: 'dropped',
    appliedFilters: [{ filter: 'subject', operator: 'equals', value: 'physics', label: 'physics', more: 1 }],
  };
  const res = await fetch(`${site.base}/_plain/search-event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) });
  assert.equal(res.status, 204);
  const posted = since(n).filter((r) => r.path === '/api/statistics/searchevents');
  assert.equal(posted.length, 1);
  const body = JSON.parse(posted[0].text);
  assert.deepEqual(body, {
    page: event.page, sort: event.sort, query: 'q', configuration: 'default', scope: COMMUNITY, clickedObject: ITEM,
    appliedFilters: [{ filter: 'subject', operator: 'equals', value: 'physics', label: 'physics' }],
  });
  assert.ok(posted[0].csrfOk);
  const bad = await fetch(`${site.base}/_plain/search-event`, { method: 'POST', body: '{"page":1}' });
  assert.equal(bad.status, 400);
  assert.equal(searchEventBody({ page: {}, sort: {}, clickedObject: 'x' }), null);
});
