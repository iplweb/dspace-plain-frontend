// Fewer and earlier REST calls: thumbnails of a list asked for in parallel
// (not embed=thumbnail), authorizations without embed=feature, the layout's
// data started with the request for logged-in visitors (app.prefetch) and
// asked for once, data that is the same for everybody through the public client.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { THUMBNAIL_CONCURRENCY, attachThumbnails, clearSharedCache, createApi, setSharedCacheMax, sharedCacheSize } from '../src/core/api.mjs';
import { createApp } from '../src/core/app.mjs';
import { featureOfAuthorizationId, objectFeatures } from '../src/core/authz.mjs';
import { createServer, siteFeatures } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

test('attachThumbnails: one request per item, all started at once; none for other objects', async () => {
  const asked = [];
  const pending = [];
  const api = {
    get(path, opts) {
      asked.push({ path, opts });
      return new Promise((resolve) => {
        pending.push(() => resolve(path.includes(A) ? { status: 200, body: { id: 'thumb-a' } } : { status: 204, body: null }));
      });
    },
  };
  const objects = [{ type: 'item', uuid: A }, { type: 'community', uuid: C }, { uuid: B }];
  const done = attachThumbnails(api, objects, { shared: 5 });
  // both requests out before either is answered
  assert.deepEqual(asked.map((a) => a.path), [`/api/core/items/${A}/thumbnail`, `/api/core/items/${B}/thumbnail`]);
  assert.deepEqual(asked.map((a) => a.opts), [{ shared: 5 }, { shared: 5 }]);
  pending.forEach((answer) => answer());
  const out = await done;
  assert.equal(out, objects);
  assert.deepEqual(objects[0]._embedded.thumbnail, { id: 'thumb-a' });
  assert.equal(objects[1]._embedded, undefined);
  assert.equal(objects[2]._embedded.thumbnail, null);
});

test('objectFeatures: no embed=feature, the granted features read from the authorization ids', async () => {
  let url = null;
  const api = {
    async get(path) {
      url = new URL(path, 'http://x');
      return {
        status: 200,
        ok: true,
        body: {
          _embedded: {
            authorizations: [
              { id: `canEditItem_core.item_${A}` }, // anonymous: no EPerson part
              { id: `${B}_isCollectionAdmin_core.item_${A}` },
              { id: `${B}_notAsked_core.item_${A}` }, // not asked for: never granted
            ],
          },
        },
      };
    },
  };
  const granted = await objectFeatures(api, 'core.items', A, ['canEditItem', 'isCommunityAdmin', 'isCollectionAdmin']);
  assert.deepEqual([...granted].sort(), ['canEditItem', 'isCollectionAdmin']);
  assert.deepEqual(url.searchParams.getAll('embed'), []);
  assert.deepEqual(url.searchParams.getAll('feature'), ['canEditItem', 'isCommunityAdmin', 'isCollectionAdmin']);
  assert.equal(url.searchParams.get('size'), '3');
  assert.equal(granted.failed, undefined);
});

test('featureOfAuthorizationId: whole feature names, with or without the EPerson, "_" in a name', () => {
  assert.equal(featureOfAuthorizationId(`canEditItem_core.item_${A}`), 'canEditItem');
  assert.equal(featureOfAuthorizationId(`${B}_canEditItem_core.item_${A}`), 'canEditItem');
  assert.equal(featureOfAuthorizationId(`${B}_can_edit_core.item_${A}`), 'can_edit');
  assert.equal(featureOfAuthorizationId('can_edit_core.site_1'), 'can_edit');
  assert.equal(featureOfAuthorizationId('nonsense'), null);
});

test('objectFeatures: a feature named with "_" is not granted as a part of it; a failed request is marked', async () => {
  const answer = { status: 200, ok: true, body: { _embedded: { authorizations: [{ id: `${B}_can_edit_core.item_${A}` }] } } };
  const api = { get: async () => answer };
  assert.deepEqual([...await objectFeatures(api, 'core.items', A, ['can_edit'])], ['can_edit']);
  assert.deepEqual([...await objectFeatures(api, 'core.items', A, ['can', 'edit', 'can_edit'])], ['can_edit']);
  assert.deepEqual([...await objectFeatures(api, 'core.items', A, ['edit'])], []);
  const failing = { get: async () => ({ status: 500, ok: false, body: { message: 'boom' } }) };
  const none = await objectFeatures(failing, 'core.items', A, ['canEditItem']);
  assert.equal(none.size, 0);
  assert.equal(none.failed, true);
});

