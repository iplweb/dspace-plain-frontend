// Editing outside submission against a fake DSpace: the pure helpers (JSON
// Patch, script parameters, queries) and the REST calls the pages send, which
// must be the ones dspace-angular sends.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { comcolOperations, readComcolForm } from '../plugins/edit-community/comcol.mjs';
import { itemMapperQuery } from '../plugins/edit-collection/mapper.mjs';
import { harvesterBody, setId } from '../plugins/edit-collection/source.mjs';
import { firstValueOperations, isIiif } from '../plugins/edit-bitstream/index.mjs';
import { moveOperation, removeOperations } from '../plugins/edit-item/bitstreams.mjs';
import { excludeQuery } from '../plugins/edit-item/mapper.mjs';
import { buildPatch, parseForm as parseMetadataForm } from '../plugins/edit-item/patch.mjs';
import { copyVirtualMetadata } from '../plugins/edit-item/relationships.mjs';
import { bulkAccessFile } from '../plugins/edit-item/tasks.mjs';
import { epersonName, policyOperations } from '../plugins/resource-policies/index.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const COM = '22222222-2222-2222-2222-222222222222';
const COL = '33333333-3333-3333-3333-333333333333';
const ITEM = '44444444-4444-4444-4444-444444444444';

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
    '../plugins/edit-item/index.mjs', '../plugins/edit-bitstream/index.mjs', '../plugins/resource-policies/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/edit-community/index.mjs', '../plugins/edit-collection/index.mjs']) {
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
  dspace.state.requests.length = 0;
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
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
async function post(path, cookie, fields, from = path) {
  const token = tokenOf(await (await get(from, cookie)).text());
  return fetch(`${site.base}${path}`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams({ _token: token, ...fields }),
  });
}
const sent = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);

function community(extra = {}) {
  return {
    uuid: COM, id: COM, type: 'community', name: 'Com', metadata: { 'dc.title': [{ value: 'Com' }] },
    _links: { adminGroup: { href: `${dspace.rest}/api/core/communities/${COM}/adminGroup` } }, ...extra,
  };
}
function collection() {
  return {
    uuid: COL, id: COL, type: 'collection', name: 'Col', metadata: { 'dc.title': [{ value: 'Col' }] },
    _links: {
      adminGroup: { href: `${dspace.rest}/api/core/collections/${COL}/adminGroup` },
      submittersGroup: { href: `${dspace.rest}/api/core/collections/${COL}/submittersGroup` },
      itemReadGroup: { href: `${dspace.rest}/api/core/collections/${COL}/itemReadGroup` },
      bitstreamReadGroup: { href: `${dspace.rest}/api/core/collections/${COL}/bitstreamReadGroup` },
      workflowGroups: [{ name: 'reviewer', href: `${dspace.rest}/api/core/collections/${COL}/workflowGroups/reviewer` }],
    },
  };
}

test('comcol form: replace operations for changed fields, validation', () => {
  const dso = { metadata: { 'dc.title': [{ value: 'A' }], 'dc.rights': [{ value: 'R' }] } };
  assert.deepEqual(comcolOperations(dso, { 'dc.title': 'B', 'dc.rights': 'R', 'dc.description': '' }), [
    { op: 'replace', path: '/metadata/dc.title', value: { value: 'B', language: null } },
  ]);
  assert.deepEqual(comcolOperations(dso, { 'dc.rights': '' }), [
    { op: 'replace', path: '/metadata/dc.rights', value: { value: '', language: null } },
  ]);
  const empty = readComcolForm('community', new URLSearchParams({ 'dc.title': ' ' }));
  assert.equal(empty.errors['dc.title'], 'ng:community.form.errors.title.required');
  const col = readComcolForm('collection', new URLSearchParams({ 'dc.title': 'C', 'dspace.submission.definition': 'x' }),
    { entityTypes: ['Publication'], definitions: ['traditional'] });
  assert.ok(!col.errors['dspace.entity.type'] && col.errors['dspace.submission.definition']);
  // nothing chosen (a collection without these fields): no error, and saving
  // the other fields does not set them (Angular's selects are not required)
  const none = readComcolForm('collection', new URLSearchParams({ 'dc.title': 'C', 'dspace.entity.type': '', 'dspace.submission.definition': '' }),
    { entityTypes: ['Journal', 'Publication'], definitions: ['Dataset', 'traditional'], current: { metadata: { 'dc.title': [{ value: 'C' }] } } });
  assert.deepEqual(none.errors, {});
  assert.deepEqual(comcolOperations({ metadata: { 'dc.title': [{ value: 'C' }] } }, none.values),
    [{ op: 'replace', path: '/metadata/dspace.workspace.shared', value: { value: 'false', language: null } }]);
  // a set entity type cannot change (the select is disabled)
  const fixed = readComcolForm('collection', new URLSearchParams({ 'dc.title': 'C', 'dspace.entity.type': 'Person', 'dspace.submission.definition': 'traditional' }),
    { entityTypes: ['Person', 'Publication'], definitions: ['traditional'], current: { metadata: { 'dspace.entity.type': [{ value: 'Publication' }] } } });
  assert.equal(fixed.values['dspace.entity.type'], 'Publication');
  assert.equal(fixed.values['dspace.workspace.shared'], 'false');
});

