// Processes, batch import/export and curation tasks (plugins/admin-processes)
// against a fake DSpace: the REST calls must be the ones dspace-angular makes.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { normalizeHandle, taskNames } from '../plugins/admin-processes/curation.mjs';
import { utc } from '../plugins/admin-processes/processes.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;
before(async () => {
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    angularUrl: 'http://ng.example', limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/admin-processes/index.mjs']) {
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
  dspace.state.person.metadata['dspace.agreements.end-user'] = [{ value: 'true' }];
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
const post = (path, cookie, body) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body,
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const since = (n) => dspace.state.requests.slice(n);

/** The parts of a multipart body DSpace received: [{ name, filename, text }]. */
function partsOf(record) {
  const boundary = /boundary=(.+)$/.exec(record.headers['content-type'])[1];
  return record.text.split(`--${boundary}`).slice(1, -1).map((chunk) => {
    const [head, ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n');
    return {
      name: /name="([^"]*)"/.exec(head)[1],
      filename: /filename="([^"]*)"/.exec(head)?.[1],
      text: rest.join('\r\n\r\n').replace(/\r\n$/, ''),
    };
  });
}

function startedProcesses(id = 42) {
  const seen = [];
  dspace.on('POST /api/system/scripts/*', (req, q) => {
    seen.push(q);
    return { status: 202, json: { processId: id, scriptName: q.path.split('/')[4], processStatus: 'SCHEDULED' } };
  });
  return seen;
}

test('helpers: UTC times, task names, handle normalisation as Angular', () => {
  assert.equal(utc('2026-12-07T21:26:27.802Z'), '2026-12-07 21:26:27');
  assert.deepEqual(taskNames(['org.dspace.ctask.general.NoOpCurationTask = noop', 'broken', 'x=profileformats']), ['noop', 'profileformats']);
  assert.equal(normalizeHandle('https://repo.org/handle/1/2', 'https://repo.org/handle/'), '1/2');
  assert.equal(normalizeHandle('http://x/handle/1/2', 'https://repo.org/handle/'), '1/2');
  assert.equal(normalizeHandle('1/2', ''), '1/2');
  assert.equal(normalizeHandle('', ''), null);
  assert.equal(normalizeHandle('nonsense', ''), null);
});

test('processes overview: four status tables by byProperty, user names, bulk delete with confirmation', async () => {
  dspace.on('GET /api/system/processes/search/byProperty', (req, q) => {
    const status = q.query.get('processStatus');
    const processes = status === 'COMPLETED'
      ? [{ processId: 5, scriptName: 'curate', userId: ANN.uuid, endTime: '2026-01-02T03:04:05Z', processStatus: 'COMPLETED' }]
      : [];
    return { json: { _embedded: { processes }, page: { number: 0, size: 5, totalElements: processes.length, totalPages: processes.length ? 1 : 0 } } };
  });
  dspace.on(`GET /api/eperson/epersons/${ANN.uuid}`, () => ({ json: ANN }));
  const deleted = [];
  dspace.on('DELETE /api/system/processes/*', (req, q) => {
    deleted.push(q.path);
    return { status: q.path.endsWith('/6') ? 500 : 204 };
  });
  const cookie = await login();
  const n = dspace.state.requests.length;
  const page = await (await get('/processes', cookie)).text();
  assert.match(page, /data-keep-selection="processes" data-selection-field="id"/);
  const calls = since(n).filter((q) => q.path.endsWith('byProperty')).map((q) => `${q.query.get('processStatus')} ${q.query.get('sort')} ${q.query.get('size')}`);
  assert.deepEqual(calls.sort(), ['COMPLETED endTime,DESC 5', 'FAILED endTime,DESC 5', 'RUNNING creationTime,DESC 5', 'SCHEDULED creationTime,DESC 5']);
  assert.match(page, /Succeeded processes/);
  assert.match(page, /<a href="\/processes\/5">curate<\/a>/);
  assert.match(page, /Ann Lee/);
  assert.match(page, /2026-01-02 03:04:05/);
  assert.doesNotMatch(page, /data-admin-refresh/); // nothing running
  const token = tokenOf(page);
  const form = new URLSearchParams([['_token', token], ['id', '5'], ['id', '6']]);
  let r = await post('/processes/delete', cookie, form);
  assert.equal(r.status, 200); // the confirmation page (no JavaScript)
  assert.match(await r.text(), /Are you sure you want to delete 2 process/);
  assert.deepEqual(deleted, []);
  form.set('_confirm', '1');
  r = await post('/processes/delete', cookie, form);
  assert.equal(r.status, 303);
  assert.deepEqual(deleted, ['/api/system/processes/5', '/api/system/processes/6']);
  const back = await (await get('/processes', cookie)).text();
  assert.match(back, /The process with ID 6 could not be deleted/);
  assert.match(back, /1 process\(es\) have been successfully deleted/);
});