test('attachThumbnails: at most THUMBNAIL_CONCURRENCY at a time; a failed request is a placeholder', async () => {
  let running = 0;
  let most = 0;
  const api = {
    async get(path) {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => { setImmediate(r); });
      running--;
      if (path.includes('/0000000') && path.includes('-0005-')) {
        throw new Error('socket hang up');
      }
      return { status: 200, body: { path } };
    },
  };
  const objects = Array.from({ length: 30 }, (_, i) => ({ type: 'item', uuid: `0000000${i % 10}-0000-0000-${String(i).padStart(4, '0')}-000000000000` }));
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await attachThumbnails(api, objects);
  } finally {
    console.error = original;
  }
  assert.equal(most, THUMBNAIL_CONCURRENCY);
  assert.equal(objects[5]._embedded.thumbnail, null);
  assert.equal(errors.length, 1);
  assert.ok(objects.filter((o, i) => i !== 5).every((o) => o._embedded.thumbnail?.path));
});

test('a prefetch that throws at once is logged, the page goes on', async () => {
  const app = createApp({ port: 0, host: '127.0.0.1', rest: 'http://x/server', publicRest: 'http://x/server', languages: ['en'] });
  app.prefetch(() => {
    throw new Error('sync');
  });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    assert.doesNotThrow(() => app.runPrefetch({}));
    await new Promise((r) => { setImmediate(r); });
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
  assert.equal(errors[0][1].message, 'sync');
});

let dspace;
let site;
let holdGuard = null;
before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 60000, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/chrome/index.mjs', '../plugins/home/index.mjs', '../plugins/statistics/index.mjs', '../plugins/search/index.mjs', '../plugins/communities/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  // a guard a test can hold, to see what starts before the guards finish
  app.guard(async () => {
    if (holdGuard) {
      await holdGuard;
    }
  });
  // a form route of a page (as admin forms): handled by the server's page path
  app.route('/_test/form', (ctx) => {
    ctx.redirect('/');
    return null;
  }, { methods: ['POST'], cache: false });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  dspace.state.features = new Set(['canViewUsageStatistics']);
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const since = (n) => dspace.state.requests.slice(n);

test('a logged-in page: site features in one request, the site and alerts through the public client', async () => {
  const cookie = await login();
  const n = dspace.state.requests.length;
  const r = await fetch(`${site.base}/`, { headers: { 'Accept-Language': 'en', Cookie: cookie } });
  assert.equal(r.status, 200);
  const page = await r.text();
  const seen = since(n);
  const siteFeatures = seen.filter((q) => q.path === '/api/authz/authorizations/search/objects' && q.query.get('type') === 'core.sites');
  assert.equal(siteFeatures.length, 1, 'prefetch and layout share one request');
  assert.ok(siteFeatures[0].user, 'asked as the user');
  assert.deepEqual(siteFeatures[0].query.getAll('embed'), []);
  assert.ok(siteFeatures[0].query.getAll('feature').includes('canViewUsageStatistics'));
  // the statistics menu answered from that request, not by a request of its own
  const own = seen.filter((q) => q.path === '/api/authz/authorizations/search/object' && q.query.get('feature') === 'canViewUsageStatistics');
  assert.equal(own.length, 0);
  assert.match(page, /<a href="\/statistics">Statistics<\/a>/);
  // the same for everybody: once, without the user's token (cold shared cache)
  for (const path of ['/api/system/systemwidealerts/search/active', '/api/discover/browses']) {
    const calls = seen.filter((q) => q.path === path);
    assert.equal(calls.length, 1, path);
    assert.equal(calls[0].user, null, `${path} through the public client`);
  }
  // the Site as the user (metadata hidden from others may be shown to administrators), once
  // (the login plugin's own anonymous /api/core/sites for its registration check is not this one)
  const sites = seen.filter((q) => q.path === '/api/core/sites' && q.query.get('projection') === 'allLanguages');
  assert.equal(sites.length, 1, 'layout and site features share one request');
  assert.ok(sites[0].user);
});

test('the layout\'s requests start before the guards finish', async () => {
  const cookie = await login();
  clearSharedCache();
  let releaseGuard;
  holdGuard = new Promise((r) => { releaseGuard = r; });
  const n = dspace.state.requests.length;
  const pending = fetch(`${site.base}/`, { headers: { 'Accept-Language': 'en', Cookie: cookie } });
  let asked = false;
  try {
    // the guard holds the page: the site features are asked for meanwhile
    for (let i = 0; i < 100 && !asked; i++) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 10); });
      asked = since(n).some((q) => q.path === '/api/authz/authorizations/search/objects');
    }
  } finally {
    holdGuard = null;
    releaseGuard();
  }
  assert.equal((await pending).status, 200);
  assert.ok(asked, 'asked while the guard waits');
});