test('helpers: harvester, mapper queries, bitstream and policy patches', () => {
  assert.equal(setId(''), 'all');
  assert.deepEqual(harvesterBody({ enabled: false }), { harvest_type: 'NONE', oai_source: null, oai_set_id: null, metadata_config_id: null });
  assert.deepEqual(harvesterBody({ enabled: true, harvestType: 'METADATA_ONLY', oaiSource: 'http://o', oaiSetId: '', metadataConfigId: 'dc' }),
    { harvest_type: 'METADATA_ONLY', oai_source: 'http://o', oai_set_id: 'all', metadata_config_id: 'dc' });
  assert.equal(itemMapperQuery('c1', ''), '-location.coll:"c1"');
  assert.equal(itemMapperQuery('c1', 'x'), '-location.coll:"c1" AND x');
  assert.ok(excludeQuery('x', ['a']).includes('x'));
  assert.deepEqual(moveOperation(2, 0), { op: 'move', from: '/_links/bitstreams/2/href', path: '/_links/bitstreams/0/href' });
  assert.deepEqual(removeOperations(['a']), [{ op: 'remove', path: '/bitstreams/a' }]);
  assert.deepEqual(firstValueOperations({ 'dc.title': [{ value: 'a' }], 'dc.description': [{ value: 'd' }] },
    { 'dc.title': 'b', 'dc.description': '', 'dc.source': undefined }), [
    { op: 'replace', path: '/metadata/dc.title/0/value', value: 'b' },
    { op: 'remove', path: '/metadata/dc.description' },
  ]);
  assert.equal(isIiif({ metadata: { 'dspace.iiif.enabled': [{ value: 'true' }] } }, { name: 'ORIGINAL' }, { mimetype: 'image/png' }), true);
  assert.equal(isIiif({ metadata: {} }, { name: 'ORIGINAL' }, { mimetype: 'image/png' }), false);
  assert.deepEqual(policyOperations({ name: 'a', startDate: '2026-01-01T00:00:00Z', action: 'READ' },
    { name: '', startDate: '2026-01-02', endDate: '2027-01-01', action: 'WRITE' }), [
    { op: 'remove', path: '/name' },
    { op: 'replace', path: '/startDate', value: '2026-01-02' },
    { op: 'add', path: '/endDate', value: '2027-01-01' },
    { op: 'replace', path: '/action', value: 'WRITE' },
  ]);
  assert.equal(epersonName({ metadata: { 'eperson.firstname': [{ value: 'Ann' }], 'eperson.lastname': [{ value: 'Lee' }] } }), 'Lee, Ann');
  assert.equal(copyVirtualMetadata(true, false), 'left');
  assert.equal(copyVirtualMetadata(false, false), 'none');
  const file = bulkAccessFile({
    item: { toggleStatus: true, accessMode: 'replace', rows: [{ name: 'embargo', startDate: '2027-01-01', endDate: '' }] },
    bitstream: { toggleStatus: false },
  });
  assert.equal(file.item.mode, 'replace');
  assert.equal(file.item.accessConditions[0].startDate, '2027-01-01T00:00:00Z');
  assert.equal(file.bitstream, undefined);
});

