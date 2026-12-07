// Quality Assurance and publication claim (plugins/admin-notifications)
// against a fake DSpace: the REST calls and bodies dspace-angular sends.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { parseTopic, qaDate } from '../plugins/admin-notifications/qa.mjs';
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
    '../plugins/account/index.mjs', '../plugins/admin-common/index.mjs', '../plugins/admin-notifications/index.mjs']) {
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
  dspace.state.features = new Set(['administratorOf', 'canSeeQA']);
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

const TOPIC = 'openaire:ENRICH!MORE!PID';
const EVENT = {
  id: 'ev-1', title: 'A paper', trust: 0.9, originalId: 'oai:x', type: 'qualityassuranceevent',
  message: { type: 'doi', value: '10.1/x', pidHref: 'https://doi.org/10.1/x' },
  _embedded: { target: { uuid: '33333333-3333-3333-3333-333333333333', id: '33333333-3333-3333-3333-333333333333', name: 'A paper' }, related: null },
};

test('topic ids and dates are read as Angular reads them', () => {
  assert.deepEqual(parseTopic('openaire:ENRICH!MORE!PID'), {
    show: 'openaire:ENRICH/MORE/PID', source: 'openaire', name: 'ENRICH/MORE/PID', targetId: null,
  });
  assert.equal(parseTopic('openaire:ENRICH!MISSING!PROJECT:abc').targetId, 'abc');
  assert.equal(qaDate('2024-03-05T14:07:00'), '05/03/2024 02:07');
  assert.equal(qaDate(null), '');
});

test('QA sources: the list, and straight to the topics when there is only one source', async () => {
  const cookie = await login();
  let sources = [{ id: 'openaire', totalEvents: 3, lastEvent: null }, { id: 'coar-notify', totalEvents: 0 }];
  dspace.on('GET /api/integration/qualityassurancesources', () => ({
    json: { _embedded: { qualityassurancesources: sources }, page: { number: 0, size: 10, totalElements: sources.length, totalPages: 1 } },
  }));
  const n = dspace.state.requests.length;
  const page = await (await get('/notifications/quality-assurance', cookie)).text();
  assert.match(page, /coar-notify/);
  const calls = since(n, (q) => q.path === '/api/integration/qualityassurancesources');
  assert.equal(calls[0].query.get('size'), '5'); // the resolver's probe
  assert.equal(calls.at(-1).query.get('sort'), 'name,ASC');
  assert.equal(calls.at(-1).query.get('size'), '10');
  sources = [{ id: 'openaire', totalEvents: 3 }];
  const r = await get('/notifications/quality-assurance', cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/notifications/quality-assurance/openaire');
  // the admin alias needs administratorOf
  dspace.state.features = new Set(['canSeeQA']);
  assert.equal((await get('/admin/notifications/quality-assurance', cookie)).status, 403);
});

test('QA topics: bySource, sorted by name', async () => {
  const cookie = await login();
  dspace.on('GET /api/integration/qualityassurancetopics/search/bySource', () => ({
    json: {
      _embedded: { qualityassurancetopics: [{ id: TOPIC, name: 'ENRICH/MORE/PID', totalEvents: 2 }, { id: 'openaire:ENRICH!MISSING!ABSTRACT', name: 'ENRICH/MISSING/ABSTRACT', totalEvents: 1 }] },
      page: { number: 0, size: 10, totalElements: 2, totalPages: 1 },
    },
  }));
  const n = dspace.state.requests.length;
  const page = await (await get('/notifications/quality-assurance/openaire', cookie)).text();
  const call = since(n, (q) => q.path.endsWith('/bySource'))[0];
  assert.equal(call.query.get('source'), 'openaire');
  assert.equal(call.query.get('sort'), 'name,ASC');
  assert.match(page, /href="\/notifications\/quality-assurance\/openaire\/openaire%3AENRICH!MORE!PID"/);
});

test('QA events: findByTopic, PID details; accept, ignore (confirmed), undo; reject only for admins', async () => {
  const cookie = await login();
  dspace.on('GET /api/integration/qualityassuranceevents/search/findByTopic', () => ({
    json: { _embedded: { qualityassuranceevents: [EVENT] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  const patches = [];
  dspace.on('PATCH /api/integration/qualityassuranceevents/ev-1', (req, q) => {
    patches.push({ type: q.headers['content-type'], body: q.json() });
    return { json: EVENT };
  });
  dspace.on('DELETE /api/integration/qualityassuranceevents/ev-1', () => ({ status: 204 }));
  const url = `/notifications/quality-assurance/openaire/${encodeURIComponent(TOPIC)}`;
  const n = dspace.state.requests.length;
  const page = await (await get(url, cookie)).text();
  const call = since(n, (q) => q.path.endsWith('/findByTopic'))[0];
  assert.equal(call.query.get('topic'), TOPIC);
  assert.equal(call.query.get('sort'), 'trust,DESC');
  assert.deepEqual(call.query.getAll('embed'), ['target', 'related']);
  assert.match(page, /openaire:ENRICH\/MORE\/PID/);
  assert.match(page, /href="https:\/\/doi.org\/10.1\/x"/);
  assert.match(page, />Reject suggestion</);
  const token = tokenOf(page);

  let r = await post(url, cookie, { _token: token, action: 'accept', event: 'ev-1' });
  assert.equal(r.status, 303);
  assert.deepEqual(patches.at(-1).body, [{ op: 'replace', path: '/status', value: 'ACCEPTED' }]);
  assert.match(patches.at(-1).type, /json-patch/);

  r = await post(url, cookie, { _token: token, action: 'ignore', event: 'ev-1' });
  assert.equal(r.status, 200); // the confirmation page
  assert.equal(patches.length, 1);
  r = await post(url, cookie, { _token: token, action: 'ignore', event: 'ev-1', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.deepEqual(patches.at(-1).body, [{ op: 'replace', path: '/status', value: 'DISCARDED' }]);

  r = await post(url, cookie, { _token: token, action: 'reject', event: 'ev-1', _confirm: '1' });
  assert.deepEqual(patches.at(-1).body, [{ op: 'replace', path: '/status', value: 'REJECTED' }]);

  const before = dspace.state.requests.length;
  r = await post(url, cookie, { _token: token, action: 'undo', event: 'ev-1', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(since(before, (q) => q.method === 'DELETE' && q.path === '/api/integration/qualityassuranceevents/ev-1').length, 1);

  dspace.state.features = new Set(['canSeeQA']);
  const plain = await (await get(url, cookie)).text();
  assert.doesNotMatch(plain, />Reject suggestion</);
  assert.match(plain, />Delete</);
  r = await post(url, cookie, { _token: token, action: 'reject', event: 'ev-1', _confirm: '1' });
  assert.equal(r.status, 403);
});

test('QA project topic: search, bind and unbind the related project', async () => {
  const cookie = await login();
  const topic = 'openaire:ENRICH!MISSING!PROJECT';
  const event = {
    ...EVENT, id: 'ev-2', message: { title: 'Big: project', acronym: 'BP', sourceId: 'p1' }, _embedded: { target: null, related: null },
  };
  dspace.on('GET /api/integration/qualityassuranceevents/search/findByTopic', () => ({
    json: { _embedded: { qualityassuranceevents: [event] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  dspace.on('GET /api/integration/qualityassuranceevents/ev-2', () => ({ json: event }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: { uuid: '44444444-4444-4444-4444-444444444444', name: 'Big project' } } }] } } } },
  }));
  dspace.on('POST /api/integration/qualityassuranceevents/ev-2/related', () => ({ status: 201, json: {} }));
  dspace.on('DELETE /api/integration/qualityassuranceevents/ev-2/related', () => ({ status: 204 }));
  const url = `/notifications/quality-assurance/openaire/${encodeURIComponent(topic)}`;
  const page = await (await get(url, cookie)).text();
  assert.match(page, /https:\/\/explore.openaire.eu\/search\/project\?projectId=p1/);
  assert.match(page, /No local record found/);
  const n = dspace.state.requests.length;
  const search = await (await get(`${url}/project?event=ev-2`, cookie)).text();
  const q = since(n, (x) => x.path === '/api/discover/search/objects')[0];
  assert.equal(q.query.get('configuration'), 'funding');
  assert.equal(q.query.get('query'), 'Big project'); // ":" stripped
  assert.equal(q.query.get('size'), '3');
  const token = tokenOf(search);
  let r = await post(url, cookie, { _token: token, action: 'bind', event: 'ev-2', item: '44444444-4444-4444-4444-444444444444' });
  assert.equal(r.status, 303);
  const bound = dspace.state.requests.filter((x) => x.method === 'POST' && x.path === '/api/integration/qualityassuranceevents/ev-2/related').at(-1);
  assert.equal(bound.query.get('item'), '44444444-4444-4444-4444-444444444444');
  assert.equal(bound.text, '');
  r = await post(url, cookie, { _token: token, action: 'unbind', event: 'ev-2' });
  assert.equal(r.status, 303);
  assert.ok(dspace.state.requests.some((x) => x.method === 'DELETE' && x.path === '/api/integration/qualityassuranceevents/ev-2/related'));
  // "import" without a linked project asks first
  r = await post(url, cookie, { _token: token, action: 'import', event: 'ev-2' });
  assert.equal(r.status, 200);
});

test('publication claim: sources, targets, suggestions; ignore and approve & import', async () => {
  const cookie = await login();
  const PERSON = '55555555-5555-5555-5555-555555555555';
  const target = `openaire:${PERSON}`;
  dspace.on('GET /api/integration/suggestionsources', () => ({
    json: { _embedded: { suggestionsources: [{ id: 'openaire', total: 2 }] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  dspace.on('GET /api/integration/suggestiontargets/search/findBySource', () => ({
    json: { _embedded: { suggestiontargets: [{ id: target, display: 'Lee, Ann', total: 2 }] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  dspace.on(`GET /api/integration/suggestiontargets/${target}`, () => ({ json: { id: target, display: 'Lee, Ann', total: 2 } }));
  const suggestions = ['s1', 's2'].map((id) => ({
    id: `openaire:${PERSON}:${id}`, display: `Paper ${id}`, score: '0.8', externalSourceUri: `http://x/api/integration/externalsources/openaire/entryValues/${id}`,
    metadata: { 'dc.title': [{ value: `Paper ${id}` }] }, evidences: { reciterScore: { score: '0.8', notes: 'ok' } },
  }));
  dspace.on('GET /api/integration/suggestions/search/findByTargetAndSource', () => ({
    json: { _embedded: { suggestions }, page: { number: 0, size: 10, totalElements: 2, totalPages: 1 } },
  }));
  for (const s of suggestions) {
    dspace.on(`GET /api/integration/suggestions/${s.id}`, () => ({ json: s }));
    dspace.on(`DELETE /api/integration/suggestions/${s.id}`, () => ({ status: 204 }));
  }
  dspace.on('GET /api/core/collections/search/findSubmitAuthorized', () => ({
    json: { _embedded: { collections: [{ uuid: '66666666-6666-6666-6666-666666666666', name: 'Articles' }] }, page: { number: 0, size: 10, totalElements: 1, totalPages: 1 } },
  }));
  dspace.on('POST /api/submission/workspaceitems', () => ({ status: 201, json: { id: 77 } }));

  assert.match(await (await get('/admin/notifications/publication-claim', cookie)).text(), /publication-claim\/openaire/);
  let n = dspace.state.requests.length;
  const targets = await (await get('/admin/notifications/publication-claim/openaire', cookie)).text();
  assert.equal(since(n, (q) => q.path.endsWith('/findBySource'))[0].query.get('sort'), 'display,ASC');
  assert.match(targets, new RegExp(`href="/suggestions/openaire%3A${PERSON}"`));

  const url = `/suggestions/${encodeURIComponent(target)}`;
  n = dspace.state.requests.length;
  const page = await (await get(url, cookie)).text();
  const list = since(n, (q) => q.path.endsWith('/findByTargetAndSource'))[0];
  assert.equal(list.query.get('target'), PERSON);
  assert.equal(list.query.get('source'), 'openaire');
  assert.equal(list.query.get('sort'), 'trust,DESC');
  assert.match(page, /Paper s1/);
  assert.match(page, /<details>/); // evidence
  const token = tokenOf(page);

  n = dspace.state.requests.length;
  let r = await post(url, cookie, { _token: token, action: 'ignore', id: suggestions[0].id });
  assert.equal(r.status, 303);
  assert.equal(since(n, (q) => q.method === 'DELETE').length, 1);

  // approve & import: choose the collection, then POST the external source URI as a uri-list
  const chooser = await (await get(`${url}?import=${encodeURIComponent(suggestions[1].id)}`, cookie)).text();
  assert.match(chooser, /Articles/);
  n = dspace.state.requests.length;
  r = await post(url, cookie, {
    _token: token, action: 'import', id: suggestions[1].id, collection: '66666666-6666-6666-6666-666666666666',
  });
  assert.equal(r.status, 303);
  const created = since(n, (q) => q.method === 'POST' && q.path === '/api/submission/workspaceitems')[0];
  assert.equal(created.query.get('owningCollection'), '66666666-6666-6666-6666-666666666666');
  assert.match(created.headers['content-type'], /text\/uri-list/);
  assert.equal(created.text, suggestions[1].externalSourceUri);
  const after = await (await get(url, cookie)).text();
  assert.match(after, /href='\/workspaceitems\/77\/edit'/);
});