test('the shared cache: at most its limit, the oldest dropped first; failures not kept', async () => {
  clearSharedCache();
  setSharedCacheMax(3);
  try {
    const api = createApi({ rest: dspace.rest, publicRest: dspace.rest });
    for (const id of [A, B, C, '1', '2']) {
      // eslint-disable-next-line no-await-in-loop
      await api.get(`/api/core/items/${id}/thumbnail`, { shared: 60000 });
    }
    assert.equal(sharedCacheSize(), 3);
    // the newest are kept: asked again from a new client, no new request
    const n = dspace.state.requests.length;
    await createApi({ rest: dspace.rest, publicRest: dspace.rest }).get('/api/core/items/2/thumbnail', { shared: 60000 });
    assert.equal(since(n).length, 0);
    await createApi({ rest: dspace.rest, publicRest: dspace.rest }).get(`/api/core/items/${A}/thumbnail`, { shared: 60000 });
    assert.equal(since(n).length, 1, 'the oldest was dropped');
    dspace.on('GET /api/core/items/9/thumbnail', () => ({ status: 503, json: {} }));
    const fresh = () => createApi({ rest: dspace.rest, publicRest: dspace.rest, rateLimitRetry: { enabled: false } });
    await fresh().get('/api/core/items/9/thumbnail', { shared: 60000 });
    await new Promise((r) => { setImmediate(r); });
    const m = dspace.state.requests.length;
    await fresh().get('/api/core/items/9/thumbnail', { shared: 60000 });
    assert.equal(since(m).length, 1, 'a failure is asked again, not kept');
  } finally {
    dspace.off('GET /api/core/items/9/thumbnail');
    setSharedCacheMax(5000);
    clearSharedCache();
  }
});

test('siteFeatures: a rejected or failed combined request falls back to one request per feature', async () => {
  const asked = [];
  const api = {
    async get(path) {
      const features = new URL(path, 'http://x').searchParams.getAll('feature');
      asked.push(features);
      if (features.length > 1) {
        throw new Error('connection reset'); // the request itself fails
      }
      if (features[0] === 'broken') {
        return { status: 500, ok: false, body: {} };
      }
      return { status: 200, ok: true, body: { _embedded: { authorizations: [{ id: `${B}_${features[0]}_core.site_1` }] } } };
    },
  };
  const original = console.error;
  console.error = () => {};
  let granted;
  try {
    granted = await siteFeatures(api, '1', ['administratorOf', 'broken', 'canSubmit']);
  } finally {
    console.error = original;
  }
  assert.deepEqual([...granted].sort(), ['administratorOf', 'canSubmit']);
  assert.equal(granted.failed, undefined);
  assert.deepEqual(asked[0], ['administratorOf', 'broken', 'canSubmit']);
  assert.equal(asked.length, 4);
});

test('a failed site-features request: the statistics menu asks its feature on its own', async () => {
  const cookie = await login();
  // DSpace fails the whole request when one of the asked features' checks fails
  dspace.on('GET /api/authz/authorizations/search/objects', (req, q) => {
    const asked = q.query.getAll('feature');
    if (asked.length > 1 || asked[0] === 'coarNotifyEnabled') {
      return { status: 500, json: { message: 'one evaluator failed' } };
    }
    const granted = asked.filter((f) => dspace.state.features.has(f));
    return { json: { _embedded: { authorizations: granted.map((f) => ({ id: `${q.user}_${f}_core.site_1` })) }, page: { totalElements: granted.length } } };
  });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    const n = dspace.state.requests.length;
    const page = await (await fetch(`${site.base}/`, { headers: { 'Accept-Language': 'en', Cookie: cookie } })).text();
    assert.match(page, /<a href="\/statistics">Statistics<\/a>/);
    const asked = since(n).filter((q) => q.path === '/api/authz/authorizations/search/objects').map((q) => q.query.getAll('feature').length);
    assert.equal(asked.filter((k) => k > 1).length, 1, 'the combined request once');
    assert.ok(asked.filter((k) => k === 1).length >= 2, 'then one per feature');
  } finally {
    console.error = original;
    dspace.off('GET /api/authz/authorizations/search/objects');
  }
});

test('a community page: the browse indexes once, with the layout, through the public client', async () => {
  dspace.on(`GET /api/core/communities/${C}`, () => ({ json: { uuid: C, type: 'community', name: 'A community', metadata: { 'dc.title': [{ value: 'A community' }] }, _links: {} } }));
  clearSharedCache();
  const cookie = await login();
  const n = dspace.state.requests.length;
  const r = await fetch(`${site.base}/communities/${C}`, { headers: { 'Accept-Language': 'en', Cookie: cookie } });
  assert.equal(r.status, 200);
  const browses = since(n).filter((q) => q.path === '/api/discover/browses');
  assert.equal(browses.length, 1);
  assert.equal(browses[0].user, null);
});

test('a form post does not start the layout\'s requests', async () => {
  const cookie = await login();
  const home = await (await fetch(`${site.base}/`, { headers: { 'Accept-Language': 'en', Cookie: cookie } })).text();
  const token = /name="_token" value="([^"]+)"/.exec(home)[1];
  const n = dspace.state.requests.length;
  const r = await fetch(`${site.base}/_test/form`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams({ _token: token }),
  });
  assert.equal(r.status, 303);
  const seen = since(n);
  assert.equal(seen.filter((q) => q.path === '/api/authz/authorizations/search/objects').length, 0);
  assert.equal(seen.filter((q) => q.path === '/api/system/systemwidealerts/search/active').length, 0);
});