test('edit pages need a login and administratorOf', async () => {
  dspace.on(`GET /api/core/communities/${COM}`, () => ({ json: community() }));
  const anon = await get(`/communities/${COM}/edit/metadata`);
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /\/login/);
  const cookie = await login();
  dspace.state.features = new Set();
  assert.equal((await get(`/communities/${COM}/edit/metadata`, cookie)).status, 403);
  dspace.state.features = new Set(['administratorOf']);
  const page = await (await get(`/communities/${COM}/edit/metadata`, cookie)).text();
  for (const tab of ['metadata', 'roles', 'curate', 'access-control', 'authorizations']) {
    assert.match(page, new RegExp(`href="/communities/${COM}/edit/${tab}"`));
  }
  assert.match(page, new RegExp(`href="/communities/${COM}/delete"`));
});

test('community metadata: PATCH with replace operations', async () => {
  dspace.on(`GET /api/core/communities/${COM}`, () => ({ json: community() }));
  dspace.on(`PATCH /api/core/communities/${COM}`, () => ({ json: community() }));
  const cookie = await login();
  const path = `/communities/${COM}/edit/metadata`;
  const token = tokenOf(await (await get(path, cookie)).text());
  const form = new FormData();
  form.append('_token', token);
  form.append('dc.title', 'New');
  form.append('dc.description', '<p>x</p>');
  const r = await fetch(`${site.base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: form });
  assert.equal(r.status, 303);
  const [patch] = sent('PATCH', `/api/core/communities/${COM}`);
  assert.deepEqual(JSON.parse(patch.text), [
    { op: 'replace', path: '/metadata/dc.title', value: { value: 'New', language: null } },
    { op: 'replace', path: '/metadata/dc.description', value: { value: '<p>x</p>', language: null } },
  ]);
});

test('create a sub-community: POST with parent, then the logo', async () => {
  dspace.state.features = new Set(['isCommunityAdmin']);
  dspace.on(`GET /api/core/communities/${COM}`, () => ({ json: community() }));
  dspace.on('POST /api/core/communities', () => ({ status: 201, json: { uuid: '55555555-5555-5555-5555-555555555555', type: 'community', name: 'Sub' } }));
  dspace.on('POST /api/core/communities/55555555-5555-5555-5555-555555555555/logo', () => ({ status: 201, json: { uuid: 'l' } }));
  const cookie = await login();
  const path = `/communities/create?parent=${COM}`;
  const token = tokenOf(await (await get(path, cookie)).text());
  const form = new FormData();
  form.append('_token', token);
  form.append('dc.title', 'Sub');
  form.append('logo', new Blob([Buffer.from('PNG')], { type: 'image/png' }), 'logo.png');
  const r = await fetch(`${site.base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: form });
  assert.equal(r.status, 303);
  const [create] = sent('POST', '/api/core/communities');
  assert.equal(create.query.get('parent'), COM);
  assert.deepEqual(JSON.parse(create.text).metadata, { 'dc.title': [{ value: 'Sub', language: null }] });
  const [logo] = sent('POST', '/api/core/communities/55555555-5555-5555-5555-555555555555/logo');
  assert.match(logo.text, /name="file"; filename="logo.png"/);
});

