// Account features against a fake DSpace: the JSON Patch of the profile form,
// the end user agreement gate, impersonation (X-On-Behalf-Of), the e-mail
// token pages and the DSO selector.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  agreementOperations, passwordOperations, passwordProblem, profileOperations,
} from '../plugins/account/profile.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example',
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs']) {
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
  dspace.state.features = new Set();
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/profile' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, ...(cookie ? { Cookie: cookie } : {}) },
  body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];

test('profile: the operations Angular sends', () => {
  const metadata = {
    'eperson.firstname': [{ value: 'Ann' }],
    'eperson.lastname': [{ value: 'Lee' }],
    'eperson.phone': [{ value: '1' }, { value: '2' }],
  };
  assert.deepEqual(profileOperations(metadata, {
    'eperson.firstname': 'Anna', 'eperson.lastname': 'Lee', 'eperson.phone': '', 'eperson.language': 'pl',
  }), [
    { op: 'replace', path: '/metadata/eperson.firstname/0/value', value: 'Anna' },
    { op: 'remove', path: '/metadata/eperson.phone/1' },
    { op: 'remove', path: '/metadata/eperson.phone/0' },
    { op: 'add', path: '/metadata/eperson.language', value: [{ value: 'pl', language: null }] },
  ]);
  assert.deepEqual(passwordOperations('n', 'c'), [{ op: 'add', path: '/password', value: { new_password: 'n', current_password: 'c' } }]);
  assert.deepEqual(passwordOperations('n'), [{ op: 'add', path: '/password', value: { new_password: 'n' } }]);
  assert.deepEqual(agreementOperations({}), [{ op: 'add', path: '/metadata/dspace.agreements.end-user', value: [{ value: 'true' }] }]);
  assert.deepEqual(agreementOperations({ 'dspace.agreements.end-user': [{ value: 'false' }] }),
    [{ op: 'replace', path: '/metadata/dspace.agreements.end-user/0', value: { value: 'true' } }]);
  assert.equal(passwordProblem({ password: 'a', repeat: 'b', prefix: 'p.' }), 'p.error.matching-passwords');
  assert.equal(passwordProblem({ password: '', repeat: '', required: true, prefix: 'p.' }), 'p.error.empty-password');
  assert.equal(passwordProblem({ password: '', repeat: '', current: 'x', prefix: 'p.' }), 'profile.security.form.notifications.error.general');
  assert.equal(passwordProblem({ password: '', repeat: '', current: '', prefix: 'p.' }), null);
});

test('end user agreement: pages wait until it is accepted, then the user goes back', async () => {
  const cookie = await login();
  let r = await get('/profile', cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/info/end-user-agreement?redirect=%2Fprofile');
  r = await get('/info/end-user-agreement?redirect=%2Fprofile', cookie);
  const page = await r.text();
  assert.match(page, /action="\/_plain\/end-user-agreement"/);
  let patch = null;
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: dspace.state.person }));
  dspace.on(`PATCH /api/eperson/epersons/${ANN.uuid}`, (req, q) => {
    patch = q.json();
    return { json: dspace.state.person };
  });
  r = await post('/_plain/end-user-agreement', cookie, { _token: tokenOf(page), redirect: '/profile', accept: 'on' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/profile');
  assert.deepEqual(patch, [{ op: 'add', path: '/metadata/dspace.agreements.end-user', value: [{ value: 'true' }] }]);
  r = await get('/profile', cookie);
  assert.equal(r.status, 200);
});

