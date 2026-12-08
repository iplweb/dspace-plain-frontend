// Researcher profile (the /profile card) and the ORCID page of a profile item
// against a fake DSpace: the REST calls of dspace-angular 10.1.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const PROFILE = ANN.uuid; // DSpace gives the profile the id of its EPerson

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    publicUrl: 'https://repo.example', endUserAgreement: false,
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/account/index.mjs', '../plugins/edit-item/index.mjs']) {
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

let profile;
let item;
let suggestions;
let config;
beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set();
  dspace.state.requests.length = 0;
  profile = null;
  suggestions = [];
  config = {
    'researcher-profile.entity-type': ['Person'],
    'orcid.authorize-url': ['https://sandbox.orcid.org/oauth/authorize'],
    'orcid.application-client-id': ['APP-1'],
    'orcid.scope': ['/authenticate', '/activities/update'],
    'orcid.disconnection.allowed-users': ['admin_and_owner'],
  };
  item = {
    uuid: ITEM, id: ITEM, type: 'item', name: 'Lee, Ann', entityType: 'Person', _links: {},
    metadata: {
      'dc.title': [{ value: 'Lee, Ann' }],
      'dspace.entity.type': [{ value: 'Person' }],
      'dspace.object.owner': [{ value: 'Ann Lee', authority: PROFILE }],
      'person.identifier.orcid': [{ value: '0000-0001-2345-6789' }],
    },
  };
  dspace.on('GET /api/config/properties/*', (req, r) => {
    const name = r.path.split('/').pop();
    return config[name] ? { json: { name, values: config[name] } } : { status: 404, json: { message: 'Not Found' } };
  });
  dspace.on(`GET /api/eperson/profiles/${PROFILE}`, () => (profile
    ? { json: { ...profile, _embedded: { item } } } : { status: 404, json: { message: 'Not Found' } }));
  dspace.on('POST /api/eperson/profiles', () => {
    profile = { id: PROFILE, visible: false, type: 'profile' };
    return { status: 201, json: profile };
  });
  dspace.on(`PATCH /api/eperson/profiles/${PROFILE}`, (req, r) => {
    for (const op of r.json()) {
      if (op.path === '/visible') {
        profile.visible = op.value;
      }
    }
    return { json: profile };
  });
  dspace.on(`DELETE /api/eperson/profiles/${PROFILE}`, () => {
    profile = null;
    return { status: 204 };
  });
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: suggestions.map((o) => ({ _embedded: { indexableObject: o } })) } } } },
  }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item }));
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: dspace.state.person }));
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/profile' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { Cookie: cookie } });
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
async function post(path, cookie, fields) {
  const token = tokenOf(await (await get('/profile', cookie)).text());
  return fetch(`${site.base}${path}`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: token, ...fields }),
  });
}
const sent = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);