test('roles: create and delete the group through the role link', async () => {
  dspace.on(`GET /api/core/collections/${COL}`, () => ({ json: collection() }));
  dspace.on(`GET /api/core/collections/${COL}/adminGroup`, () => ({ status: 204 }));
  dspace.on(`GET /api/core/collections/${COL}/itemReadGroup`, () => ({ json: { id: 'anon', name: 'Anonymous' } }));
  dspace.on(`GET /api/core/collections/${COL}/submittersGroup`, () => ({ json: { id: 'g1', name: 'COLLECTION_SUBMIT' } }));
  dspace.on(`POST /api/core/collections/${COL}/adminGroup`, () => ({ status: 201, json: { id: 'g2' } }));
  dspace.on(`DELETE /api/core/collections/${COL}/submittersGroup`, () => ({ status: 204 }));
  const cookie = await login();
  const path = `/collections/${COL}/edit/roles`;
  const page = await (await get(path, cookie)).text();
  assert.match(page, /Default read for incoming items is currently set to Anonymous/);
  assert.match(page, /Restrict/);
  assert.match(page, /\/access-control\/groups\/g1/);
  assert.match(page, /Reviewers/);
  assert.equal((await post(path, cookie, { role: 'collection-admin', op: 'create' })).status, 303);
  assert.deepEqual(JSON.parse(sent('POST', `/api/core/collections/${COL}/adminGroup`)[0].text),
    { metadata: { 'dc.description': [{ value: 'Col collection-admin group' }] } });
  // delete asks first, then sends DELETE
  const ask = await post(path, cookie, { role: 'submitters', op: 'delete', groupName: 'COLLECTION_SUBMIT' });
  assert.equal(ask.status, 200);
  assert.equal(sent('DELETE', `/api/core/collections/${COL}/submittersGroup`).length, 0);
  assert.equal((await post(path, cookie, { role: 'submitters', op: 'delete', _confirm: '1' })).status, 303);
  assert.equal(sent('DELETE', `/api/core/collections/${COL}/submittersGroup`).length, 1);
});

test('content source: PUT harvester settings and the harvest script', async () => {
  dspace.on(`GET /api/core/collections/${COL}`, () => ({ json: collection() }));
  dspace.on(`GET /api/core/collections/${COL}/harvester`, () => ({
    json: { harvest_type: 'METADATA_ONLY', oai_source: 'http://o', oai_set_id: 'all', metadata_config_id: 'dc', _embedded: { harvestermetadata: { configs: [{ id: 'dc', label: 'DC' }] } } },
  }));
  dspace.on(`PUT /api/core/collections/${COL}/harvester`, () => ({ json: {} }));
  dspace.on('POST /api/system/scripts/harvest/processes', () => ({ status: 202, json: { processId: 7 } }));
  const cookie = await login();
  const path = `/collections/${COL}/edit/source`;
  const invalid = await post(path, cookie, { enabled: 'on', oaiSource: '', op: 'save' });
  assert.equal(invalid.status, 422);
  assert.equal((await post(path, cookie, { enabled: 'on', oaiSource: 'http://p', oaiSetId: 's', metadataConfigId: 'dc', harvestType: 'METADATA_AND_REF', op: 'save' })).status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', `/api/core/collections/${COL}/harvester`)[0].text),
    { harvest_type: 'METADATA_AND_REF', oai_source: 'http://p', oai_set_id: 's', metadata_config_id: 'dc' });
  assert.equal((await post(path, cookie, { op: 'reset' })).status, 303);
  const script = sent('POST', '/api/system/scripts/harvest/processes')[0].text;
  assert.match(script, /\[\{"name":"-o"\},\{"name":"-c","value":"33333333-3333-3333-3333-333333333333"\}\]/);
});

test('item template: create, then DELETE on itemtemplates after confirming', async () => {
  dspace.on(`GET /api/core/collections/${COL}`, () => ({ json: collection() }));
  let template = null;
  dspace.on(`GET /api/core/collections/${COL}/itemtemplate`, () => (template ? { json: template } : { status: 404, json: {} }));
  dspace.on(`POST /api/core/collections/${COL}/itemtemplate`, () => {
    template = { uuid: ITEM, id: ITEM, type: 'itemtemplate', metadata: {} };
    return { status: 201, json: template };
  });
  dspace.on(`DELETE /api/core/itemtemplates/${ITEM}`, () => ({ status: 204 }));
  const cookie = await login();
  const edit = `/collections/${COL}/edit/metadata`;
  assert.match(await (await get(edit, cookie)).text(), /itemtemplate\/create/);
  const created = await post(`/collections/${COL}/itemtemplate/create`, cookie, {}, edit);
  assert.equal(created.headers.get('location'), `/collections/${COL}/itemtemplate`);
  assert.equal(JSON.parse(sent('POST', `/api/core/collections/${COL}/itemtemplate`)[0].text).type, 'item');
  assert.equal((await post(`/collections/${COL}/itemtemplate/delete`, cookie, {}, edit)).status, 200);
  assert.equal((await post(`/collections/${COL}/itemtemplate/delete`, cookie, { _confirm: '1' }, edit)).status, 303);
  assert.equal(sent('DELETE', `/api/core/itemtemplates/${ITEM}`).length, 1);
});

