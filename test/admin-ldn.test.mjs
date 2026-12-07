// COAR Notify: LDN services and the notify dashboard (plugins/admin-ldn)
// against a fake DSpace: the REST calls and bodies dspace-angular sends.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { createBody, editOperations, postedPatterns } from '../plugins/admin-ldn/services.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/admin-menu/index.mjs',
    '../plugins/account/index.mjs', '../plugins/admin-common/index.mjs', '../plugins/admin-ldn/index.mjs']) {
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
  dspace.state.features = new Set(['administratorOf', 'coarNotifyEnabled']);
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}
const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { Cookie: cookie } });
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const since = (n, pred) => dspace.state.requests.slice(n).filter(pred);

const SERVICE = {
  id: 7, name: 'plaintest-svc', description: 'd', url: 'https://svc.example', ldnUrl: 'https://svc.example/inbox',
  score: 0.5, lowerIp: '10.0.0.1', upperIp: '10.0.0.9', enabled: true, usesActorEmailId: false, type: 'ldnservice',
  notifyServiceInboundPatterns: [
    { pattern: 'request-review', constraint: '', automatic: false },
    { pattern: 'request-ingest', constraint: 'item-is-public_condition', automatic: true },
  ],
};

const FIELDS = {
  name: 'plaintest-new', description: '', url: 'https://n.example', ldnUrl: 'https://n.example/inbox', score: '0.7',
  lowerIp: '127.0.0.1', upperIp: '127.0.0.2',
};

test('create body and edit operations are the ones Angular sends', () => {
  const form = new URLSearchParams({ 'p.0.pattern': 'request-review', 'p.0.constraint': '', 'p.1.pattern': '' });
  assert.deepEqual(createBody({ ...FIELDS, usesActorEmailId: false }, postedPatterns(form)), {
    id: '', ...FIELDS, inboundPattern: '', constraintPattern: '', enabled: true, usesActorEmailId: false, type: 'ldnservice',
    notifyServiceInboundPatterns: [{ pattern: 'request-review', constraint: '', automatic: false }],
  });
  const values = {
    name: 'renamed', description: 'd', url: SERVICE.url, ldnUrl: 'https://svc.example/inbox2', lowerIp: SERVICE.lowerIp,
    upperIp: SERVICE.upperIp, score: '0.5',
  };
  const patterns = postedPatterns(new URLSearchParams({
    'p.0.existing': '1', 'p.0.pattern': 'request-review', 'p.0.constraint': 'item-is-public_condition',
    'p.1.existing': '1', 'p.1.pattern': 'request-ingest', 'p.1.constraint': 'item-is-public_condition', 'p.1.automatic': 'true', 'p.1.remove': '1',
    'p.2.pattern': 'announce-relationship', 'p.2.constraint': '', 'p.3.pattern': '',
  }));
  assert.deepEqual(editOperations(SERVICE, values, patterns), [
    { op: 'replace', path: '/name', value: 'renamed' },
    { op: 'replace', path: '/ldnurl', value: 'https://svc.example/inbox2' },
    { op: 'replace', path: 'notifyServiceInboundPatterns[0]', value: { pattern: 'request-review', constraint: 'item-is-public_condition', automatic: false } },
    { op: 'add', path: 'notifyServiceInboundPatterns/-', value: { pattern: 'announce-relationship', constraint: '', automatic: false } },
    { op: 'remove', path: 'notifyServiceInboundPatterns[1]' },
  ]);
});

