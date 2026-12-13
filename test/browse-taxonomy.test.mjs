// Hierarchical browse (plugins/browse/taxonomy.mjs) against a fake DSpace:
// dspace-angular 10.1's ds-browse-by-taxonomy + ds-vocabulary-treeview, with
// the tree state in the URL. Checks the REST calls (as Angular makes them),
// nested expanded nodes, "Load more", selections kept while expanding, the
// "Browse" button's /search URL (also scoped in a community tab), and the
// tree search with the ancestors of the hits.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { delimiterOf, forgetUsedNodes, usedNodes } from '../plugins/browse/used.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const V = 'srsc';
const COMMUNITY = '22222222-2222-2222-2222-222222222222';

// The vocabulary: A (25 children: two pages of 20), B > B1 > B1a, C, D, E
// (leaves); the top level is served two per page to have a root "Load more".
const entries = new Map();
function add(id, display, parent = null) {
  const value = parent ? `${entries.get(parent).value}::${display}` : display;
  entries.set(id, { id, display, value, parent, children: [] });
  if (parent) {
    entries.get(parent).children.push(id);
  }
}
for (const [id, display] of [['A', 'Alpha'], ['B', 'Beta'], ['C', 'Gamma'], ['D', 'Delta'], ['E', 'Epsilon']]) {
  add(id, display);
}
for (let i = 1; i <= 25; i += 1) {
  add(`A${String(i).padStart(2, '0')}`, `Alpha child ${i}`, 'A');
}
add('B1', 'Beta one', 'B');
add('B1a', 'Beta one a', 'B1');

// vocabulary.plugin.srsc.hierarchy.store = false: every node's value is its label
let plainValues = false;

function detail(id) {
  const e = entries.get(id);
  return {
    id: `${V}:${id}`, display: e.display, value: plainValues ? e.display : e.value, selectable: true, type: 'vocabularyEntryDetail',
    otherInformation: { id, hasChildren: String(e.children.length > 0), note: `note ${id}`, ...(e.parent ? { parent: entries.get(e.parent).value } : {}) },
  };
}

function paged(ids, query, name, defaultSize) {
  const size = Number(query.get('size') ?? defaultSize);
  const number = Number(query.get('page') ?? 0);
  return {
    _embedded: { [name]: ids.slice(number * size, (number + 1) * size).map(detail) },
    page: { number, size, totalElements: ids.length, totalPages: Math.ceil(ids.length / size) },
  };
}

// The subject values of the items (one array per item) for the discovery
// facet, or null: the facet is not configured (404), the whole tree is shown.
let items = null;

/**
 * DSpace's hierarchical facet: without a prefix the top level of every value
 * (<facet>_tax_0_filter); with one the whole values that have a word start
 * (lowercase) beginning with it (<facet>_prefix). Sorted by count, paged.
 */