test('collection item mapper: map by uri-list, unmap by DELETE', async () => {
  dspace.on(`GET /api/core/collections/${COL}`, () => ({ json: collection() }));
  dspace.on(`POST /api/core/items/${ITEM}/mappedCollections`, () => ({ status: 204 }));
  dspace.on(`DELETE /api/core/items/${ITEM}/mappedCollections/${COL}`, () => ({ status: 204 }));
  const cookie = await login();
  const path = `/collections/${COL}/edit/mapper`;
  assert.equal((await post(path, cookie, { op: 'map', id: ITEM })).status, 303);
  const [map] = sent('POST', `/api/core/items/${ITEM}/mappedCollections`);
  assert.match(map.headers['content-type'], /text\/uri-list/);
  assert.match(map.text, new RegExp(`/api/core/collections/${COL}$`));
  assert.equal((await post(path, cookie, { op: 'browse', id: ITEM })).status, 303);
  assert.equal(sent('DELETE', `/api/core/items/${ITEM}/mappedCollections/${COL}`).length, 1);
  // a tab of the collection's edit page, as in Angular
  dspace.on(`GET /api/core/collections/${COL}/mappedItems`, () => ({ json: { _embedded: { mappedItems: [] }, page: { number: 0, totalPages: 1 } } }));
  const page = await (await get(path, cookie)).text();
  assert.match(page, /<a href="[^"]*\/edit\/mapper" data-tab="mapper" aria-current="page">/);
  assert.match(page, /data-tab="source"/);
});

test('delete a collection: the object-deletion script', async () => {
  dspace.on(`GET /api/core/collections/${COL}`, () => ({ json: collection() }));
  dspace.on('POST /api/system/scripts/object-deletion/processes', () => ({ status: 202, json: { processId: 9 } }));
  const cookie = await login();
  const r = await post(`/collections/${COL}/delete`, cookie, { _confirm: '1' });
  assert.equal(r.status, 303);
  assert.match(sent('POST', '/api/system/scripts/object-deletion/processes')[0].text, /\[\{"name":"-i","value":"33333333-3333-3333-3333-333333333333"\}\]/);
});

test('request a copy: grant sends PUT itemrequests with the decision', async () => {
  const token = 'abcdef0123456789';
  dspace.on(`GET /api/tools/itemrequests/${token}`, () => ({ json: { token, itemId: ITEM, requestName: 'Bob', allfiles: true } }));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: { uuid: ITEM, id: ITEM, type: 'item', name: 'Paper', metadata: { 'dc.title': [{ value: 'Paper' }] } } }));
  dspace.on(`PUT /api/tools/itemrequests/${token}`, () => ({ json: {} }));
  const cookie = await login();
  const overview = await (await get(`/request-a-copy/${token}`, cookie)).text();
  assert.match(overview, new RegExp(`/request-a-copy/${token}/grant`));
  const empty = await post(`/request-a-copy/${token}/grant`, cookie, { subject: '', message: 'm' });
  assert.equal(empty.status, 422);
  const r = await post(`/request-a-copy/${token}/deny`, cookie, { subject: 'No', message: 'Sorry' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', `/api/tools/itemrequests/${token}`)[0].text), {
    acceptRequest: false, responseMessage: 'Sorry', subject: 'No', suggestOpenAccess: false, accessPeriod: null,
  });
});

test('anonymous community and collection pages do not ask for edit features', async () => {
  dspace.state.requests.length = 0;
  await get(`/communities/${COM}`);
  assert.equal(dspace.state.requests.filter((r) => r.path.startsWith('/api/authz')).length, 0);
});

function item(extra = {}) {
  return { uuid: ITEM, id: ITEM, type: 'item', name: 'Paper', inArchive: true, withdrawn: false, metadata: { 'dc.title': [{ value: 'Paper' }] }, ...extra };
}