test('profile: save sends the patch, the header shows the new name; errors come back in the form', async () => {
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  const cookie = await login();
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: dspace.state.person }));
  const patches = [];
  dspace.on(`PATCH /api/eperson/epersons/${ANN.uuid}`, (req, q) => {
    const ops = q.json();
    patches.push(ops);
    if (ops[0].path === '/password') {
      return ops[0].value.current_password === PASSWORD ? { json: dspace.state.person } : { status: 400, json: { message: 'Bad current password' } };
    }
    const person = structuredClone(dspace.state.person);
    person.metadata['eperson.firstname'] = [{ value: 'Anna' }];
    return { json: person };
  });
  let page = await (await get('/profile', cookie)).text();
  assert.match(page, /name="eperson.firstname"[^>]*value="Ann"/);
  const token = tokenOf(page);
  const base = { _token: token, 'eperson.firstname': 'Anna', 'eperson.lastname': 'Lee', 'eperson.phone': '', 'eperson.language': 'en' };
  let r = await post('/profile', cookie, base);
  assert.equal(r.status, 303);
  assert.deepEqual(patches.at(-1), [{ op: 'replace', path: '/metadata/eperson.firstname/0/value', value: 'Anna' }]);
  page = await (await get('/profile', cookie)).text();
  assert.match(page, /<summary>Anna Lee<\/summary>/);
  assert.match(page, /flash-success/);

  r = await post('/profile', cookie, { ...base, 'eperson.lastname': ' ' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Last Name is required/);
  r = await post('/profile', cookie, { ...base, 'eperson.firstname': 'Ann', password: 'n1', passwordrepeat: 'n2' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /The passwords do not match/);
  r = await post('/profile', cookie, { ...base, 'eperson.firstname': 'Ann', 'current-password': 'wrong', password: 'n1', passwordrepeat: 'n1' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Bad current password/);
  assert.deepEqual(patches.at(-1), [{ op: 'add', path: '/password', value: { new_password: 'n1', current_password: 'wrong' } }]);
});

test('impersonation: X-On-Behalf-Of on every REST request, banner, stop', async () => {
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  const BOB = { uuid: '22222222-2222-2222-2222-222222222222', email: 'bob@example.org',
    metadata: { 'eperson.firstname': [{ value: 'Bob' }], 'eperson.lastname': [{ value: 'Ray' }] } };
  dspace.on(`GET /api/eperson/epersons/${BOB.uuid}`, () => ({ json: BOB }));
  dspace.on('GET /api/authz/authorizations/search/object', (req, q) => {
    const ok = q.query.get('uri').endsWith(BOB.uuid) && q.query.get('feature') === 'loginOnBehalfOf' && q.user;
    return { json: { _embedded: { authorizations: ok ? [{ id: 'x', _embedded: { feature: { id: 'loginOnBehalfOf' } } }] : [] } } };
  });
  const cookie = await login();
  const page = await (await get('/subscriptions', cookie)).text();
  const token = tokenOf(page);
  let r = await post('/_plain/impersonate', cookie, { _token: token, eperson: ANN.uuid });
  assert.equal(r.status, 403); // not yourself
  r = await post('/_plain/impersonate', cookie, { _token: token, eperson: BOB.uuid, next: '/subscriptions' });
  assert.equal(r.status, 303);
  const before = dspace.state.requests.length;
  const as = await (await get('/subscriptions', cookie)).text();
  assert.match(as, /class="impersonating"/);
  assert.match(as, /<summary>Bob Ray<\/summary>/);
  const sent = dspace.state.requests.slice(before).filter((q) => q.user);
  assert.ok(sent.length > 0);
  assert.ok(sent.every((q) => q.headers['x-on-behalf-of'] === BOB.uuid));
  assert.ok(sent.some((q) => q.path === '/api/core/subscriptions/search/findByEPerson' && q.query.get('uuid') === BOB.uuid));
  r = await post('/_plain/impersonate/stop', cookie, { _token: token, next: '/subscriptions' });
  assert.equal(r.status, 303);
  const back = await (await get('/subscriptions', cookie)).text();
  assert.doesNotMatch(back, /class="impersonating"/);
  assert.match(back, /<summary>Ann Lee<\/summary>/);
});

test('forgot password and registration links: set the password, then logged in', async () => {
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  dspace.on('GET /api/eperson/registrations/search/findByToken', (req, q) => (q.query.get('token') === 'good'
    ? { json: { email: ANN.email, user: ANN.uuid, type: 'registration' } }
    : { status: 404, json: { message: 'not found' } }));
  let patched = null;
  dspace.on(`PATCH /api/eperson/epersons/${ANN.uuid}`, (req, q) => {
    patched = { token: q.query.get('token'), ops: q.json(), csrfOk: q.csrfOk };
    return { json: ANN };
  });
  let r = await get('/forgot/bad');
  assert.equal(r.status, 404);
  r = await get('/forgot/good');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /ann@example\.org/);
  r = await post('/forgot/good', null, { password: 'x1', passwordrepeat: 'x2' });
  assert.equal(r.status, 422);
  r = await post('/forgot/good', null, { password: PASSWORD, passwordrepeat: PASSWORD });
  assert.equal(r.status, 303);
  assert.deepEqual(patched, { token: 'good', ops: [{ op: 'add', path: '/password', value: { new_password: PASSWORD } }], csrfOk: true });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^plain_session=/);
  assert.match(await (await get('/', cookie)).text(), /<summary>Ann Lee<\/summary>/);

  let created = null;
  dspace.on('POST /api/eperson/epersons', (req, q) => {
    created = { token: q.query.get('token'), body: q.json() };
    return { status: 201, json: ANN };
  });
  r = await post('/register/good', null, { firstName: '', lastName: 'Lee', password: PASSWORD, passwordrepeat: PASSWORD });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Please fill in a First Name/);
  r = await post('/register/good', null, {
    firstName: 'Ann', lastName: 'Lee', contactPhone: '', language: 'pl', password: PASSWORD, passwordrepeat: PASSWORD,
  });
  assert.equal(r.status, 303);
  assert.equal(created.token, 'good');
  assert.deepEqual(created.body, {
    metadata: {
      'eperson.firstname': [{ value: 'Ann' }], 'eperson.lastname': [{ value: 'Lee' }],
      'eperson.phone': [{ value: '' }], 'eperson.language': [{ value: 'pl' }],
    },
    email: ANN.email, password: PASSWORD, canLogIn: true, requireCertificate: false,
  });
});

