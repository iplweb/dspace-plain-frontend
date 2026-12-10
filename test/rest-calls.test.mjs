// Fewer and earlier REST calls: thumbnails of a list asked for in parallel
// (not embed=thumbnail), authorizations without embed=feature, the layout's
// data started with the request for logged-in visitors (app.prefetch) and
// asked for once, data that is the same for everybody through the public client.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { attachThumbnails } from '../src/core/api.mjs';
import { createApp } from '../src/core/app.mjs';
import { objectFeatures } from '../src/core/authz.mjs';
import { createServer } from '../src/core/server.mjs';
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
        body: {
          _embedded: {
            authorizations: [
              { id: `canEditItem_core.items_${A}` }, // anonymous: no EPerson part
              { id: `eperson-1_isCollectionAdmin_core.items_${A}` },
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
});

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 60000, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/chrome/index.mjs', '../plugins/home/index.mjs', '../plugins/statistics/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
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
  // the same for everybody: without the user's token
  for (const path of ['/api/system/systemwidealerts/search/active', '/api/discover/browses']) {
    const calls = seen.filter((q) => q.path === path);
    assert.ok(calls.every((q) => q.user === null), `${path} through the public client`);
  }
  assert.ok(seen.filter((q) => q.path === '/api/core/sites').every((q) => q.user === null));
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