test('process detail: arguments, files, log on request, delete when finished', async () => {
  dspace.on('GET /api/system/processes/7', () => ({
    json: {
      processId: 7, scriptName: 'curate', processStatus: 'COMPLETED', startTime: '2026-01-01T00:00:00Z', endTime: '2026-01-01T00:00:01Z',
      parameters: [{ name: '-t', value: 'noop' }, { name: '-i', value: '1/2' }],
      _links: { output: { href: 'x' } },
      _embedded: { files: { _embedded: { files: [{ uuid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: '7.log', sizeBytes: 2048 }] } } },
    },
  }));
  dspace.on('GET /api/system/processes/7/output', () => ({ json: { uuid: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' } }));
  dspace.on('GET /api/core/bitstreams/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/content', (req, q) => {
    assert.ok(q.user, 'the log is read with the user token');
    return { status: 200, json: 'INFO <done>' };
  });
  dspace.on('GET /api/core/bitstreams/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/content', (req, q) => (q.user ? { json: 'file' } : { status: 401, json: {} }));
  const cookie = await login();
  let page = await (await get('/processes/7', cookie)).text();
  assert.match(page, /-t noop\n-i 1\/2/);
  assert.match(page, /href="\/processes\/files\/7\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\/7.log">7.log<\/a> <span class="muted">\(2 KB\)/);
  assert.match(page, /href="\/processes\/7\?log#output">Retrieve process output/);
  assert.match(page, /href="\/processes\/new\?id=7">Create similar process/);
  assert.match(page, /action="\/processes\/7\/delete"/);
  assert.doesNotMatch(page, /data-admin-refresh/);
  page = await (await get('/processes/7?log', cookie)).text();
  assert.match(page, /<pre class="admin-log">&quot;INFO &lt;done&gt;&quot;<\/pre>/);
  const file = await get('/processes/files/7/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/7.log', cookie);
  assert.equal(file.status, 200);
  assert.equal(await file.text(), '"file"');
  assert.equal((await get('/processes/files/7/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/7.log')).status, 303); // anonymous: log in
});

test('process detail: a running process refreshes itself and cannot be deleted', async () => {
  dspace.on('GET /api/system/processes/8', () => ({ json: { processId: 8, scriptName: 'export', processStatus: 'RUNNING', parameters: [] } }));
  const cookie = await login();
  const page = await (await get('/processes/8', cookie)).text();
  assert.match(page, /data-admin-refresh="5000"/);
  assert.doesNotMatch(page, /\/processes\/8\/delete/);
  assert.equal((await get('/processes/8', null)).status, 303);
});

test('new process: form from the script parameters, multipart like ScriptDataService.invoke', async () => {
  const script = {
    id: 'metadata-import', name: 'metadata-import', description: 'Import metadata',
    parameters: [
      { name: '-f', nameLong: '--file', type: 'InputStream', mandatory: true, description: 'source file' },
      { name: '-e', nameLong: '--email', type: 'String', mandatory: false },
      { name: '-v', nameLong: '--validate', type: 'boolean', mandatory: false },
    ],
  };
  dspace.on('GET /api/system/scripts', () => ({ json: { _embedded: { scripts: [script] }, page: { totalPages: 1 } } }));
  dspace.on('GET /api/system/scripts/metadata-import', () => ({ json: script }));
  const seen = startedProcesses(42);
  const cookie = await login();
  const page = await (await get('/processes/new?script=metadata-import', cookie)).text();
  assert.match(page, /<option value="metadata-import" selected>/);
  assert.match(page, /type="file" id="f-p--f" name="p--f"/);
  assert.match(page, /type="checkbox" id="f-p--v" name="p--v" value="true"/);
  assert.match(page, /-f --file &lt;file&gt;/);
  const token = tokenOf(page);

  // the mandatory file is missing
  let body = new FormData();
  body.set('_token', token);
  body.set('p--e', 'a@b.c');
  let r = await post('/processes/new?script=metadata-import', cookie, body);
  assert.equal(r.status, 422);
  const text = await r.text();
  assert.match(text, /The following parameters are required but still missing:/);
  assert.match(text, /<li>-f<\/li>/);
  assert.equal(seen.length, 0);

  body = new FormData();
  body.set('_token', token);
  body.append('p--e', 'a@b.c');
  body.append('p--e', '');
  body.set('p--v', 'true');
  body.set('p--f', new Blob(['id,collection\n'], { type: 'text/csv' }), 'in.csv');
  r = await post('/processes/new?script=metadata-import', cookie, body);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/processes?new_process_id=42');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, '/api/system/scripts/metadata-import/processes');
  assert.ok(seen[0].csrfOk);
  const parts = partsOf(seen[0]);
  assert.deepEqual(JSON.parse(parts.find((p) => p.name === 'properties').text),
    [{ name: '-f', value: 'in.csv' }, { name: '-e', value: 'a@b.c' }, { name: '-v', value: true }]);
  const file = parts.find((p) => p.name === 'file');
  assert.equal(file.filename, 'in.csv');
  assert.equal(file.text, 'id,collection\n');
});

test('new process: "create similar process" fills the form from the old process', async () => {
  const script = { id: 'curate', name: 'curate', parameters: [{ name: '-t', type: 'String' }, { name: '-v', type: 'boolean' }] };
  dspace.on('GET /api/system/scripts', () => ({ json: { _embedded: { scripts: [script] }, page: { totalPages: 1 } } }));
  dspace.on('GET /api/system/processes/9', () => ({ json: { processId: 9, scriptName: 'curate', parameters: [{ name: '-t', value: 'noop' }, { name: '-v', value: 'true' }] } }));
  const cookie = await login();
  const page = await (await get('/processes/new?id=9', cookie)).text();
  assert.match(page, /<option value="curate" selected>/);
  assert.match(page, /name="p--t" value="noop"/);
  assert.match(page, /name="p--v" value="true" checked/);
});

test('metadata import: -f and -v (validate only by default), then the process page', async () => {
  const seen = startedProcesses(43);
  const cookie = await login();
  const page = await (await get('/admin/metadata-import', cookie)).text();
  assert.match(page, /type="checkbox" id="f-validateOnly" name="validateOnly"[^>]*value="true" checked/);
  const token = tokenOf(page);
  let body = new FormData();
  body.set('_token', token);
  body.set('validateOnly', 'true');
  let r = await post('/admin/metadata-import', cookie, body);
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Select file first!/);
  body.set('file', new Blob(['id\n'], { type: 'text/csv' }), 'm.csv');
  r = await post('/admin/metadata-import', cookie, body);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/processes/43');
  assert.equal(seen[0].path, '/api/system/scripts/metadata-import/processes');
  assert.deepEqual(JSON.parse(partsOf(seen[0]).find((p) => p.name === 'properties').text), [{ name: '-f', value: 'm.csv' }, { name: '-v', value: true }]);
  // without validation: only -f
  body = new FormData();
  body.set('_token', token);
  body.set('file', new Blob(['id\n']), 'm.csv');
  await post('/admin/metadata-import', cookie, body);
  assert.deepEqual(JSON.parse(partsOf(seen[1]).find((p) => p.name === 'properties').text), [{ name: '-f', value: 'm.csv' }]);
});

test('batch import: --add, --zip or --url, --collection, -v as BatchImportPageComponent', async () => {
  const COLL = '33333333-3333-3333-3333-333333333333';
  dspace.on(`GET /api/core/collections/${COLL}`, () => ({ json: { uuid: COLL, name: 'Theses', type: 'collection' } }));
  const seen = startedProcesses(44);
  const cookie = await login();
  const page = await (await get(`/admin/batch-import?collection=${COLL}`, cookie)).text();
  assert.match(page, /<strong>Theses<\/strong>/);
  const token = tokenOf(page);
  let body = new FormData();
  body.set('_token', token);
  body.set('collection', COLL);
  body.set('validateOnly', 'true');
  body.set('mode', 'upload');
  body.set('file', new Blob(['PK']), 'saf.zip');
  let r = await post('/admin/batch-import', cookie, body);
  assert.equal(r.headers.get('location'), '/processes/44');
  assert.equal(seen[0].path, '/api/system/scripts/import/processes');
  assert.deepEqual(JSON.parse(partsOf(seen[0]).find((p) => p.name === 'properties').text),
    [{ name: '--add' }, { name: '--zip', value: 'saf.zip' }, { name: '--collection', value: COLL }, { name: '-v', value: true }]);
  body = new FormData();
  body.set('_token', token);
  body.set('mode', 'url');
  body.set('url', '');
  r = await post('/admin/batch-import', cookie, body);
  assert.equal(r.status, 422);
  assert.match(await r.text(), /Insert file URL first!/);
  body.set('url', 'https://example.org/saf.zip');
  await post('/admin/batch-import', cookie, body);
  const parts = partsOf(seen[1]);
  assert.deepEqual(JSON.parse(parts.find((p) => p.name === 'properties').text), [{ name: '--add' }, { name: '--url', value: 'https://example.org/saf.zip' }]);
  assert.equal(parts.filter((p) => p.name === 'file').length, 0);
});

test('exports: discovery selector, confirmation, metadata-export -i (-a) and export --id --type', async () => {
  const COLL = '44444444-4444-4444-4444-444444444444';
  const coll = { uuid: COLL, name: 'Maps', type: 'collection' };
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: coll } }] }, page: { number: 0, totalPages: 1 } } } },
  }));
  dspace.on(`GET /api/core/collections/${COLL}`, () => ({ json: coll }));
  dspace.on(`GET /api/core/communities/${COLL}`, () => ({ status: 404, json: {} }));
  const seen = startedProcesses(45);
  const cookie = await login();
  const n = dspace.state.requests.length;
  const list = await (await get('/admin/export/metadata', cookie)).text();
  const search = since(n).find((q) => q.path === '/api/discover/search/objects');
  assert.deepEqual(search.query.getAll('dsoType'), ['COMMUNITY', 'COLLECTION']);
  assert.equal(search.query.get('sort'), 'dc.title,ASC');
  assert.match(list, new RegExp(`href="/admin/export/metadata/${COLL}">Maps`));
  const confirm = await (await get(`/admin/export/metadata/${COLL}`, cookie)).text();
  assert.match(confirm, /Are you sure you want to export metadata for Maps/);
  let r = await post(`/admin/export/metadata/${COLL}`, cookie, new URLSearchParams({ _token: tokenOf(confirm) }));
  assert.equal(r.headers.get('location'), '/processes/45');
  assert.deepEqual(JSON.parse(partsOf(seen[0]).find((p) => p.name === 'properties').text), [{ name: '-i', value: COLL }, { name: '-a' }]);
  r = await post(`/admin/export/batch/${COLL}`, cookie, new URLSearchParams({ _token: tokenOf(confirm) }));
  assert.equal(seen[1].path, '/api/system/scripts/export/processes');
  assert.deepEqual(JSON.parse(partsOf(seen[1]).find((p) => p.name === 'properties').text), [{ name: '--id', value: COLL }, { name: '--type', value: 'COLLECTION' }]);
});

