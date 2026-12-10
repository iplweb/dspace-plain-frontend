// Registries (plugins/admin-registries) against a fake DSpace: the REST calls
// and bodies dspace-angular's registry pages send.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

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
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs', '../plugins/admin-menu/index.mjs',
    '../plugins/account/index.mjs', '../plugins/admin-common/index.mjs', '../plugins/admin-registries/index.mjs']) {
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

const SCHEMAS = [
  { id: 1, prefix: 'dc', namespace: 'http://dublincore.org/documents/dcmi-terms/', type: 'metadataschema' },
  { id: 33, prefix: 'plaintestx', namespace: 'http://example.org/x', type: 'metadataschema' },
];
const FIELD = { id: 671, element: 'plaintest', qualifier: 'one', scopeNote: 'note', type: 'metadatafield' };
const FORMAT = {
  id: 87, shortDescription: 'Plain', description: 'd', mimetype: 'application/x-plain', supportLevel: 'SUPPORTED', internal: true, extensions: ['ptx'], type: 'bitstreamformat',
};

beforeEach(() => {
  dspace.state.person = structuredClone(ANN);
  dspace.state.features = new Set(['administratorOf']);
  dspace.on('GET /api/core/metadataschemas', () => ({ json: { _embedded: { metadataschemas: SCHEMAS }, page: { number: 0, size: 25, totalPages: 1, totalElements: 2 } } }));
  dspace.on('GET /api/core/metadataschemas/33', () => ({ json: SCHEMAS[1] }));
  dspace.on('POST /api/core/metadataschemas', (req, q) => ({ status: 201, json: { id: 34, ...q.json() } }));
  dspace.on('PUT /api/core/metadataschemas/33', (req, q) => ({ json: q.json() }));
  dspace.on('DELETE /api/core/metadataschemas/33', () => ({ status: 204 }));
  dspace.on('DELETE /api/core/metadataschemas/1', () => ({ status: 422, json: { message: 'in use' } }));
  dspace.on('GET /api/core/metadatafields/search/bySchema', () => ({ json: { _embedded: { metadatafields: [FIELD] }, page: { number: 0, size: 25, totalPages: 1, totalElements: 1 } } }));
  dspace.on('GET /api/core/metadatafields/671', () => ({ json: FIELD }));
  dspace.on('POST /api/core/metadatafields', (req, q) => ({ status: 201, json: { id: 672, ...q.json() } }));
  dspace.on('PUT /api/core/metadatafields/671', (req, q) => ({ json: q.json() }));
  dspace.on('DELETE /api/core/metadatafields/671', () => ({ status: 204 }));
  dspace.on('GET /api/core/bitstreamformats', () => ({ json: { _embedded: { bitstreamformats: [FORMAT] }, page: { number: 0, size: 20, totalPages: 1, totalElements: 1 } } }));
  dspace.on('GET /api/core/bitstreamformats/87', () => ({ json: FORMAT }));
  dspace.on('POST /api/core/bitstreamformats', (req, q) => ({ status: 201, json: { id: 88, ...q.json() } }));
  dspace.on('PUT /api/core/bitstreamformats/87', (req, q) => ({ json: q.json() }));
  dspace.on('DELETE /api/core/bitstreamformats/87', () => ({ status: 204 }));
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
const sent = (method, path) => dspace.state.requests.filter((q) => q.method === method && q.path === path);
const since = (n) => dspace.state.requests.slice(n);

test('registries: administrators only; the sidebar links here', async () => {
  dspace.state.features = new Set();
  const cookie = await login();
  assert.equal((await get('/admin/registries/metadata', cookie)).status, 403);
  assert.equal((await get('/admin/registries/bitstream-formats', null)).status, 303);
  dspace.state.features = new Set(['administratorOf']);
  const page = await (await get('/admin/registries/metadata', cookie)).text();
  assert.match(page, /href="\/admin\/registries\/metadata"/);
  assert.match(page, /href="\/admin\/registries\/bitstream-formats"/);
});

test('metadata schemas: list, create, validation, edit (PUT of the whole schema), delete selected', async () => {
  const cookie = await login();
  let n = dspace.state.requests.length;
  const page = await (await get('/admin/registries/metadata', cookie)).text();
  assert.ok(since(n).some((q) => q.path === '/api/core/metadataschemas' && q.query.get('size') === '25' && q.query.get('page') === '0'));
  assert.match(page, /Metadata Registry/);
  assert.match(page, /href="\/admin\/registries\/metadata\/plaintestx"/);
  // the selection survives paging (src/ui/ui.js)
  assert.match(page, /class="registry-list" data-keep-selection="\/admin\/registries\/metadata" data-selection-field="id"/);
  const token = tokenOf(page);

  let r = await post('/admin/registries/metadata', cookie, { _token: token, action: 'save', namespace: 'http://x', name: 'bad name' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /cannot contain dots, commas or spaces/);
  r = await post('/admin/registries/metadata', cookie, { _token: token, action: 'save', namespace: 'x'.repeat(257), name: 'ok' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /more than 256 characters/);
  assert.equal(sent('POST', '/api/core/metadataschemas').length, 0);

  r = await post('/admin/registries/metadata', cookie, { _token: token, action: 'save', namespace: 'http://example.org/new', name: 'newschema' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('POST', '/api/core/metadataschemas').at(-1).text), { prefix: 'newschema', namespace: 'http://example.org/new' });
  assert.match(await (await get('/admin/registries/metadata', cookie)).text(), /Successfully created metadata schema &quot;newschema&quot;/);

  const edit = await (await get('/admin/registries/metadata?edit=33', cookie)).text();
  assert.match(edit, /Edit metadata schema/);
  assert.match(edit, /name="name"[^>]*disabled/);
  r = await post('/admin/registries/metadata?edit=33', cookie, { _token: token, action: 'save', id: '33', namespace: 'http://example.org/y', name: 'ignored' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', '/api/core/metadataschemas/33').at(-1).text), {
    id: 33, type: 'metadataschema', prefix: 'plaintestx', namespace: 'http://example.org/y',
  });

  n = dspace.state.requests.length;
  r = await post('/admin/registries/metadata', cookie, { _token: token, action: 'delete', id: ['33'] });
  assert.equal(r.status, 200); // confirmation page without JavaScript
  assert.equal(since(n).filter((q) => q.method === 'DELETE').length, 0);
  const body = new URLSearchParams({ _token: token, action: 'delete', _confirm: '1' });
  body.append('id', '33');
  body.append('id', '1');
  r = await fetch(`${site.base}/admin/registries/metadata`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body,
  });
  assert.equal(r.status, 303);
  assert.equal(sent('DELETE', '/api/core/metadataschemas/33').length, 1);
  const after = await (await get('/admin/registries/metadata', cookie)).text();
  assert.match(after, /Successfully deleted 1 metadata schemas/);
  assert.match(after, /Failed to delete 1 metadata schemas/);
});

test('metadata fields: list by schema with page size, create (qualifier null), edit scope note, delete', async () => {
  const cookie = await login();
  let n = dspace.state.requests.length;
  const page = await (await get('/admin/registries/metadata/plaintestx?size=50', cookie)).text();
  const list = since(n).find((q) => q.path === '/api/core/metadatafields/search/bySchema');
  assert.equal(list.query.get('schema'), 'plaintestx');
  assert.equal(list.query.get('size'), '50');
  assert.match(page, /plaintestx\.plaintest\.one/);
  assert.equal((await get('/admin/registries/metadata/nosuch', cookie)).status, 404);
  const token = tokenOf(page);

  let r = await post('/admin/registries/metadata/plaintestx', cookie, { _token: token, action: 'save', element: 'a.b', qualifier: '', scopeNote: '' });
  assert.equal(r.status, 422);
  r = await post('/admin/registries/metadata/plaintestx', cookie, { _token: token, action: 'save', element: 'el', qualifier: '', scopeNote: 'sn' });
  assert.equal(r.status, 303);
  const created = sent('POST', '/api/core/metadatafields').at(-1);
  assert.equal(created.query.get('schemaId'), '33');
  assert.deepEqual(JSON.parse(created.text), { element: 'el', qualifier: null, scopeNote: 'sn' });
  assert.match(await (await get('/admin/registries/metadata/plaintestx', cookie)).text(), /Successfully created metadata field &quot;el&quot;/);

  r = await post('/admin/registries/metadata/plaintestx?edit=671', cookie, { _token: token, action: 'save', id: '671', scopeNote: 'changed' });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', '/api/core/metadatafields/671').at(-1).text), {
    id: 671, type: 'metadatafield', element: 'plaintest', qualifier: 'one', scopeNote: 'changed',
  });

  n = dspace.state.requests.length;
  r = await post('/admin/registries/metadata/plaintestx', cookie, { _token: token, action: 'delete', id: '671', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(since(n).filter((q) => q.method === 'DELETE' && q.path === '/api/core/metadatafields/671').length, 1);
});

test('bitstream formats: list, add, edit (PUT), delete selected', async () => {
  const cookie = await login();
  const n = dspace.state.requests.length;
  const page = await (await get('/admin/registries/bitstream-formats', cookie)).text();
  assert.ok(since(n).some((q) => q.path === '/api/core/bitstreamformats' && q.query.get('size') === '20'));
  assert.match(page, /application\/x-plain \(internal\)/);
  assert.match(page, />Supported</);
  const token = tokenOf(page);

  let r = await post('/admin/registries/bitstream-formats/add', cookie, { _token: token, shortDescription: '', supportLevel: 'KNOWN' });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Please enter a name for this bitstream format/);
  const add = new URLSearchParams({
    _token: token, shortDescription: 'New', mimetype: 'text/x-new', description: 'D', supportLevel: 'KNOWN', internal: 'true',
  });
  for (const e of ['nw', '', 'nx']) {
    add.append('extensions', e);
  }
  r = await fetch(`${site.base}/admin/registries/bitstream-formats/add`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: add,
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('POST', '/api/core/bitstreamformats').at(-1).text), {
    shortDescription: 'New', description: 'D', mimetype: 'text/x-new', supportLevel: 'KNOWN', internal: true, extensions: ['nw', 'nx'], type: 'bitstreamformat',
  });

  const edit = await (await get('/admin/registries/bitstream-formats/87/edit', cookie)).text();
  assert.match(edit, /Bitstream format: Plain/);
  assert.match(edit, /value="ptx"/);
  r = await post('/admin/registries/bitstream-formats/87/edit', cookie, {
    _token: token, shortDescription: 'Plain 2', mimetype: 'application/x-plain', description: 'd', supportLevel: 'UNKNOWN', extensions: 'ptx',
  });
  assert.equal(r.status, 303);
  assert.deepEqual(JSON.parse(sent('PUT', '/api/core/bitstreamformats/87').at(-1).text), {
    id: 87, shortDescription: 'Plain 2', description: 'd', mimetype: 'application/x-plain', supportLevel: 'UNKNOWN', internal: false, extensions: ['ptx'], type: 'bitstreamformat',
  });

  r = await post('/admin/registries/bitstream-formats', cookie, { _token: token, action: 'delete', id: '87', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(sent('DELETE', '/api/core/bitstreamformats/87').length, 1);
  assert.match(await (await get('/admin/registries/bitstream-formats', cookie)).text(), /Successfully removed 1 format\(s\)/);
});