function facetAnswer(query) {
  const prefix = query.get('prefix');
  const counts = new Map();
  for (const values of items) {
    const seen = new Set();
    for (const v of values) {
      if (prefix === null) {
        seen.add(v.split('::')[0]);
      } else if ([...v.matchAll(/\b\w/gu)].some((m) => v.slice(m.index).toLowerCase().startsWith(prefix))) {
        seen.add(v);
      }
    }
    for (const v of seen) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  const all = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const size = Number(query.get('size') ?? 20);
  const number = Number(query.get('page') ?? 0);
  const values = all.slice(number * size, (number + 1) * size).map(([label, count]) => ({ label, count, type: 'discover' }));
  return {
    name: 'subject', facetType: 'hierarchical', page: { number, size }, _embedded: { values },
    _links: (number + 1) * size < all.length ? { next: { href: 'next' } } : {},
  };
}

let dspace;
let site;

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/browses', () => ({
    json: { _embedded: { browses: [{ id: V, browseType: 'hierarchicalBrowse', facetType: 'subject', vocabulary: V, metadata: ['dc.subject'] }] } },
  }));
  dspace.on('GET /api/discover/facets/subject', (req, { query }) => (items ? { json: facetAnswer(query) } : { status: 404, json: {} }));
  dspace.on(`GET /api/discover/browses/${V}`, () => ({ json: { id: V, browseType: 'hierarchicalBrowse', facetType: 'subject', vocabulary: V } }));
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({ json: { uuid: COMMUNITY, id: COMMUNITY, type: 'community', name: 'Comm', metadata: { 'dc.title': [{ value: 'Comm' }] } } }));
  dspace.on(`GET /api/submission/vocabularies/${V}`, () => ({ json: { id: V, name: V, hierarchical: true, preloadLevel: 1 } }));
  dspace.on(`GET /api/submission/vocabularies/${V}/entries`, (req, { query }) => {
    const filter = query.get('filter').toLowerCase();
    const ids = [...entries.keys()].filter((id) => entries.get(id).display.toLowerCase().includes(filter));
    const out = paged(ids, query, 'entries', 20);
    // vocabulary entries (not details): prefixed id in otherInformation, no selectable
    out._embedded.entries = out._embedded.entries.map((d) => ({
      display: d.display, value: d.value, type: 'vocabularyEntry', otherInformation: { ...d.otherInformation, id: d.id },
    }));
    return { json: out };
  });
  dspace.on('GET /api/submission/vocabularyEntryDetails/*', (req, { path, query }) => {
    const rest = path.slice('/api/submission/vocabularyEntryDetails/'.length);
    if (rest === 'search/top') {
      return { json: paged([...entries.keys()].filter((id) => !entries.get(id).parent), query, 'vocabularyEntryDetails', 2) };
    }
    const [full, sub] = rest.split('/');
    const id = decodeURIComponent(full).replace(`${V}:`, '');
    if (!entries.has(id)) {
      return { status: 404, json: {} };
    }
    if (sub === 'children') {
      return { json: paged(entries.get(id).children, query, 'children', 20) };
    }
    if (sub === 'parent') {
      const parent = entries.get(id).parent;
      return parent ? { json: detail(parent) } : { status: 204 };
    }
    return { json: detail(id) };
  });
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/browse/index.mjs', '../plugins/communities/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.requests.length = 0;
  items = null;
  plainValues = false;
});

const get = (path) => fetch(`${site.base}${path}`, { headers: { 'Accept-Language': 'en' }, redirect: 'manual' });
async function page(path) {
  const res = await get(path);
  assert.equal(res.status, 200, path);
  return res.text();
}
/** REST calls to the vocabulary endpoints, as path?query. */
const vocabularyCalls = () => dspace.state.requests
  .filter((r) => r.path.startsWith('/api/submission/'))
  .map((r) => `${r.path}${r.query.size ? `?${r.query}` : ''}`);
/** The tree as "level:display" lines, in document order. */
const treeLines = (body) => [...body.matchAll(/aria-level="(\d)"[\s\S]*?<span>([^<]*)<\/span>/g)].map(([, l, d]) => `${l}:${d}`);
const form = (body) => body.slice(body.indexOf('<form class="taxonomy"'), body.indexOf('</form>', body.indexOf('<form class="taxonomy"')));

test('the initial tree: heading, description, search group, top level with Load more, Browse button', async () => {
  const body = await page(`/browse/${V}`);
  assert.deepEqual(vocabularyCalls(), [
    `/api/submission/vocabularies/${V}`,
    `/api/submission/vocabularyEntryDetails/search/top?vocabulary=${V}`,
  ]);
  assert.match(body, /<h1>Browsing by Subject Category<\/h1>/);
  assert.match(body, /<li aria-current="page">Browse by Subject Category<\/li>/);
  assert.match(body, /<div class="alert alert-info" role="alert">Select a subject to add as search filter<\/div>/);
  const f = form(body);
  assert.match(f, /<input type="text" name="q" value="" aria-label="Filter results by typing the first few letters"/);
  assert.match(f, /<button type="submit" name="do" value="search" class="button secondary disabled" aria-label="Search" aria-disabled="true">Search<\/button>/);
  assert.match(f, /<a class="button secondary reset" href="\/browse\/srsc" role="button" aria-label="Reset">Reset<\/a>/);
  assert.match(f, /<button type="button" class="button secondary disabled" aria-label="Add" aria-disabled="true">Add<\/button>/);
  assert.deepEqual(treeLines(f), ['1:Alpha', '1:Beta']);
  assert.match(f, /<button type="submit" name="do" value="more:\*" class="button secondary small" aria-label="Load more">Load more\.\.\.<\/button>/);
  assert.match(f, /value="toggle:A" class="tree-toggle" aria-label="toggle Alpha" aria-expanded="false"/);
  assert.match(f, /<label title="note A"><input type="checkbox" name="f.subject" value="Alpha,equals"><span>Alpha<\/span><\/label>/);
  assert.match(f, /<button type="submit" name="do" value="browse" class="button taxonomy-browse">Browse<\/button>/);
});

