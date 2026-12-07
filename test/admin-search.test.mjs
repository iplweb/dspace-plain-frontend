// Admin search (plugins/admin-search) against a fake DSpace: configuration
// administrativeView and the admin actions of dspace-angular 10.1.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { itemActions } from '../plugins/admin-search/index.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '5a5a5a5a-1111-2222-3333-444444444444';
const WITHDRAWN = '6b6b6b6b-1111-2222-3333-444444444444';
const COLL = '7c7c7c7c-1111-2222-3333-444444444444';

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', endUserAgreement: false,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/search/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/edit-item/index.mjs', '../plugins/admin-menu/index.mjs', '../plugins/admin-search/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });

const result = (o) => ({ _embedded: { indexableObject: o } });

test('item actions in Angular\'s order, by discoverable and withdrawn', () => {
  assert.deepEqual(itemActions({ uuid: 'u', discoverable: true, withdrawn: false }).map(([k]) => k),
    ['move', 'make-private', 'edit', 'withdraw', 'delete']);
  assert.deepEqual(itemActions({ uuid: 'u', discoverable: false, withdrawn: true }), [
    ['move', '/items/u/edit/move'], ['make-public', '/items/u/edit/public'], ['edit', '/items/u/edit'],
    ['reinstate', '/items/u/edit/reinstate'], ['delete', '/items/u/edit/delete']]);
});

test('admin search: administrativeView, actions linked locally or to dspace-angular', async () => {
  dspace.on('GET /api/discover/search', () => ({ json: { filters: [], sortOptions: [{ name: 'score' }, { name: 'dc.title', sortOrder: 'asc' }] } }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: {
            objects: [
              result({ uuid: ITEM, type: 'item', name: 'Open item', discoverable: true, withdrawn: false, metadata: { 'dc.title': [{ value: 'Open item' }] } }),
              result({ uuid: WITHDRAWN, type: 'item', name: 'Gone item', discoverable: false, withdrawn: true, metadata: { 'dc.title': [{ value: 'Gone item' }] } }),
              result({ uuid: COLL, type: 'collection', name: 'A collection', metadata: {} }),
            ],
          },
          page: { number: 0, size: 10, totalPages: 1, totalElements: 3 },
        },
      },
    },
  }));
  let r = await get('/admin/search');
  assert.equal(r.status, 303);
  const cookie = await login();
  const n = dspace.state.requests.length;
  r = await get('/admin/search?query=gone', cookie);
  assert.equal(r.status, 200);
  const page = await r.text();
  const calls = dspace.state.requests.slice(n).filter((q) => q.path === '/api/discover/search/objects');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].query.get('configuration'), 'administrativeView');
  assert.equal(calls[0].query.get('query'), 'gone');
  // edit is a local page (plugins/edit-item), the others are in Angular for now
  assert.match(page, new RegExp(`<a class="button small secondary" href="/items/${ITEM}/edit">`));
  assert.match(page, new RegExp(`href="http://ng.example/items/${ITEM}/edit/move" rel="external">Move ↗`));
  assert.match(page, new RegExp(`href="http://ng.example/items/${ITEM}/edit/private"`));
  assert.match(page, new RegExp(`href="http://ng.example/items/${WITHDRAWN}/edit/reinstate"`));
  assert.match(page, new RegExp(`href="http://ng.example/items/${WITHDRAWN}/edit/public"`));
  assert.match(page, /admin-badge-withdrawn/);
  assert.match(page, new RegExp(`href="http://ng.example/collections/${COLL}/edit"`));
  assert.match(page, /action="\/admin\/search"/);
});

test('the public search is unchanged (no admin actions)', async () => {
  const page = await (await get('/search?query=gone')).text();
  assert.doesNotMatch(page, /admin-search-actions/);
});
