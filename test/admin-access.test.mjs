// Access control pages (plugins/admin-access) against a fake DSpace: the
// REST calls and bodies are the ones dspace-angular 10.1 sends.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';
import { epersonOperations } from '../plugins/admin-access/epeople.mjs';
import { groupOperations } from '../plugins/admin-access/groups.mjs';
import { bulkAccessFile } from '../plugins/admin-access/bulk.mjs';

const BOB = {
  uuid: '22222222-2222-2222-2222-222222222222',
  name: 'Bob Ray',
  email: 'bob@example.org',
  canLogIn: true,
  requireCertificate: false,
  metadata: { 'eperson.firstname': [{ value: 'Bob' }], 'eperson.lastname': [{ value: 'Ray' }] },
};
const GROUP = {
  uuid: '33333333-3333-3333-3333-333333333333', name: 'Editors', permanent: false, metadata: { 'dc.description': [{ value: 'd' }] },
};
const SUB = { uuid: '44444444-4444-4444-4444-444444444444', name: 'Sub', permanent: false, metadata: {} };

let dspace;
let site;
let objectFeatures; // uuid -> Set of features granted on it

before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: 'http://public.example/server', siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', endUserAgreement: false, limits: { formBytes: 1024 * 1024, fileBytes: 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/admin-common/index.mjs', '../plugins/admin-access/index.mjs']) {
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
  dspace.state.features = new Set(['administratorOf', 'canManageGroups']);
  objectFeatures = new Map([[BOB.uuid, new Set(['canDelete'])], [GROUP.uuid, new Set(['canDelete', 'canManageGroup'])]]);
  dspace.on('GET /api/authz/authorizations/search/object', (req, q) => {
    const uuid = q.query.get('uri').split('/').pop();
    const asked = q.query.get('feature');
    const granted = [...(objectFeatures.get(uuid) ?? [])].filter((f) => !asked || f === asked);
    return { json: { _embedded: { authorizations: granted.map((f) => ({ id: `x_${f}_y`, _embedded: { feature: { id: f } } })) } } };
  });
  dspace.on(`GET /api/eperson/epersons/${BOB.uuid}`, () => ({ json: BOB }));
  dspace.on(`GET /api/eperson/epersons/${BOB.uuid}/groups`, () => ({ json: { _embedded: { groups: [] }, page: { number: 0, size: 5, totalPages: 0, totalElements: 0 } } }));
  dspace.on(`GET /api/eperson/groups/${GROUP.uuid}`, () => ({ json: { ...GROUP, _embedded: { object: null } } }));
  dspace.on('GET /api/eperson/epersons/search/byEmail', () => ({ status: 204 }));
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
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const sent = (from, method, path) => dspace.state.requests.slice(from).filter((q) => q.method === method && q.path === path);

test('pure: the eperson and group patches Angular sends', () => {
  assert.deepEqual(epersonOperations(BOB, {
    firstName: 'Robert', lastName: 'Ray', email: 'r@example.org', canLogIn: false, requireCertificate: true,
  }), [
    { op: 'replace', path: '/metadata/eperson.firstname/0/value', value: 'Robert' },
    { op: 'replace', path: '/email', value: 'r@example.org' },
    { op: 'replace', path: '/certificate', value: true },
    { op: 'replace', path: '/canLogIn', value: false },
  ]);
  assert.deepEqual(epersonOperations({ ...BOB, metadata: {} }, { ...BOB, firstName: 'A', lastName: 'B' }), [
    { op: 'add', path: '/metadata/eperson.firstname', value: [{ value: 'A' }] },
    { op: 'add', path: '/metadata/eperson.lastname', value: [{ value: 'B' }] },
  ]);
  assert.deepEqual(groupOperations({ name: 'N', description: '' }), [
    { op: 'add', path: '/metadata/dc.description', value: '' },
    { op: 'replace', path: '/name', value: 'N' },
  ]);
  assert.deepEqual(bulkAccessFile({
    item: { enabled: true, mode: 'replace', rows: [{ name: 'embargo', startDate: '2027-01-02', endDate: '' }, { name: '' }] },
    bitstream: { enabled: false, mode: 'add', rows: [] },
  }), { item: { mode: 'replace', accessConditions: [{ name: 'embargo', startDate: '2027-01-02T00:00:00Z', endDate: null }] } });
});

test('e-people: list needs administratorOf; menu entries point here', async () => {
  dspace.state.features = new Set();
  const cookie = await login();
  assert.equal((await get('/access-control/epeople', cookie)).status, 403);
  dspace.state.features = new Set(['administratorOf', 'canManageGroups']);
  dspace.on('GET /api/eperson/epersons/search/byMetadata', (req, q) => {
    assert.equal(q.query.get('size'), '5');
    return { json: { _embedded: { epersons: [BOB] }, page: { number: 0, size: 5, totalPages: 1, totalElements: 1 } } };
  });
  const page = await (await get('/access-control/epeople?query=bob', cookie)).text();
  assert.match(page, /href="\/access-control\/epeople\/22222222-2222-2222-2222-222222222222\/edit"/);
  assert.match(page, /action="\/access-control\/epeople\/22222222-2222-2222-2222-222222222222\/delete"/); // canDelete
  assert.match(page, /href="\/access-control\/epeople" aria-current="page"/); // sidebar
  assert.match(page, /href="\/access-control\/groups"/);
  assert.match(page, /href="\/access-control\/bulk-access"/);
});

test('e-people: create posts Angular\'s body; a taken e-mail is refused', async () => {
  const cookie = await login();
  const token = tokenOf(await (await get('/access-control/epeople/create', cookie)).text());
  let created = null;
  dspace.on('POST /api/eperson/epersons', (req, q) => {
    created = q.json();
    return { status: 201, json: { ...created, uuid: '55555555-5555-5555-5555-555555555555' } };
  });
  let r = await post('/access-control/epeople/create', cookie, {
    _token: token, firstName: 'Cy', lastName: 'Do', email: 'cy@example.org', canLogIn: 'on',
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/access-control/epeople');
  assert.deepEqual(created, {
    metadata: { 'eperson.firstname': [{ value: 'Cy' }], 'eperson.lastname': [{ value: 'Do' }] },
    email: 'cy@example.org', canLogIn: true, requireCertificate: false,
  });
  dspace.on('GET /api/eperson/epersons/search/byEmail', () => ({ json: BOB }));
  created = null;
  r = await post('/access-control/epeople/create', cookie, { _token: token, firstName: 'B', lastName: 'R', email: BOB.email });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /This email is already taken/);
  assert.equal(created, null);
});

test('e-people: edit patches, reset password, delete with confirmation, impersonate button', async () => {
  objectFeatures.get(BOB.uuid).add('loginOnBehalfOf');
  const cookie = await login();
  const page = await (await get(`/access-control/epeople/${BOB.uuid}/edit`, cookie)).text();
  assert.match(page, /action="\/_plain\/impersonate"/);
  assert.match(page, /This EPerson is not a member of any groups/);
  const token = tokenOf(page);
  let patch = null;
  dspace.on(`PATCH /api/eperson/epersons/${BOB.uuid}`, (req, q) => {
    patch = q.json();
    return { json: BOB };
  });
  let r = await post(`/access-control/epeople/${BOB.uuid}/edit`, cookie, {
    _token: token, firstName: 'Bob', lastName: 'Rae', email: BOB.email, canLogIn: 'on',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(patch, [{ op: 'replace', path: '/metadata/eperson.lastname/0/value', value: 'Rae' }]);

  let registration = null;
  dspace.on('POST /api/eperson/registrations', (req, q) => {
    assert.equal(q.query.get('accountRequestType'), 'forgot');
    registration = q.json();
    return { status: 201, json: {} };
  });
  r = await post(`/access-control/epeople/${BOB.uuid}/reset`, cookie, { _token: token });
  assert.equal(r.status, 303);
  assert.deepEqual(registration, { email: BOB.email });

  const n = dspace.state.requests.length;
  dspace.on(`DELETE /api/eperson/epersons/${BOB.uuid}`, () => ({ status: 204 }));
  r = await post(`/access-control/epeople/${BOB.uuid}/delete`, cookie, { _token: token, from: 'form' });
  assert.equal(r.status, 200); // confirmation page without JavaScript
  assert.match(await r.text(), /name="_confirm" value="1"/);
  assert.equal(sent(n, 'DELETE', `/api/eperson/epersons/${BOB.uuid}`).length, 0);
  r = await post(`/access-control/epeople/${BOB.uuid}/delete`, cookie, { _token: token, from: 'form', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/access-control/epeople');
  assert.equal(sent(n, 'DELETE', `/api/eperson/epersons/${BOB.uuid}`).length, 1);
});

test('groups: create, edit patch, members and subgroups as uri-list / DELETE', async () => {
  const cookie = await login();
  dspace.on('GET /api/eperson/groups/search/byMetadata', () => ({ json: { _embedded: { groups: [] }, page: { totalElements: 0 } } }));
  const token = tokenOf(await (await get('/access-control/groups/create', cookie)).text());
  let body = null;
  dspace.on('POST /api/eperson/groups', (req, q) => {
    body = q.json();
    return { status: 201, json: { ...GROUP, uuid: GROUP.uuid } };
  });
  let r = await post('/access-control/groups/create', cookie, { _token: token, groupName: 'Editors', groupDescription: 'd' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), `/access-control/groups/${GROUP.uuid}/edit`);
  assert.deepEqual(body, { name: 'Editors', metadata: { 'dc.description': [{ value: 'd' }] } });

  const empty = { json: { _embedded: { epersons: [], groups: [] }, page: { number: 0, size: 5, totalPages: 0, totalElements: 0 } } };
  for (const path of [`/api/eperson/groups/${GROUP.uuid}/epersons`, `/api/eperson/groups/${GROUP.uuid}/subgroups`,
    '/api/eperson/epersons/search/isNotMemberOf', '/api/eperson/groups/search/isNotMemberOf']) {
    dspace.on(`GET ${path}`, () => empty);
  }
  const page = await (await get(`/access-control/groups/${GROUP.uuid}/edit`, cookie)).text();
  assert.match(page, /name="groupName"[^>]*value="Editors"/);
  let patch = null;
  dspace.on(`PATCH /api/eperson/groups/${GROUP.uuid}`, (req, q) => {
    patch = q.json();
    return { json: GROUP };
  });
  r = await post(`/access-control/groups/${GROUP.uuid}/edit`, cookie, { _token: token, groupName: 'Editors 2', groupDescription: 'x' });
  assert.equal(r.status, 303);
  assert.deepEqual(patch, [
    { op: 'add', path: '/metadata/dc.description', value: 'x' },
    { op: 'replace', path: '/name', value: 'Editors 2' },
  ]);

  const n = dspace.state.requests.length;
  dspace.on(`POST /api/eperson/groups/${GROUP.uuid}/epersons`, () => ({ status: 204 }));
  dspace.on(`DELETE /api/eperson/groups/${GROUP.uuid}/epersons/${BOB.uuid}`, () => ({ status: 204 }));
  dspace.on(`POST /api/eperson/groups/${GROUP.uuid}/subgroups`, () => ({ status: 204 }));
  dspace.on(`DELETE /api/eperson/groups/${GROUP.uuid}/subgroups/${SUB.uuid}`, () => ({ status: 204 }));
  r = await post(`/access-control/groups/${GROUP.uuid}/members/add`, cookie, { _token: token, id: BOB.uuid, name: 'Bob' });
  assert.equal(r.status, 303);
  const [add] = sent(n, 'POST', `/api/eperson/groups/${GROUP.uuid}/epersons`);
  assert.equal(add.headers['content-type'], 'text/uri-list');
  assert.equal(add.text, `http://public.example/server/api/eperson/epersons/${BOB.uuid}`);
  await post(`/access-control/groups/${GROUP.uuid}/members/remove`, cookie, { _token: token, id: BOB.uuid, name: 'Bob' });
  assert.equal(sent(n, 'DELETE', `/api/eperson/groups/${GROUP.uuid}/epersons/${BOB.uuid}`).length, 1);
  await post(`/access-control/groups/${GROUP.uuid}/subgroups/add`, cookie, { _token: token, id: SUB.uuid, name: 'Sub' });
  assert.equal(sent(n, 'POST', `/api/eperson/groups/${GROUP.uuid}/subgroups`)[0].text, `http://public.example/server/api/eperson/groups/${SUB.uuid}`);
  await post(`/access-control/groups/${GROUP.uuid}/subgroups/add`, cookie, { _token: token, id: GROUP.uuid, name: 'self' });
  assert.equal(sent(n, 'POST', `/api/eperson/groups/${GROUP.uuid}/subgroups`).length, 1); // not itself
  await post(`/access-control/groups/${GROUP.uuid}/subgroups/remove`, cookie, { _token: token, id: SUB.uuid, name: 'Sub' });
  assert.equal(sent(n, 'DELETE', `/api/eperson/groups/${GROUP.uuid}/subgroups/${SUB.uuid}`).length, 1);
});

test('groups: a role group of a collection is read-only; no canManageGroup gives 403', async () => {
  const cookie = await login();
  const empty = { json: { _embedded: { epersons: [], groups: [] }, page: { totalElements: 0 } } };
  for (const path of [`/api/eperson/groups/${GROUP.uuid}/epersons`, `/api/eperson/groups/${GROUP.uuid}/subgroups`,
    '/api/eperson/epersons/search/isNotMemberOf', '/api/eperson/groups/search/isNotMemberOf']) {
    dspace.on(`GET ${path}`, () => empty);
  }
  dspace.on(`GET /api/eperson/groups/${GROUP.uuid}`, () => ({
    json: { ...GROUP, _embedded: { object: { uuid: '66666666-6666-6666-6666-666666666666', type: 'collection', name: 'Theses' } } },
  }));
  const page = await (await get(`/access-control/groups/${GROUP.uuid}/edit`, cookie)).text();
  assert.match(page, /href='\/collections\/66666666-6666-6666-6666-666666666666\/edit\/roles'/);
  assert.match(page, /name="groupName"[^>]*readonly/);
  assert.doesNotMatch(page, /action="\/access-control\/groups\/33333333-3333-3333-3333-333333333333\/delete"/);
  const token = tokenOf(page);
  assert.equal((await post(`/access-control/groups/${GROUP.uuid}/edit`, cookie, { _token: token, groupName: 'x' })).status, 403);
  objectFeatures.set(GROUP.uuid, new Set());
  assert.equal((await get(`/access-control/groups/${GROUP.uuid}/edit`, cookie)).status, 403);
});

test('bulk access: the script gets -f data.json, -u per object and Angular\'s JSON', async () => {
  const cookie = await login();
  dspace.on('GET /api/config/bulkaccessconditionoptions/default', () => ({
    json: {
      itemAccessConditionOptions: [{ name: 'openaccess' }, { name: 'embargo', hasStartDate: true, maxStartDate: '2030-01-01' }],
      bitstreamAccessConditionOptions: [{ name: 'openaccess' }, { name: 'lease', hasEndDate: true }],
    },
  }));
  dspace.on('GET /api/discover/search/objects', () => ({ json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { totalElements: 0 } } } } }));
  const page = await (await get(`/access-control/bulk-access?sel=${BOB.uuid}`, cookie)).text();
  assert.match(page, /Current selection\(1\)/);
  // the options by their labels, the names stay the values
  assert.match(page, /<option value="openaccess">Open access<\/option><option value="embargo">Embargo \(from date\)<\/option>/);
  assert.match(page, /<option value="lease">Lease \(until date\)<\/option>/);
  assert.match(page, /\(Embargo \(from date\)\)<\/span>/);
  const polish = await (await fetch(`${site.base}/access-control/bulk-access?sel=${BOB.uuid}`, { headers: { Cookie: cookie, 'Accept-Language': 'pl' } })).text();
  assert.match(polish, /<option value="openaccess">Dostęp otwarty<\/option><option value="embargo">Embargo \(od daty\)<\/option>/);
  assert.match(polish, /<option value="lease">Dostęp czasowy \(do daty\)<\/option>/);
  const token = tokenOf(page);
  let multipart = null;
  dspace.on('POST /api/system/scripts/bulk-access-control/processes', (req, q) => {
    multipart = q.text;
    return { status: 201, json: { processId: 77 } };
  });
  const r = await post('/access-control/bulk-access', cookie, new URLSearchParams([
    ['_token', token], ['sel', BOB.uuid], ['sel', GROUP.uuid],
    ['item', 'on'], ['item_mode', 'replace'],
    ['item_name', 'embargo'], ['item_start', '2027-05-31'], ['item_end', '2028-01-01'],
    ['item_name', ''], ['item_start', ''], ['item_end', ''],
    ['bitstream', 'on'], ['bitstream_mode', 'add'], ['bitstream_name', 'lease'], ['bitstream_start', ''], ['bitstream_end', '2027-02-01'],
  ]));
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/processes/77');
  const properties = JSON.parse(/name="properties"\r\n\r\n(.*)\r\n/.exec(multipart)[1]);
  assert.deepEqual(properties, [{ name: '-f', value: 'data.json' }, { name: '-u', value: BOB.uuid }, { name: '-u', value: GROUP.uuid }]);
  assert.match(multipart, /name="file"; filename="data.json"\r\nContent-Type: application\/json/);
  const json = JSON.parse(/filename="data.json"\r\nContent-Type: application\/json\r\n\r\n([\s\S]*?)\r\n--/.exec(multipart)[1]);
  assert.deepEqual(json, {
    item: { mode: 'replace', accessConditions: [{ name: 'embargo', startDate: '2027-05-31T00:00:00Z', endDate: null }] },
    bitstream: { constraints: { uuid: [] }, mode: 'add', accessConditions: [{ name: 'lease', startDate: null, endDate: '2027-02-01T00:00:00Z' }] },
  });
  // nothing selected: the page again with the problem, no script
  const again = await post('/access-control/bulk-access', cookie, { _token: token, item: 'on', item_name: 'openaccess' });
  assert.equal(again.status, 422);
});