test('expanded nodes render their children nested in place; children pages as Angular asks for them', async () => {
  const body = await page(`/browse/${V}?expand=A&expand=B&expand=B1&more=*&more=*`);
  assert.deepEqual(vocabularyCalls(), [
    `/api/submission/vocabularies/${V}`,
    `/api/submission/vocabularyEntryDetails/search/top?vocabulary=${V}`,
    `/api/submission/vocabularyEntryDetails/search/top?page=1&size=2&vocabulary=${V}`,
    `/api/submission/vocabularyEntryDetails/search/top?page=2&size=2&vocabulary=${V}`,
    `/api/submission/vocabularyEntryDetails/${V}:A/children`,
    `/api/submission/vocabularyEntryDetails/${V}:B/children`,
    `/api/submission/vocabularyEntryDetails/${V}:B1/children`,
  ]);
  const lines = treeLines(form(body));
  assert.deepEqual(lines.slice(0, 2), ['1:Alpha', '2:Alpha child 1']);
  assert.equal(lines.filter((l) => l.startsWith('2:Alpha child')).length, 20);
  assert.deepEqual(lines.slice(21), ['1:Beta', '2:Beta one', '3:Beta one a', '1:Gamma', '1:Delta', '1:Epsilon']);
  // the leaf has an invisible chevron and no toggle button; no more top pages
  assert.match(body, /<span class="tree-toggle" aria-hidden="true"><i class="tree-chevron" aria-hidden="true"><\/i><\/span><label title="note B1a">/);
  assert.match(body, /value="toggle:B1" class="tree-toggle" aria-label="toggle Beta one" aria-expanded="true"><i class="tree-chevron open"/);
  assert.doesNotMatch(body, /value="more:\*"/);
  // Alpha has 25 children: a "Load more" inside its group
  assert.match(body, /<li class="tree-load-more"><button type="submit" name="do" value="more:A"/);
});

test('Load more of a node fetches the next page of its children', async () => {
  const body = await page(`/browse/${V}?expand=A&more=A`);
  assert.ok(vocabularyCalls().includes(`/api/submission/vocabularyEntryDetails/${V}:A/children?page=1&size=20`));
  assert.equal(treeLines(form(body)).filter((l) => l.startsWith('2:Alpha child')).length, 25);
  assert.doesNotMatch(body, /value="more:A"/);
});

test('a node toggle redirects to the new state and keeps the selections of the form', async () => {
  let res = await get(`/browse/${V}?f.subject=Alpha%2Cequals&expand=A&do=toggle%3AB`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `/browse/${V}?f.subject=Alpha,equals&expand=A&expand=B`);
  res = await get(`/browse/${V}?f.subject=Alpha%2Cequals&expand=A&expand=B&do=toggle%3AA`);
  assert.equal(res.headers.get('location'), `/browse/${V}?f.subject=Alpha,equals&expand=B`);
  res = await get(`/browse/${V}?expand=A&do=more%3AA`);
  assert.equal(res.headers.get('location'), `/browse/${V}?expand=A&more=A`);

  const body = await page(`/browse/${V}?f.subject=Alpha%2Cequals&f.subject=Beta%3A%3ABeta+one%2Cequals&expand=A`);
  const f = form(body);
  // a shown selection is a checked box (text-success), one under a collapsed node a hidden field
  assert.match(f, /<label class="selected" title="note A"><input type="checkbox" name="f.subject" value="Alpha,equals" checked>/);
  assert.match(f, /<input type="hidden" name="f.subject" value="Beta::Beta one,equals">/);
  assert.doesNotMatch(f, /type="hidden" name="f.subject" value="Alpha,equals"/);
  assert.match(f, /<input type="hidden" name="expand" value="A">/);
  // Reset drops the selections and the search, keeps the expanded nodes
  assert.match(f, /<a class="button secondary reset" href="\/browse\/srsc\?expand=A"/);
});

