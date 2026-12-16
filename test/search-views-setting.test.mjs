// SEARCH_VIEWS, COVERS_COLUMNS, COVERS_COLUMNS_DEFAULT (plugins/search/views.mjs):
// the settings read, and a site that offers only covers and list, covers first,
// with three or four covers in a row.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { coverColumnDefaultSetting, coverColumnsSetting, searchViewsSetting } from '../plugins/search/views.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const warnings = () => {
  const log = [];
  return Object.assign((m) => log.push(m), { log });
};

test('SEARCH_VIEWS: known modes in order, each once; empty or nothing known: all four', () => {
  assert.deepEqual(searchViewsSetting(undefined), ['list', 'cards', 'grid', 'covers']);
  assert.deepEqual(searchViewsSetting(' covers, List ,covers'), ['covers', 'list']);
  const warn = warnings();
  assert.deepEqual(searchViewsSetting('tiles', warn), ['list', 'cards', 'grid', 'covers']);
  assert.match(warn.log[0], /unknown "tiles"/);
});

test('COVERS_COLUMNS: ranges and lists from 2 to 6; COVERS_COLUMNS_DEFAULT: the nearest allowed', () => {
  assert.deepEqual(coverColumnsSetting(''), [2, 3, 4, 5]);
  assert.deepEqual(coverColumnsSetting('3-6'), [3, 4, 5, 6]);
  assert.deepEqual(coverColumnsSetting('5, 3,4'), [3, 4, 5]);
  assert.deepEqual(coverColumnsSetting('2,5-4'), [2, 4, 5]);
  const warn = warnings();
  assert.deepEqual(coverColumnsSetting('1-3', warn), [2, 3]);
  assert.equal(warn.log.length, 1);
  assert.deepEqual(coverColumnsSetting('many', warn), [2, 3, 4, 5]);
  assert.equal(coverColumnDefaultSetting('', [2, 3, 4, 5]), 4);
  assert.equal(coverColumnDefaultSetting('', [2, 3]), 3);
  assert.equal(coverColumnDefaultSetting('5', [3, 4, 5]), 5);
  const w2 = warnings();
  assert.equal(coverColumnDefaultSetting('4', [3, 5], w2), 3);
  assert.match(w2.log[0], /using 3/);
});

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({ json: { filters: [], sortOptions: [{ name: 'score', sortOrder: 'DESC' }] } }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: { objects: [{ _embedded: { indexableObject: { type: 'item', uuid: '11111111-1111-1111-1111-111111111111', name: 'A', metadata: { 'dc.title': [{ value: 'A' }] } } } }] },
          page: { number: 0, size: 10, totalElements: 1, totalPages: 1 },
        },
      },
    },
  }));
  dspace.on('GET /api/core/items/11111111-1111-1111-1111-111111111111/thumbnail', () => ({ status: 204 }));
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
    results: { views: ['covers', 'list'], coverColumns: [3, 4], coverColumnDefault: 3 },
  });
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs', '../themes/dspace/index.mjs']) {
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
const get = async (path) => (await fetch(`${site.base}${path}`, { headers: { 'Accept-Language': 'en' } })).text();

test('a site with covers and list: covers by default, no grid, its own columns', async () => {
  const page = await get('/search');
  const sidebar = /<div class="sidebar-view-modes">([\s\S]*?)<\/div><\/div>/.exec(page)[1];
  assert.deepEqual([...sidebar.matchAll(/data-test="([^"]+)"/g)].map((m) => m[1]), ['covers-view', 'list-view']);
  assert.match(page, /<div class="results-covers cols-3">/);
  assert.deepEqual([...page.matchAll(/<a class="cover-column[^"]*"[^>]*>(\d)<\/a>/g)].map((m) => m[1]), ['3', '4']);
  // a switched-off mode: the default
  assert.match(await get('/search?view=grid'), /<div class="results-covers cols-3">/);
  assert.match(await get('/search?view=list'), /<div class="results">/);
});

test('one mode, one column count: no switches', async () => {
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
    results: { views: ['covers'], coverColumns: [5], coverColumnDefault: 5 },
  });
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const page = await (await fetch(`http://127.0.0.1:${server.address().port}/search`)).text();
  server.close();
  assert.doesNotMatch(page, /class="view-mode-switch"/);
  assert.doesNotMatch(page, /class="cover-columns"/);
  assert.match(page, /<div class="results-covers cols-5">/);
});