test('profile card: only when researcher-profile.entity-type is set; create from scratch', async () => {
  const cookie = await login();
  delete config['researcher-profile.entity-type'];
  assert.doesNotMatch(await (await get('/profile', cookie)).text(), /Researcher profile not yet associated/);
  assert.equal(sent('GET', `/api/eperson/profiles/${PROFILE}`).length, 0, 'no profile request when disabled');

  config['researcher-profile.entity-type'] = ['Person'];
  await new Promise((r) => setTimeout(r, 5)); // the shared config cache (sharedTtlMs: 1)
  let page = await (await get('/profile', cookie)).text();
  assert.match(page, /Researcher profile not yet associated/);
  assert.match(page, /name="action" value="create"/);

  const r = await post('/profile/researcher', cookie, { action: 'create' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/profile');
  const search = sent('GET', '/api/discover/search/objects').at(-1);
  assert.equal(search.query.get('configuration'), 'eperson_claims');
  assert.equal(search.query.get('query'), `person.email:${ANN.email}`);
  assert.equal(sent('POST', '/api/eperson/profiles').length, 1);
  page = await (await get('/profile', cookie)).text();
  assert.match(page, /Researcher profile created successfully/);
  assert.match(page, /Researcher profile associated/);
  assert.match(page, /data-visibility="private"/);
  assert.match(page, new RegExp(`href="/entities/person/${ITEM}"|href="/items/${ITEM}"`));
});

test('profile card: person items to claim come first; "not mine" creates a new one', async () => {
  const cookie = await login();
  suggestions = [{ ...item, uuid: '33333333-3333-3333-3333-333333333333', metadata: { 'dc.title': [{ value: 'Lee, A.' }] } }];
  let r = await post('/profile/researcher', cookie, { action: 'create' });
  assert.equal(r.headers.get('location'), '/profile/researcher/claim');
  assert.equal(sent('POST', '/api/eperson/profiles').length, 0);
  const page = await (await get('/profile/researcher/claim', cookie)).text();
  assert.match(page, /Lee, A\./);
  assert.match(page, /name="not-mine"[^>]*required/);

  r = await post('/profile/researcher', cookie, { action: 'create-new' });
  assert.equal(r.headers.get('location'), '/profile/researcher/claim', 'the box must be ticked');
  r = await post('/profile/researcher', cookie, { action: 'create-new', 'not-mine': 'on' });
  assert.equal(r.headers.get('location'), '/profile');
  assert.equal(sent('POST', '/api/eperson/profiles').length, 1);
});

test('profile card: public/private and delete after a confirmation', async () => {
  const cookie = await login();
  profile = { id: PROFILE, visible: false, type: 'profile' };
  let r = await post('/profile/researcher', cookie, { action: 'expose' });
  assert.equal(r.headers.get('location'), '/profile');
  assert.deepEqual(sent('PATCH', `/api/eperson/profiles/${PROFILE}`).at(-1) && JSON.parse(sent('PATCH', `/api/eperson/profiles/${PROFILE}`).at(-1).text),
    [{ op: 'replace', path: '/visible', value: true }]);
  assert.match(await (await get('/profile', cookie)).text(), /data-visibility="public"/);

  r = await post('/profile/researcher', cookie, { action: 'delete' });
  assert.equal(r.status, 200);
  const confirm = await r.text();
  assert.match(confirm, /Are you sure you want to delete your profile/);
  assert.match(confirm, /name="_confirm" value="1"/);
  assert.equal(sent('DELETE', `/api/eperson/profiles/${PROFILE}`).length, 0);
  r = await post('/profile/researcher', cookie, { action: 'delete', _confirm: '1' });
  assert.equal(r.headers.get('location'), '/profile');
  assert.equal(sent('DELETE', `/api/eperson/profiles/${PROFILE}`).length, 1);
  assert.match(await (await get('/profile', cookie)).text(), /not yet associated/);
});

test('ORCID page: guarded by canSynchronizeWithORCID; connect link and the code ORCID sends back', async () => {
  const cookie = await login();
  assert.equal((await get(`/items/${ITEM}/orcid`, cookie)).status, 403);
  dspace.state.features = new Set(['canSynchronizeWithORCID']);
  const page = await (await get(`/items/${ITEM}/orcid`, cookie)).text();
  assert.match(page, /0000-0001-2345-6789/);
  const href = /href="([^"]+)" data-orcid="link"/.exec(page)[1].replaceAll('&amp;', '&');
  const url = new URL(href);
  assert.equal(url.origin + url.pathname, 'https://sandbox.orcid.org/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'APP-1');
  assert.equal(url.searchParams.get('redirect_uri'), `https://repo.example/items/${ITEM}/orcid`);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), '/authenticate /activities/update');
  assert.doesNotMatch(page, /ORCID Synchronization settings/);

  profile = { id: PROFILE, visible: true };
  const r = await get(`/items/${ITEM}/orcid?code=abc123`, cookie);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), `/items/${ITEM}/orcid`);
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/eperson/profiles/${PROFILE}`).at(-1).text), [{ op: 'add', path: '/orcid', value: 'abc123' }]);
});

test('ORCID page when connected: scopes, settings, queue send and discard, disconnect', async () => {
  const cookie = await login();
  dspace.state.features = new Set(['canSynchronizeWithORCID']);
  profile = { id: PROFILE, visible: true };
  Object.assign(item.metadata, {
    'dspace.orcid.authenticated': [{ value: '2026-01-01' }],
    'dspace.orcid.scope': [{ value: '/authenticate' }],
    'dspace.orcid.sync-mode': [{ value: 'BATCH' }],
    'dspace.orcid.sync-profile': [{ value: 'IDENTIFIERS' }],
  });
  dspace.on('GET /api/eperson/orcidqueues/search/findByProfileItem', () => ({
    json: {
      _embedded: { orcidqueues: [{ id: 7, description: 'My article', recordType: 'Publication', operation: 'INSERT' }] },
      page: { number: 0, size: 5, totalElements: 1, totalPages: 1 },
    },
  }));
  let historyStatus = 201;
  dspace.on('POST /api/eperson/orcidhistories', () => ({ status: 201, json: { id: 1, status: historyStatus } }));
  dspace.on('DELETE /api/eperson/orcidqueues/7', () => ({ status: 204 }));

  const page = await (await get(`/items/${ITEM}/orcid`, cookie)).text();
  assert.match(page, /Granted authorizations/);
  assert.match(page, /Update your research activities/i, 'the missing scope');
  assert.match(page, /<option value="BATCH" selected>/);
  assert.match(page, /name="syncProfile_IDENTIFIERS"[^>]*checked/);
  assert.match(page, /My article/);
  assert.equal(sent('GET', '/api/eperson/orcidqueues/search/findByProfileItem').at(-1).query.get('profileItemId'), ITEM);

  let r = await post(`/items/${ITEM}/orcid`, cookie, {
    action: 'settings', syncMode: 'MANUAL', syncPublications: 'ALL', syncFundings: 'DISABLED', syncProfile_BIOGRAPHICAL: 'on', syncProfile_IDENTIFIERS: 'on',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/eperson/profiles/${PROFILE}`).at(-1).text), [
    { op: 'replace', path: '/orcid/mode', value: 'MANUAL' },
    { op: 'replace', path: '/orcid/publications', value: 'ALL' },
    { op: 'replace', path: '/orcid/fundings', value: 'DISABLED' },
    { op: 'replace', path: '/orcid/profile', value: 'BIOGRAPHICAL,IDENTIFIERS' },
  ]);

  r = await post(`/items/${ITEM}/orcid`, cookie, { action: 'send', entry: '7' });
  const history = sent('POST', '/api/eperson/orcidhistories').at(-1);
  assert.match(history.headers['content-type'], /text\/uri-list/);
  assert.equal(history.text.trim(), `${dspace.rest}/api/eperson/orcidqueues/7`);
  assert.match(await (await get(`/items/${ITEM}/orcid`, cookie)).text(), /submission to ORCID was completed successfully/);
  historyStatus = 409;
  await post(`/items/${ITEM}/orcid`, cookie, { action: 'send', entry: '7' });
  assert.match(await (await get(`/items/${ITEM}/orcid`, cookie)).text(), /flash-error/);

  await post(`/items/${ITEM}/orcid`, cookie, { action: 'discard', entry: '7' });
  assert.equal(sent('DELETE', '/api/eperson/orcidqueues/7').length, 1);
  assert.equal((await post(`/items/${ITEM}/orcid`, cookie, { action: 'discard', entry: '../x' })).status, 400);

  await post(`/items/${ITEM}/orcid`, cookie, { action: 'unlink' });
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/eperson/profiles/${PROFILE}`).at(-1).text), [{ op: 'remove', path: '/orcid' }]);
});