test('the Browse button goes to /search with the selections as f.<facetType>=<value>,equals', async () => {
  let res = await get(`/browse/${V}?f.subject=Alpha%2Cequals&f.subject=Alpha%3A%3AAlpha+child+1%2Cequals&expand=A&q=&do=browse`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/search?f.subject=Alpha,equals&f.subject=Alpha::Alpha%20child%201,equals');
  res = await get(`/browse/${V}?do=browse`);
  assert.equal(res.headers.get('location'), '/search');
  // ?scope= of the browse page is kept (Angular: queryParamsHandling "merge")
  res = await get(`/browse/${V}?scope=${COMMUNITY}&f.subject=Alpha%2Cequals&do=browse`);
  assert.equal(res.headers.get('location'), `/search?f.subject=Alpha,equals&scope=${COMMUNITY}`);
  res = await get(`/browse/${V}?scope=${COMMUNITY}&do=toggle%3AA`);
  assert.equal(res.headers.get('location'), `/browse/${V}?scope=${COMMUNITY}&expand=A`);
});

test('community browse tab: no heading, the Browse button searches in the community', async () => {
  const body = await page(`/communities/${COMMUNITY}/browse/${V}`);
  assert.doesNotMatch(body, /Browsing by Subject Category<\/h2>/);
  assert.match(body, new RegExp(`<form class="taxonomy" action="/communities/${COMMUNITY}/browse/${V}" method="get">`));
  assert.doesNotMatch(form(body), /name="scope"/);
  let res = await get(`/communities/${COMMUNITY}/browse/${V}?f.subject=Alpha%2Cequals&do=browse`);
  assert.equal(res.headers.get('location'), `/search?f.subject=Alpha,equals&scope=${COMMUNITY}`);
  res = await get(`/communities/${COMMUNITY}/browse/${V}?do=toggle%3AB`);
  assert.equal(res.headers.get('location'), `/communities/${COMMUNITY}/browse/${V}?expand=B`);
});

test('tree search: the hits with their ancestors, expanded on the way; pages of hits; no result', async () => {
  let res = await get(`/browse/${V}?expand=B&q=beta+one&qexpand=X&qpage=3&do=search`);
  assert.equal(res.headers.get('location'), `/browse/${V}?expand=B&q=beta%20one`);

  const body = await page(`/browse/${V}?expand=B&q=beta+one`);
  const calls = vocabularyCalls();
  assert.equal(calls[1], `/api/submission/vocabularies/${V}/entries?page=0&size=20&filter=beta+one&exact=false`);
  assert.deepEqual(calls.slice(2).sort(), [
    `/api/submission/vocabularyEntryDetails/${V}:B1`,
    `/api/submission/vocabularyEntryDetails/${V}:B1/parent`,
    `/api/submission/vocabularyEntryDetails/${V}:B1a`,
    `/api/submission/vocabularyEntryDetails/${V}:B1a/parent`,
  ]);
  const f = form(body);
  assert.deepEqual(treeLines(f), ['1:Beta', '2:Beta one', '3:Beta one a']);
  assert.match(f, /value="toggle:B" class="tree-toggle" aria-label="toggle Beta" aria-expanded="true"/);
  assert.match(f, /<button type="submit" name="do" value="search" class="button secondary" aria-label="Search">Search<\/button>/);
  // the browse state is kept for Reset
  assert.match(f, /<input type="hidden" name="expand" value="B">/);
  assert.match(f, /<a class="button secondary reset" href="\/browse\/srsc\?expand=B"/);

  // toggling a node of the search tree collapses it (qexpand), the browse state stays
  res = await get(`/browse/${V}?expand=B&q=beta+one&do=toggle%3AB1`);
  assert.equal(res.headers.get('location'), `/browse/${V}?expand=B&q=beta%20one&qexpand=B1`);
  assert.deepEqual(treeLines(form(await page(`/browse/${V}?expand=B&q=beta+one&qexpand=B1`))), ['1:Beta', '2:Beta one']);

  // 25 hits for "alpha child": two pages of 20
  const first = form(await page(`/browse/${V}?q=alpha+child`));
  assert.match(first, /<div class="tree-pages"><button type="submit" name="do" value="page:2" class="button secondary">Show next results<\/button><\/div>/);
  dspace.state.requests.length = 0;
  const second = form(await page(`/browse/${V}?q=alpha+child&qpage=2`));
  assert.ok(vocabularyCalls().includes(`/api/submission/vocabularies/${V}/entries?page=1&size=20&filter=alpha+child&exact=false`));
  assert.match(second, /value="page:1" class="button secondary">Show previous results<\/button><\/div>/);
  assert.equal(treeLines(second).filter((l) => l.startsWith('2:')).length, 5);
  assert.match(second, /<input type="hidden" name="qpage" value="2">/);

  const none = form(await page(`/browse/${V}?q=zzz`));
  assert.match(none, /<h2 class="no-result">There were no items to show<\/h2>/);
  assert.deepEqual(treeLines(none), []);
});

/** The requests to the subject facet, as path?query. */
const facetCalls = () => dspace.state.requests
  .filter((r) => r.path.startsWith('/api/discover/facets/'))
  .map((r) => `${r.path}?${r.query}`);
/** "display count" of every node shown, in document order (count "-" when none is shown). */
const counted = (body) => [...body.matchAll(/<span>([^<]*)<\/span><\/label>(?:<span class="count">(\d+)<\/span>)?/g)]
  .map(([, d, c]) => `${d} ${c ?? '-'}`);
const menuLink = new RegExp(`<a href="/browse/${V}">`);

test('empty repository: no menu entry, the page says there is nothing to browse; one facet request', async () => {
  items = [];
  const body = await page(`/browse/${V}`);
  assert.doesNotMatch(body, menuLink);
  assert.match(body, /<h1>Browsing by Subject Category<\/h1>/);
  assert.match(body, /<p class="empty taxonomy-empty">Nothing to browse yet: no item has a category of this vocabulary\.<\/p>/);
  assert.doesNotMatch(body, /<form class="taxonomy"/);
  assert.deepEqual([...new Set(facetCalls())], ['/api/discover/facets/subject?size=1']);
  assert.deepEqual(vocabularyCalls(), [`/api/submission/vocabularies/${V}`]);
  const pl = await (await fetch(`${site.base}/browse/${V}`, { headers: { 'Accept-Language': 'pl' } })).text();
  assert.match(pl, /Na razie nie ma czego przeglądać: żadna pozycja nie ma kategorii z tego słownika\./);
  // the facet not configured: the menu entry and the whole tree, as before
  items = null;
  const before = await page(`/browse/${V}`);
  assert.match(before, menuLink);
  assert.deepEqual(treeLines(form(before)), ['1:Alpha', '1:Beta']);
});

test('only the used nodes and their ancestors, with counts where no used node is below; children read whole', async () => {
  items = [
    ['Beta::Beta one::Beta one a'],
    ['Beta::Beta one::Beta one a', 'Alpha::Alpha child 22'],
    ['Delta', 'a free keyword'],
    ['beta::beta one'], // another value (other case): not a node
  ];
  let body = await page(`/browse/${V}`);
  assert.match(body, menuLink);
  // the top level read whole (three pages of two): Gamma and Epsilon are not used
  let f = form(body);
  assert.deepEqual(treeLines(f), ['1:Alpha', '1:Beta', '1:Delta']);
  assert.deepEqual(counted(f), ['Alpha -', 'Beta -', 'Delta 1']);
  assert.doesNotMatch(f, /value="more:\*"/);
  assert.match(f, /value="toggle:A" class="tree-toggle" aria-label="toggle Alpha" aria-expanded="false"/);
  assert.match(f, /<span class="tree-toggle" aria-hidden="true"><i class="tree-chevron" aria-hidden="true"><\/i><\/span><label title="note D">/);
  // one prefix request per top node (the first word start, lowercase)
  const calls = facetCalls();
  for (const top of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
    assert.ok(calls.includes(`/api/discover/facets/subject?page=0&size=100&prefix=${top}`), top);
  }

  // Alpha's used child is on the second page of its children: both are read, no Load more
  body = await page(`/browse/${V}?expand=A`);
  assert.ok(vocabularyCalls().includes(`/api/submission/vocabularyEntryDetails/${V}:A/children?page=1&size=20`));
  f = form(body);
  assert.deepEqual(treeLines(f), ['1:Alpha', '2:Alpha child 22', '1:Beta', '1:Delta']);
  assert.deepEqual(counted(f).slice(0, 2), ['Alpha -', 'Alpha child 22 1']);
  assert.doesNotMatch(f, /value="more:A"/);

  f = form(await page(`/browse/${V}?expand=B&expand=B1`));
  assert.deepEqual(treeLines(f), ['1:Alpha', '1:Beta', '2:Beta one', '3:Beta one a', '1:Delta']);
  assert.deepEqual(counted(f), ['Alpha -', 'Beta -', 'Beta one -', 'Beta one a 2', 'Delta 1']);

  // tree search: only the used hits (Alpha child 2, 20…25 match), under their ancestors
  f = form(await page(`/browse/${V}?q=child+2`));
  assert.deepEqual(treeLines(f), ['1:Alpha', '2:Alpha child 22']);
  assert.match(form(await page(`/browse/${V}?q=gamma`)), /<h2 class="no-result">There were no items to show<\/h2>/);
});

test('plain values (hierarchy.store = false): the used values found in the walked vocabulary', async () => {
  plainValues = true;
  items = [['Beta one a'], ['Delta', 'Beta one a'], ['Alpha']];
  const f = form(await page(`/browse/${V}?expand=B&expand=B1`));
  assert.deepEqual(treeLines(f), ['1:Alpha', '1:Beta', '2:Beta one', '3:Beta one a', '1:Delta']);
  assert.deepEqual(counted(f), ['Alpha 1', 'Beta -', 'Beta one -', 'Beta one a 2', 'Delta 1']);
  // the whole facet (no prefix), the children of every node to know the ancestors
  assert.ok(facetCalls().includes('/api/discover/facets/subject?page=0&size=100'));
  assert.ok(vocabularyCalls().includes(`/api/submission/vocabularyEntryDetails/${V}:A/children?page=1&size=20`));
  // Alpha has children, but none is used: no toggle
  assert.match(f, /<span class="tree-toggle" aria-hidden="true"><i class="tree-chevron" aria-hidden="true"><\/i><\/span><label title="note A">/);
});

test('community browse tab: the used nodes of that community (scope); the menu asks without it', async () => {
  items = [['Delta']];
  const body = await page(`/communities/${COMMUNITY}/browse/${V}`);
  assert.deepEqual(treeLines(form(body)), ['1:Delta']);
  const calls = facetCalls();
  assert.ok(calls.includes(`/api/discover/facets/subject?size=1&scope=${COMMUNITY}`));
  assert.ok(calls.includes(`/api/discover/facets/subject?page=0&size=100&prefix=delta&scope=${COMMUNITY}`));
  assert.ok(calls.includes('/api/discover/facets/subject?size=1'));
});

test('delimiterOf: hierarchical values (also a custom delimiter, the suggest display), plain values and stored ids', () => {
  const top = { value: 'Alpha', display: 'Alpha' };
  assert.equal(delimiterOf(top, [{ value: 'Alpha::Alpha child 1', display: 'Alpha child 1' }]), '::');
  assert.equal(delimiterOf(top, [{ value: 'Alpha / Beta', display: 'Beta' }]), ' / ');
  assert.equal(delimiterOf(top, [{ value: 'Alpha::Beta', display: 'Alpha::Beta' }]), '::'); // hierarchy.suggest
  assert.equal(delimiterOf(top, [{ value: 'Alpha child 1', display: 'Alpha child 1' }, { value: 'Other', display: 'Other' }]), null);
  assert.equal(delimiterOf(top, [{ value: 'SCB110', display: 'Religion' }]), null); // storeIDs
  assert.equal(delimiterOf(top, [{ value: 'Beta', display: 'Alpha::Beta' }]), null); // plain, hierarchy.suggest
});

test('usedNodes: one computation per browse and scope while fresh, shared by concurrent callers', async () => {
  forgetUsedNodes();
  const asked = [];
  const api = { get: async (path) => { asked.push(path); return { ok: true, status: 200, body: { _embedded: { values: [] } } }; } };
  const ctx = { config: { rest: 'http://memo', sharedTtlMs: 60000 }, publicApi: api, shared: {} };
  const def = { facetType: 'subject', vocabulary: V };
  const [a, b] = await Promise.all([usedNodes(ctx, def), usedNodes(ctx, def)]);
  assert.equal(a, b);
  assert.equal(a.any, false);
  await usedNodes(ctx, def);
  assert.deepEqual(asked, ['/api/discover/facets/subject?size=1']);
  await usedNodes(ctx, def, COMMUNITY);
  assert.equal(asked.length, 2);
  // a failed answer is not kept
  api.get = async (path) => { asked.push(path); return { ok: false, status: 500, body: null }; };
  forgetUsedNodes();
  assert.equal(await usedNodes(ctx, def), null);
  assert.equal(await usedNodes(ctx, def), null);
  assert.equal(asked.length, 4);
  assert.equal(await usedNodes(ctx, { vocabulary: V }), null); // no facetType: nothing to tell
  forgetUsedNodes();
});
