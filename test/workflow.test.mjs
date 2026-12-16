// MyDSpace and workflow pages against a fake DSpace: the configurations and
// their redirect, the result cards and actions, and the exact REST calls
// (endpoints, content types and bodies) dspace-angular 10.1 sends for claim,
// approve, reject, return to pool, delete / send back, the advanced workflow
// actions and supervision orders.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { uriEncodeBody } from '../plugins/workflow/rest.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const ITEM = {
  uuid: '22222222-2222-2222-2222-222222222222', type: 'item', name: 'Item B',
  metadata: { 'dc.title': [{ value: 'Item B' }], 'dc.contributor.author': [{ value: 'Doe, J.' }], 'dc.date.issued': [{ value: '2026' }] },
};
const WS_ITEM = { ...ITEM, uuid: '33333333-3333-3333-3333-333333333333', name: 'Draft A', metadata: { 'dc.title': [{ value: 'Draft A' }] } };
const COLLECTION = { uuid: '44444444-4444-4444-4444-444444444444', type: 'collection', name: 'Col' };
const GROUP = { uuid: '55555555-5555-5555-5555-555555555555', type: 'group', name: 'Reviewers' };
const WFI = { id: 88, type: 'workflowitem', _embedded: { item: ITEM, submitter: ANN, collection: COLLECTION } };
const WSI = { id: 1534, type: 'workspaceitem', _embedded: { item: WS_ITEM } };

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
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/item/index.mjs', '../plugins/bitstreams/index.mjs',
    '../plugins/search/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs', '../plugins/admin-menu/index.mjs',
    '../plugins/mydspace/index.mjs', '../plugins/workflow/index.mjs']) {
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

let submitter;
let results;
const editable = new Set();
beforeEach(() => {
  editable.clear();
  // site features from state.features, canEditItem of the items in `editable`
  dspace.on('GET /api/authz/authorizations/search/objects', (req, q) => {
    const authorizations = [];
    for (const uuid of q.query.getAll('uuid')) {
      for (const f of q.query.getAll('feature')) {
        if (dspace.state.features.has(f) || (f === 'canEditItem' && editable.has(uuid))) {
          authorizations.push({ id: `${ANN.uuid}_${f}_${q.query.get('type')}_${uuid}`, _embedded: { feature: { id: f } } });
        }
      }
    }
    return { json: { _embedded: { authorizations }, page: { totalElements: authorizations.length } } };
  });
  dspace.state.features = new Set();
  dspace.state.requests.length = 0;
  submitter = true;
  results = [];
  dspace.on('GET /api/core/collections/search/findSubmitAuthorized', () => ({
    json: { _embedded: { collections: submitter ? [COLLECTION] : [] }, page: { totalElements: submitter ? 1 : 0 } },
  }));
  dspace.on('GET /api/discover/search', () => ({
    json: { sortOptions: [{ name: 'lastModified', sortOrder: 'desc' }, { name: 'dc.title', sortOrder: 'asc' }], filters: [] },
  }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: { objects: results.map((o) => ({ hitHighlights: {}, _embedded: { indexableObject: o } })) },
          page: { number: 0, size: 10, totalElements: results.length, totalPages: 1 },
        },
        facets: [],
      },
    },
  }));
  dspace.on('GET /api/workflow/workflowitems/88', () => ({ json: WFI }));
  dspace.on('GET /api/submission/workspaceitems/1534', () => ({ json: WSI }));
  dspace.on('GET /api/config/workflowactions/scorereviewaction', () => ({
    json: { id: 'scorereviewaction', advanced: true, advancedInfo: [{ descriptionRequired: true, maxValue: 5 }] },
  }));
  dspace.on('GET /api/config/workflowactions/selectrevieweraction', () => ({
    json: { id: 'selectrevieweraction', advanced: true, advancedInfo: [{ group: GROUP.uuid }] },
  }));
  dspace.on(`GET /api/eperson/groups/${GROUP.uuid}/epersons`, () => ({ json: { _embedded: { epersons: [ANN] }, page: { number: 0, totalPages: 1 } } }));
  dspace.on(`GET /api/eperson/groups/${GROUP.uuid}`, () => ({ json: GROUP }));
  dspace.on('GET /api/eperson/groups/search/byMetadata', () => ({ json: { _embedded: { groups: [GROUP] }, page: { number: 0, totalPages: 1 } } }));
  dspace.on(`GET /api/core/items/${WS_ITEM.uuid}`, () => ({ json: WS_ITEM }));
  for (const route of ['POST /api/workflow/claimedtasks', 'POST /api/workflow/claimedtasks/7', 'DELETE /api/workflow/claimedtasks/7',
    'DELETE /api/workflow/workflowitems/88', 'DELETE /api/submission/workspaceitems/1534', 'POST /api/core/supervisionorders',
    'DELETE /api/core/supervisionorders/3']) {
    dspace.on(route, () => ({ status: 204 }));
  }
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/mydspace' }),
  });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const post = (path, cookie, fields) => fetch(`${site.base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: new URLSearchParams(fields),
});
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const sent = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);

test('uriEncodeBody: the form body of Angular\'s RequestService', () => {
  assert.equal(uriEncodeBody({ submit_reject: 'true', reason: 'a b&c' }), 'submit_reject=true&reason=a%20b%26c');
  assert.equal(uriEncodeBody({ submit_select_reviewer: true, eperson: ['x', 'y'] }), 'submit_select_reviewer=true&eperson=x&eperson=y');
});

test('mydspace: login required, configuration redirect like myDSpaceGuard', async () => {
  assert.equal((await get('/mydspace')).status, 303);
  const cookie = await login();
  let r = await get('/mydspace', cookie);
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /configuration=workspace$/);
  submitter = false;
  r = await get('/mydspace?configuration=workspace', cookie);
  assert.match(r.headers.get('location'), /configuration=supervisedWorkspace$/);
  const page = await (await get('/mydspace?configuration=workflow', cookie)).text();
  assert.doesNotMatch(page, /New submission/); // only submitters get the button
  assert.match(page, /<option value="workflow" selected>/);
  assert.doesNotMatch(page, /value="workspace"/);
});

test('mydspace: cards, badges and the actions of every result type', async () => {
  const cookie = await login();
  editable.add(WS_ITEM.uuid);
  results = [
    WSI,
    { id: 6, type: 'pooltask', _embedded: { workflowitem: WFI } },
    { id: 7, type: 'claimedtask', _embedded: { workflowitem: WFI, action: { id: 'editaction', options: ['submit_approve', 'submit_reject', 'submit_edit_metadata', 'return_to_pool'] } } },
  ];
  const page = await (await get('/mydspace?configuration=workflow', cookie)).text();
  const search = sent('GET', '/api/discover/search/objects')[0].query;
  assert.equal(search.get('configuration'), 'workflow');
  assert.equal(search.get('sort'), 'lastModified,DESC');
  assert.ok(search.getAll('embed').includes('workflowitem/submitter'));
  for (const status of ['mydspaceWorkspace', 'mydspaceWaitingController', 'mydspaceValidation']) {
    assert.match(page, new RegExp(`status-${status}`));
  }
  assert.match(page, /href="\/workspaceitems\/1534\/view"/);
  assert.match(page, /href="http:\/\/ng\.example\/workspaceitems\/1534\/edit"/); // no local submission page yet
  assert.match(page, /name="action" value="discard"/);
  assert.match(page, /name="action" value="claim"/);
  assert.match(page, /name="option" value="submit_approve"/);
  assert.match(page, /name="option" value="submit_reject"/);
  assert.match(page, /name="action" value="return"/);
  assert.match(page, /href="http:\/\/ng\.example\/workflowitems\/88\/edit"/);
  assert.match(page, /Submitter: <span class="badge">Ann Lee/);
  assert.match(page, /href="\/collections\/44444444/);
  // the submitter came embedded: no facet requests
  assert.equal(sent('GET', '/api/discover/facets/submitter').length, 0);
});

test('mydspace: a reviewer\'s tasks name the submitter DSpace did not embed, from the "submitter" facet', async () => {
  const cookie = await login();
  // DSpace drops the EPerson a reviewer may not read: the workflow item comes without its submitter
  const hidden = { ...WFI, _embedded: { item: ITEM, collection: COLLECTION } };
  results = [
    { id: 6, type: 'pooltask', _embedded: { workflowitem: hidden } },
    { id: 7, type: 'claimedtask', _embedded: { workflowitem: { ...hidden, id: 89 }, action: { id: 'editaction', options: ['submit_approve'] } } },
    { id: 8, type: 'pooltask', _embedded: { workflowitem: { ...hidden, id: 90 } } },
  ];
  const names = { 'PoolTask-6': 'Bob Smith', 'ClaimedTask-7': 'carol@example.org' }; // full name, else the e-mail (EPerson.getFullName)
  dspace.on('GET /api/discover/facets/submitter', (req, q) => {
    const id = /^search\.uniqueid:"(\w+-\d+)"$/.exec(q.query.get('query'))?.[1];
    const label = names[id];
    return { json: { name: 'submitter', _embedded: { values: label ? [{ label, count: 1, authorityKey: 'x' }] : [] } } };
  });
  const page = await (await get('/mydspace?configuration=workflow', cookie)).text();
  const asked = sent('GET', '/api/discover/facets/submitter').map((r) => r.query);
  assert.deepEqual(asked.map((q) => q.get('query')).sort(),
    ['search.uniqueid:"ClaimedTask-7"', 'search.uniqueid:"PoolTask-6"', 'search.uniqueid:"PoolTask-8"']);
  assert.ok(asked.every((q) => q.get('configuration') === 'workflow'));
  const badges = [...page.matchAll(/Submitter: <span class="badge">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(badges, ['Bob Smith', 'carol@example.org', 'N/A']); // N/A only when the index has no submitter either
});

test('tasks: claim, approve, reject with a reason and return to pool send Angular\'s requests', async () => {
  const cookie = await login();
  const token = tokenOf(await (await get('/mydspace?configuration=workflow', cookie)).text());
  const next = '/mydspace?configuration=workflow';

  let r = await post('/mydspace/action', cookie, { _token: token, next, action: 'claim', id: '6' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), next);
  const claim = sent('POST', '/api/workflow/claimedtasks')[0];
  assert.equal(claim.headers['content-type'], 'text/uri-list');
  assert.match(claim.text.trim(), /\/server\/api\/workflow\/pooltasks\/6$/);

  await post('/mydspace/action', cookie, { _token: token, next, action: 'submit', id: '7', option: 'submit_approve' });
  let submit = sent('POST', '/api/workflow/claimedtasks/7');
  assert.equal(submit[0].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(submit[0].text, 'submit_approve=true');

  // no reason: nothing is sent
  r = await post('/mydspace/action', cookie, { _token: token, next, action: 'submit', id: '7', option: 'submit_reject', reason: ' ' });
  assert.equal(r.status, 303);
  assert.equal(sent('POST', '/api/workflow/claimedtasks/7').length, 1);
  await post('/mydspace/action', cookie, { _token: token, next, action: 'submit', id: '7', option: 'submit_reject', reason: 'Bad data' });
  submit = sent('POST', '/api/workflow/claimedtasks/7');
  assert.equal(submit[1].text, 'submit_reject=true&reason=Bad%20data');

  await post('/mydspace/action', cookie, { _token: token, next, action: 'return', id: '7' });
  assert.equal(sent('DELETE', '/api/workflow/claimedtasks/7').length, 1);

  // only the options the action page posts; unsafe next is ignored
  assert.equal((await post('/mydspace/action', cookie, { _token: token, next, action: 'submit', id: '7', option: 'submit_score' })).status, 400);
  r = await post('/mydspace/action', cookie, { _token: token, next: 'https://evil.example/', action: 'claim', id: '6' });
  assert.equal(r.headers.get('location'), '/mydspace');
  // without the form token nothing happens
  assert.equal((await post('/mydspace/action', cookie, { next, action: 'claim', id: '6' })).status, 403);
});

test('workspace item discard asks first, then DELETE', async () => {
  const cookie = await login();
  const token = tokenOf(await (await get('/mydspace?configuration=workspace', cookie)).text());
  let r = await post('/mydspace/action', cookie, { _token: token, next: '/mydspace', action: 'discard', id: '1534' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /_confirm/);
  assert.equal(sent('DELETE', '/api/submission/workspaceitems/1534').length, 0);
  r = await post('/mydspace/action', cookie, { _token: token, next: '/mydspace', action: 'discard', id: '1534', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(sent('DELETE', '/api/submission/workspaceitems/1534').length, 1);
});

test('workflow item: delete expunges, send back does not', async () => {
  const cookie = await login();
  const page = await (await get('/workflowitems/88/delete?next=%2Fadmin%2Fworkflow', cookie)).text();
  assert.match(page, /<td>dc\.title<\/td><td>Item B<\/td>/);
  const token = tokenOf(page);
  let r = await post('/workflowitems/88/delete', cookie, { _token: token, next: '/admin/workflow' });
  assert.equal(r.headers.get('location'), '/admin/workflow');
  assert.equal(sent('DELETE', '/api/workflow/workflowitems/88')[0].query.get('expunge'), 'true');
  r = await post('/workflowitems/88/sendback', cookie, { _token: token, next: '/admin/workflow' });
  assert.equal(sent('DELETE', '/api/workflow/workflowitems/88')[1].query.get('expunge'), 'false');
  assert.equal((await get('/workflowitems/abc/delete', cookie)).status, 404);
});

test('advanced workflow: rating and reviewer selection bodies', async () => {
  const cookie = await login();
  const base = '/workflowitems/88/advanced?workflow=scorereviewaction&claimedTask=7';
  const page = await (await get(base, cookie)).text();
  assert.match(page, /name="score"/);
  const token = tokenOf(page);
  // the review is required by advancedInfo: nothing is sent without it
  let r = await post(base, cookie, { _token: token, score: '4', review: '' });
  assert.equal(r.status, 422);
  assert.equal(sent('POST', '/api/workflow/claimedtasks/7').length, 0);
  r = await post(base, cookie, { _token: token, score: '4', review: 'Good' });
  assert.equal(r.status, 303);
  assert.equal(sent('POST', '/api/workflow/claimedtasks/7')[0].text, 'submit_score=true&score=4&review=Good');

  const sel = '/workflowitems/88/advanced?workflow=selectrevieweraction&claimedTask=7';
  const selPage = await (await get(sel, cookie)).text();
  assert.match(selPage, new RegExp(`value="${ANN.uuid}"`));
  r = await post(sel, cookie, { _token: token });
  assert.equal(r.status, 422);
  r = await post(sel, cookie, { _token: token, eperson: ANN.uuid });
  assert.equal(r.status, 303);
  assert.equal(sent('POST', '/api/workflow/claimedtasks/7')[1].text, `submit_select_reviewer=true&eperson=${ANN.uuid}`);
});

test('administer workflow and supervision orders are for administrators', async () => {
  const cookie = await login();
  assert.equal((await get('/admin/workflow', cookie)).status, 403);
  dspace.state.features = new Set(['administratorOf']);
  dspace.on('GET /api/core/supervisionorders/search/byItem', () => ({
    json: { _embedded: { supervisionorders: [{ id: 3, ordertype: 'EDITOR', _embedded: { group: GROUP } }] } },
  }));
  results = [WFI, WSI];
  const page = await (await get('/admin/workflow', cookie)).text();
  assert.equal(sent('GET', '/api/discover/search/objects')[0].query.get('configuration'), 'supervision');
  assert.match(page, /href="\/workflowitems\/88\/delete\?next=/);
  assert.match(page, /href="\/workflowitems\/88\/sendback\?next=/);
  assert.match(page, /href="\/workspaceitems\/1534\/delete\?next=/);
  assert.match(page, /Reviewers ×/);
  const token = tokenOf(page);

  const form = `/admin/workflow/supervision/${WS_ITEM.uuid}`;
  assert.match(await (await get(form, cookie)).text(), /Reviewers/);
  let r = await post(form, cookie, { _token: token, type: 'EDITOR', group: '' });
  assert.equal(r.status, 422);
  r = await post(form, cookie, { _token: token, type: 'EDITOR', group: GROUP.uuid });
  assert.equal(r.status, 303);
  const create = sent('POST', '/api/core/supervisionorders')[0];
  assert.deepEqual(Object.fromEntries(create.query), { uuid: WS_ITEM.uuid, group: GROUP.uuid, type: 'EDITOR' });

  r = await post('/admin/workflow/supervision-delete', cookie, { _token: token, id: '3', name: 'Reviewers', next: '/admin/workflow', _confirm: '1' });
  assert.equal(r.status, 303);
  assert.equal(sent('DELETE', '/api/core/supervisionorders/3').length, 1);
});

test('mydspace: the live search\'s fragment "search" is the search region alone, private', async () => {
  const cookie = await login();
  const n = dspace.state.requests.length;
  const r = await fetch(`${site.base}/mydspace?configuration=workflow&_fragment=search`, {
    redirect: 'manual', headers: { Cookie: cookie, 'X-Plain-Fragment': 'search' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-plain-fragment'), 'search');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const body = await r.text();
  assert.match(body, /^<div class="search-view" data-instant-region="search" data-live-search="\/mydspace">/);
  assert.doesNotMatch(body, /<html|mds-new|_fragment/);
  // the facets come embedded in the one search request
  assert.equal(dspace.state.requests.slice(n).filter((q) => q.path === '/api/discover/search/objects').length, 1);
  assert.equal(dspace.state.requests.slice(n).filter((q) => q.path.startsWith('/api/discover/facets/')).length, 0);
});