test('item status: withdraw PATCHes /withdrawn, move PUTs owningCollection', async () => {
  dspace.state.features = new Set(['withdrawItem', 'canMove', 'canEditItem']);
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ _embedded: { owningCollection: collection() } }) }));
  dspace.on(`PATCH /api/core/items/${ITEM}`, () => ({ json: item({ withdrawn: true }) }));
  dspace.on(`PUT /api/core/items/${ITEM}/owningCollection`, () => ({ json: {} }));
  const cookie = await login();
  // breadcrumbs as Angular's: community, collection, item, "Edit item"
  const withParent = { ...collection(), _embedded: { parentCommunity: { uuid: COM, type: 'community', name: 'Faculty' } } };
  dspace.on(`GET /api/core/items/${ITEM}`, (req, q) => ({ json: item(q.query.get('embed') === 'owningCollection/parentCommunity/parentCommunity' ? { _embedded: { owningCollection: withParent } } : {}) }));
  const status = await (await get(`/items/${ITEM}/edit/status`, cookie)).text();
  assert.match(status, new RegExp(`href="/communities/${COM}">Faculty</a>[\\s\\S]*href="/collections/${COL}">Col</a>[\\s\\S]*>Paper</a>`));
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ _embedded: { owningCollection: collection() } }) }));
  const r = await post(`/items/${ITEM}/edit/withdraw`, cookie, {});
  assert.equal(r.headers.get('location'), `/items/${ITEM}/edit/status`);
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/core/items/${ITEM}`)[0].text), [{ op: 'replace', path: '/withdrawn', value: true }]);
  const target = '66666666-6666-6666-6666-666666666666';
  assert.equal((await post(`/items/${ITEM}/edit/move`, cookie, { collection: target, inheritPolicies: 'on' })).status, 303);
  const [move] = sent('PUT', `/api/core/items/${ITEM}/owningCollection`);
  assert.equal(move.query.get('inheritPolicies'), 'true');
  assert.match(move.text, new RegExp(`/api/core/collections/${target}$`));
});

test('item access control: the access condition options by their labels in the page\'s language', async () => {
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ _embedded: { owningCollection: collection() } }) }));
  dspace.on(`GET /api/core/items/${ITEM}/bundles`, () => ({ json: { _embedded: { bundles: [] } } }));
  dspace.on('GET /api/config/bulkaccessconditionoptions/default', () => ({
    json: {
      itemAccessConditionOptions: [{ name: 'openaccess' }, { name: 'administrator' }, { name: 'embargo', hasStartDate: true }],
      bitstreamAccessConditionOptions: [{ name: 'lease', hasEndDate: true }, { name: 'restricted' }, { name: 'campus-only' }],
    },
  }));
  const cookie = await login();
  const page = await (await fetch(`${site.base}/items/${ITEM}/edit/access-control`, { headers: { Cookie: cookie, 'Accept-Language': 'pl' } })).text();
  const labels = [...page.matchAll(/<option value="([a-z-]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => `${m[1]}=${m[2]}`);
  for (const pair of ['openaccess=Dostęp otwarty', 'administrator=Tylko administrator', 'embargo=Embargo (od daty)',
    'lease=Dostęp czasowy (do daty)', 'restricted=Dostęp ograniczony', 'campus-only=campus-only']) {
    assert.ok(labels.includes(pair), `${pair} in ${labels}`);
  }
});

test('item bitstreams: removing sends one PATCH on /bitstreams', async () => {
  dspace.state.features = new Set(['canEditItem', 'canManageBitstreamBundles']);
  const bs = '77777777-7777-7777-7777-777777777777';
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item() }));
  dspace.on(`GET /api/core/items/${ITEM}/bundles`, () => ({
    json: { _embedded: { bundles: [{ uuid: 'b1', id: 'b1', name: 'ORIGINAL', _embedded: { bitstreams: { _embedded: { bitstreams: [{ uuid: bs, id: bs, name: 'a.txt', sizeBytes: 1 }] }, page: { totalPages: 1, number: 0 } } } }] } },
  }));
  dspace.on('PATCH /api/core/bitstreams', () => ({ status: 204 }));
  const cookie = await login();
  const r = await post(`/items/${ITEM}/edit/bitstreams`, cookie, { remove: bs, op: 'save' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', '/api/core/bitstreams')[0].text), [{ op: 'remove', path: `/bitstreams/${bs}` }]);
});

test('item metadata: security level changes are one more replace, as dso-edit-metadata-form', () => {
  const security = { metadataSecurityDefault: [0], metadataCustomSecurity: { 'dc.subject': [0, 1, 2] } };
  const metadata = {
    'dc.subject': [{ value: 'a', securityLevel: 0 }, { value: 'b', securityLevel: 1 }],
    'dc.title': [{ value: 'T' }],
  };
  const form = new URLSearchParams([
    ['m.dc.subject.0.value', 'a'], ['m.dc.subject.0.security', '2'],
    ['m.dc.subject.1.value', 'b2'], ['m.dc.subject.1.security', '1'],
    ['m.dc.title.0.value', 'T'], ['m.dc.title.0.security', '2'], // no switch for dc.title: ignored
    ['n.0.field', 'dc.subject'], ['n.0.value', 'c'], ['n.0.security', '1'],
  ]);
  const { operations, errors } = buildPatch(metadata, parseMetadataForm(form), { security });
  assert.deepEqual(errors, []);
  assert.deepEqual(operations, [
    { op: 'replace', path: '/metadata/dc.subject/0', value: { securityLevel: 2, value: 'a', language: null, authority: null, confidence: -1 } },
    { op: 'replace', path: '/metadata/dc.subject/1', value: { value: 'b2', language: null, authority: null, confidence: -1, securityLevel: 1 } },
    { op: 'add', path: '/metadata/dc.subject/-', value: { value: 'c', language: null, authority: null, confidence: -1, securityLevel: 1 } },
  ]);
  // a switch left at the level it was shown with sends nothing (Angular: no changeSecurityLevel event):
  // a stored value without a level, and a new value at the most restricted level
  const untouched = buildPatch({ 'dc.subject': [{ value: 'a', securityLevel: null }] }, parseMetadataForm(new URLSearchParams([
    ['m.dc.subject.0.value', 'a'], ['m.dc.subject.0.security', '0'], ['m.dc.subject.0.security0', '0'],
    ['n.0.field', 'dc.subject'], ['n.0.value', 'c'], ['n.0.security', '2'], ['n.0.security0', '2'],
  ])), { security });
  assert.deepEqual(untouched.operations, [
    { op: 'add', path: '/metadata/dc.subject/-', value: { value: 'c', language: null, authority: null, confidence: -1 } },
  ]);
});

test('item metadata tab: the switch for fields with levels, from /api/core/securitysettings/<entity type>', async () => {
  dspace.state.features = new Set(['canEditMetadata', 'canEditItem']);
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({
    json: item({ entityType: 'Person', metadata: { 'dc.title': [{ value: 'Paper' }], 'person.birthDate': [{ value: '1990', securityLevel: null }] } }),
  }));
  dspace.on('GET /api/core/securitysettings/Person', () => ({ json: { metadataSecurityDefault: [], metadataCustomSecurity: { 'person.birthDate': [0, 1] } } }));
  dspace.on(`PATCH /api/core/items/${ITEM}`, () => ({ json: item() }));
  const cookie = await login();
  const page = await (await get(`/items/${ITEM}/edit/metadata`, cookie)).text();
  assert.match(page, /<select name="m\.person\.birthDate\.0\.security" class="md-security"/);
  assert.match(page, /<input type="hidden" name="m\.person\.birthDate\.0\.security0" value="0">/);
  assert.doesNotMatch(page, /name="m\.dc\.title\.0\.security"/);
  const path = `/items/${ITEM}/edit/metadata`;
  const version = /name="version" value="([^"]+)"/.exec(page)[1];
  const r = await post(path, cookie, {
    version, 'm.dc.title.0.value': 'Paper', 'm.person.birthDate.0.value': '1990', 'm.person.birthDate.0.security': '1', 'm.person.birthDate.0.security0': '0',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PATCH', `/api/core/items/${ITEM}`)[0].text), [{
    op: 'replace', path: '/metadata/person.birthDate/0', value: { securityLevel: 1, value: '1990', language: null, authority: null, confidence: -1 },
  }]);
});

test('item relationships: a pager per type; adding a Person with a name variant', async () => {
  const PERSON = '88888888-8888-8888-8888-888888888888';
  dspace.state.features = new Set(['canEditItem', 'canManageRelationships']);
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item({ metadata: { 'dc.title': [{ value: 'Paper' }], 'dspace.entity.type': [{ value: 'Publication' }] } }) }));
  dspace.on('GET /api/core/relationshiptypes/search/byEntityType', () => ({
    json: { _embedded: { relationshiptypes: [{ id: 5, leftwardType: 'isAuthorOfPublication', rightwardType: 'isPublicationOfAuthor', rightMaxCardinality: null, _embedded: { leftType: { id: 1, label: 'Publication' }, rightType: { id: 2, label: 'Person' } } }] } },
  }));
  dspace.on('GET /api/core/entitytypes', () => ({ json: { _embedded: { entitytypes: [{ id: 1, label: 'Publication' }, { id: 2, label: 'Person' }] } } }));
  dspace.on('GET /api/core/relationships/search/byLabel', () => ({
    json: { _embedded: { relationships: [] }, page: { number: 1, size: 10, totalPages: 3, totalElements: 25 } },
  }));
  const person = { uuid: PERSON, type: 'item', name: 'Lee, Ann', metadata: { 'dspace.entity.type': [{ value: 'Person' }], 'person.familyName': [{ value: 'Lee' }], 'person.givenName': [{ value: 'Ann' }] } };
  dspace.on(`GET /api/core/items/${PERSON}`, () => ({ json: person }));
  dspace.on('GET /api/discover/search/objects', () => ({ json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: person } }] }, page: { number: 0, totalPages: 1 } } } } }));
  dspace.on('GET /api/integration/externalsources/search/findByEntityType', () => ({ json: { _embedded: { externalsources: [] } } }));
  dspace.on('POST /api/core/relationships', () => ({ status: 201, json: { id: 1 } }));
  const cookie = await login();
  const tab = await (await get(`/items/${ITEM}/edit/relationships?rel0=2`, cookie)).text();
  assert.match(tab, /href="[^"]*rel0=3"/);
  const list = sent('GET', '/api/core/relationships/search/byLabel').at(-1);
  assert.equal(list.query.get('page'), '1');
  assert.equal(list.query.get('size'), '10');
  const add = `/items/${ITEM}/edit/relationships/add?type=5&side=left`;
  const page = await (await get(add, cookie)).text();
  assert.match(page, new RegExp(`name="variant\\.${PERSON}" value="Lee, Ann"`));
  assert.equal((await post(add, cookie, { id: PERSON, [`variant.${PERSON}`]: 'Ann Lee' })).status, 303);
  assert.equal(sent('POST', '/api/core/relationships').at(-1).query.get('rightwardValue'), 'Ann Lee');
});

test('HANDLE_INTERNAL_ONLY: the status tab, the action pages and the metadata overview show no handle', async () => {
  dspace.state.features = new Set(['withdrawItem', 'canMove', 'canEditItem', 'canDelete']);
  const handled = item({
    handle: '123456789/77',
    metadata: { 'dc.title': [{ value: 'Paper' }], 'dc.identifier.uri': [{ value: 'https://repo.example/handle/123456789/77' }] },
  });
  dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: handled }));
  const cookie = await login();
  const before = await (await get(`/items/${ITEM}/edit/status`, cookie)).text();
  assert.match(before, /id="status-handle">123456789\/77</, 'shown by default, as in Angular');
  site.app.config.handles = { internalOnly: true };
  try {
    for (const path of ['status', 'withdraw', 'move']) {
      const page = await (await get(`/items/${ITEM}/edit/${path}`, cookie)).text();
      assert.doesNotMatch(page, /123456789/, path);
    }
    assert.match(await (await get(`/items/${ITEM}/edit/withdraw`, cookie)).text(), new RegExp(ITEM));
  } finally {
    delete site.app.config.handles;
  }
});