test('DSO selector: the authorized search, results linking to the target', async () => {
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  dspace.state.features = new Set(['isCommunityAdmin']);
  dspace.on('GET /api/core/communities/search/findAdminAuthorized', (req, q) => ({
    json: {
      _embedded: { communities: [{ uuid: 'c-1', name: `Found ${q.query.get('query')}`, _embedded: { parentCommunity: { name: 'Parent' } } }] },
      page: { number: 0, size: 10, totalElements: 1, totalPages: 1 },
    },
  }));
  const cookie = await login();
  const page = await (await get('/select/edit-community?query=abc', cookie)).text();
  assert.match(page, /<a href="http:\/\/ng\.example\/communities\/c-1\/edit">Found abc<\/a> <span class="muted">Parent<\/span>/);
  const r = await get('/select/edit-collection', cookie);
  assert.equal(r.status, 403); // isCollectionAdmin not granted
});

test('profile: groups of a collection or community show the role and its name, other groups their own name', async () => {
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
  const cookie = await login();
  const COL = '2a8d7840-74d8-4de9-9ed1-0ec0aa4828e6';
  const COM = '11111111-2222-3333-4444-555555555555';
  const GONE = '99999999-2222-3333-4444-555555555555';
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: dspace.state.person }));
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}/groups`, () => ({
    json: {
      _embedded: {
        groups: [
          { name: `COLLECTION_${COL}_WORKFLOW_ROLE_editor` }, { name: `COLLECTION_${COL}_SUBMIT` },
          { name: `COMMUNITY_${COM}_ADMIN` }, { name: `COLLECTION_${COL}_CUSTOM_ROLE` },
          { name: `COLLECTION_${GONE}_SUBMIT` }, { name: 'Administrator' },
        ],
      },
      page: { number: 0, totalPages: 1 },
    },
  }));
  const asked = [];
  dspace.on(`GET /api/core/collections/${COL}`, () => {
    asked.push(COL);
    return { json: { uuid: COL, type: 'collection', name: 'Books <i>' } };
  });
  dspace.on(`GET /api/core/communities/${COM}`, () => ({ json: { uuid: COM, type: 'community', name: 'Press' } }));
  dspace.on(`GET /api/core/collections/${GONE}`, () => ({ status: 404, json: {} }));
  const page = await (await get('/profile', cookie)).text();
  dspace.off(`GET /api/eperson/epersons/${ANN.uuid}/groups`);
  assert.match(page, new RegExp(`<li>Editors \\(accept, reject or edit metadata\\) — collection <a href="/collections/${COL}">Books &lt;i&gt;</a></li>`));
  assert.match(page, new RegExp(`<li>Submitters — collection <a href="/collections/${COL}">Books &lt;i&gt;</a></li>`));
  assert.match(page, new RegExp(`<li>Administrators — community <a href="/communities/${COM}">Press</a></li>`));
  assert.match(page, new RegExp(`<li>CUSTOM_ROLE — collection <a href="/collections/${COL}">`));
  assert.match(page, new RegExp(`<li>COLLECTION_${GONE}_SUBMIT</li>`)); // unreadable: the raw name
  assert.match(page, /<li>Administrator<\/li>/);
  assert.equal(asked.length, 1, 'each collection is read once');
});