test('curation tasks: tasks from the configuration, curate -t -i (all without a handle)', async () => {
  dspace.on('GET /api/config/properties/plugin.named.org.dspace.curate.CurationTask', () => ({
    json: { values: ['org.dspace.ctask.general.NoOpCurationTask = noop', 'org.dspace.ctask.general.ProfileFormats = profileformats'] },
  }));
  dspace.on('GET /api/config/properties/handle.canonical.prefix', () => ({ json: { values: ['https://repo.org/handle/'] } }));
  const seen = startedProcesses(46);
  const cookie = await login();
  const page = await (await get('/admin/curation-tasks', cookie)).text();
  assert.match(page, /<option value="profileformats">Profile Bitstream Formats<\/option>/);
  const token = tokenOf(page);
  let r = await post('/admin/curation-tasks', cookie, new URLSearchParams({ _token: token, task: 'noop', handle: 'https://repo.org/handle/1/2' }));
  assert.equal(r.headers.get('location'), '/processes/46');
  assert.deepEqual(JSON.parse(partsOf(seen[0]).find((p) => p.name === 'properties').text), [{ name: '-t', value: 'noop' }, { name: '-i', value: '1/2' }]);
  await post('/admin/curation-tasks', cookie, new URLSearchParams({ _token: token, task: 'noop', handle: '' }));
  assert.deepEqual(JSON.parse(partsOf(seen[1]).find((p) => p.name === 'properties').text), [{ name: '-t', value: 'noop' }, { name: '-i', value: 'all' }]);
  r = await post('/admin/curation-tasks', cookie, new URLSearchParams({ _token: token, task: 'rm -rf', handle: '' }));
  assert.equal(r.status, 422);
});

test('admin pages: 403 without administratorOf, login first for anonymous visitors; menu entries are local', async () => {
  const anon = await get('/processes');
  assert.equal(anon.status, 303);
  assert.match(anon.headers.get('location'), /^\/login\?next=/);
  const cookie = await login();
  const page = await (await get('/processes', cookie)).text();
  for (const href of ['/processes', '/processes/new', '/admin/curation-tasks']) {
    assert.match(page, new RegExp(`href="${href}"`));
  }
  dspace.state.features = new Set();
  for (const path of ['/processes', '/processes/new', '/admin/metadata-import', '/admin/batch-import', '/admin/export/batch', '/admin/curation-tasks']) {
    assert.equal((await get(path, cookie)).status, 403, path);
  }
});