test('LDN services: list, toggle, create (validated, confirmed), edit, delete', async () => {
  const cookie = await login();
  dspace.on('GET /api/ldn/ldnservices', () => ({
    json: { _embedded: { ldnservices: [SERVICE] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  dspace.on('GET /api/ldn/ldnservices/7', () => ({ json: SERVICE }));
  dspace.on('GET /api/config/itemfilters', () => ({ json: { _embedded: { itemfilters: [{ id: 'item-is-public_condition' }] } } }));
  const bodies = [];
  dspace.on('PATCH /api/ldn/ldnservices/7', (req, q) => {
    bodies.push(q.json());
    return { json: SERVICE };
  });
  dspace.on('POST /api/ldn/ldnservices', (req, q) => {
    bodies.push(q.json());
    return { status: 201, json: { ...SERVICE, id: 8 } };
  });
  dspace.on('DELETE /api/ldn/ldnservices/7', () => ({ status: 204 }));

  let n = dspace.state.requests.length;
  const list = await (await get('/admin/ldn/services', cookie)).text();
  assert.equal(since(n, (q) => q.path === '/api/ldn/ldnservices')[0].query.get('size'), '10');
  assert.match(list, /plaintest-svc/);
  assert.match(list, /href="\/admin\/ldn\/services\/edit\/7"/);
  const token = tokenOf(list);

  let r = await post('/admin/ldn/services/7/toggle', cookie, { _token: token, field: 'enabled', value: 'false', next: '/admin/ldn/services' });
  assert.equal(r.status, 303);
  assert.deepEqual(bodies.at(-1), [{ op: 'replace', path: '/enabled', value: false }]);

  const form = await (await get('/admin/ldn/services/new', cookie)).text();
  assert.match(form, /Item is public/);
  // a score above 1 is refused before anything is sent
  n = dspace.state.requests.length;
  r = await post('/admin/ldn/services/new', cookie, { _token: token, ...FIELDS, score: '1.5', _confirm: '1' });
  assert.equal(r.status, 422);
  assert.equal(since(n, (q) => q.method === 'POST').length, 0);
  // without JavaScript the save asks first
  r = await post('/admin/ldn/services/new', cookie, { _token: token, ...FIELDS, 'p.0.pattern': 'request-review', 'p.0.constraint': '' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /name="_confirm" value="1"/);
  r = await post('/admin/ldn/services/new', cookie, {
    _token: token, ...FIELDS, usesActorEmailId: 'true', 'p.0.pattern': 'request-review', 'p.0.constraint': '', _confirm: '1',
  });
  assert.equal(r.status, 303);
  assert.equal(bodies.at(-1).enabled, true);
  assert.equal(bodies.at(-1).usesActorEmailId, true);
  assert.equal(bodies.at(-1).type, 'ldnservice');
  assert.deepEqual(bodies.at(-1).notifyServiceInboundPatterns, [{ pattern: 'request-review', constraint: '', automatic: false }]);

  const edit = await (await get('/admin/ldn/services/edit/7', cookie)).text();
  assert.match(edit, /value="plaintest-svc"/);
  assert.match(edit, /name="p.1.automatic" value="true"[^>]*checked/);
  r = await post('/admin/ldn/services/edit/7', cookie, {
    _token: token, ...Object.fromEntries(['name', 'description', 'url', 'ldnUrl', 'lowerIp', 'upperIp'].map((k) => [k, SERVICE[k]])),
    score: '0.5', name: 'plaintest-renamed',
    'p.0.existing': '1', 'p.0.pattern': 'request-review', 'p.0.constraint': '',
    'p.1.existing': '1', 'p.1.pattern': 'request-ingest', 'p.1.constraint': 'item-is-public_condition', 'p.1.automatic': 'true',
    'p.2.pattern': '', _confirm: '1',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(bodies.at(-1), [{ op: 'replace', path: '/name', value: 'plaintest-renamed' }]);

  n = dspace.state.requests.length;
  r = await post('/admin/ldn/services/7/delete', cookie, { _token: token });
  assert.equal(r.status, 200); // confirmation page
  r = await post('/admin/ldn/services/7/delete', cookie, { _token: token, _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(since(n, (q) => q.method === 'DELETE' && q.path === '/api/ldn/ldnservices/7').length, 1);
});

test('notify dashboard: 404 without COAR Notify; metrics counts; logs and reprocess', async () => {
  const cookie = await login();
  dspace.state.features = new Set(['administratorOf']);
  assert.equal((await get('/admin/notify-dashboard', cookie)).status, 404);
  dspace.state.features = new Set(['administratorOf', 'coarNotifyEnabled']);
  const message = {
    id: 'urn:uuid:m1', type: 'message', activityStreamType: 'Offer', queueStatusLabel: 'QUEUE_STATUS_FAILED',
    queueLastStartTime: '2024-01-02T03:04:05Z', object: '33333333-3333-3333-3333-333333333333', target: 7, queueAttempts: 2,
    message: '{"a":1}',
  };
  dspace.on('GET /api/discover/search/objects', (req, q) => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: { objects: q.query.get('size') === '1' ? [] : [{ _embedded: { indexableObject: message } }] },
          page: { number: 0, size: 10, totalElements: 4, totalPages: 1 },
        },
      },
    },
  }));
  dspace.on('GET /api/core/items/33333333-3333-3333-3333-333333333333', () => ({ json: { uuid: '33333333-3333-3333-3333-333333333333', name: 'An item' } }));
  dspace.on('GET /api/ldn/ldnservices/7', () => ({ json: SERVICE }));
  dspace.on('POST /api/ldn/messages/urn:uuid:m1/enqueueretry', () => ({ json: message }));
  let n = dspace.state.requests.length;
  const metrics = await (await get('/admin/notify-dashboard', cookie)).text();
  const asked = since(n, (q) => q.path === '/api/discover/search/objects').map((q) => q.query.get('configuration'));
  assert.equal(asked.length, 10);
  assert.ok(asked.includes('NOTIFY.outgoing.queued_for_retry'));
  assert.match(metrics, /href="\/admin\/search\?configuration=NOTIFY.incoming.involvedItems&amp;view=list"/);
  n = dspace.state.requests.length;
  const logs = await (await get('/admin/notify-dashboard/inbound?view=table&configuration=NOTIFY.incoming.failure', cookie)).text();
  assert.equal(since(n, (q) => q.path === '/api/discover/search/objects')[0].query.get('configuration'), 'NOTIFY.incoming.failure');
  assert.match(logs, /An item/);
  assert.match(logs, /plaintest-svc/);
  assert.match(logs, />Failed</);
  assert.match(logs, /&quot;a&quot;: 1/);
  n = dspace.state.requests.length;
  const r = await post('/admin/notify-dashboard/inbound', cookie, { _token: tokenOf(logs), id: 'urn:uuid:m1', next: '/admin/notify-dashboard/inbound' });
  assert.equal(r.status, 303);
  const retry = since(n, (q) => q.method === 'POST')[0];
  assert.equal(retry.path, '/api/ldn/messages/urn:uuid:m1/enqueueretry');
  assert.equal(retry.text, '');
});
