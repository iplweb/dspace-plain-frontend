// Content reports and audit log (plugins/admin-reports) against a fake DSpace:
// the REST calls dspace-angular 10.1 makes, the forms without JavaScript.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import {
  exportParameters, filteredItemsQuery, readPredicates,
} from '../plugins/admin-reports/reports.mjs';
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
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/admin-reports/index.mjs']) {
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
const requestsSince = (n, path) => dspace.state.requests.slice(n).filter((q) => q.path === path);

test('reports: anonymous visitors log in first, users without administratorOf get 403', async () => {
  let r = await get('/admin/reports/collections');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^\/login\?next=/);
  dspace.state.features = new Set();
  const cookie = await login();
  r = await get('/admin/reports/queries', cookie);
  assert.equal(r.status, 403);
  r = await get('/auditlogs', cookie);
  assert.equal(r.status, 403);
});

test('filtered collections: filters in Angular\'s order, summary and rows', async () => {
  dspace.on('GET /api/contentreport/filteredcollections', () => ({
    json: {
      summary: { nb_total_items: 7, all_filters_value: 2, values: { is_item: 7, has_pdf_original: 2 } },
      collections: [{
        label: 'Coll A', handle: '1/2', community_label: 'Comm', community_handle: '1/1', nb_total_items: 7, all_filters_value: 2,
        values: { is_item: 7 },
      }],
    },
  }));
  const cookie = await login();
  // the form alone does not run the report
  let n = dspace.state.requests.length;
  let page = await (await get('/admin/reports/collections', cookie)).text();
  assert.equal(requestsSince(n, '/api/contentreport/filteredcollections').length, 0);
  assert.match(page, /name="filters" value="has_restricted_metadata"/);
  n = dspace.state.requests.length;
  page = await (await get('/admin/reports/collections?filters=has_pdf_original&filters=is_item&filters=bogus&action=run', cookie)).text();
  const [call] = requestsSince(n, '/api/contentreport/filteredcollections');
  assert.equal(call.query.toString(), 'filters=is_item&filters=has_pdf_original');
  assert.match(page, /<a href="\/handle\/1\/2" target="_blank">Coll A<\/a>/);
  assert.match(page, /Has PDF original|PDF/);
  assert.match(page, /<td class="num">0<\/td>/); // missing value shown as 0
  // select all checks every filter, without running
  n = dspace.state.requests.length;
  page = await (await get('/admin/reports/collections?action=select-all', cookie)).text();
  assert.equal((page.match(/name="filters" value="[^"]+" checked/g) ?? []).length, 31);
  assert.equal(requestsSince(n, '/api/contentreport/filteredcollections').length, 0);
});

test('filtered items: query string as toQueryString(), presets, rows, Publication collections', () => {
  const q = filteredItemsQuery({
    page: 1, limit: '25', collections: [''], predicates: [['dc.title', 'doesnt_exist', ''], ['*', 'like', '% and %']],
    filters: ['has_pdf_original', 'is_item'], additionalFields: ['dc.subject'],
  });
  assert.equal(q, 'pageNumber=1&pageLimit=25&collections=&queryPredicates=dc.title%3Adoesnt_exist'
    + '&queryPredicates=*%3Alike%3A%25%20and%20%25&filters=is_item&filters=has_pdf_original&additionalFields=dc.subject');
  assert.deepEqual(readPredicates(new URLSearchParams('action=preset&presetQuery=q4')), [['dc.contributor.author', 'like', '% and %']]);
  assert.deepEqual(readPredicates(new URLSearchParams('pf=a&po=exists&pv=&pf=b&po=equals&pv=x&action=remove-0')), [['b', 'equals', 'x']]);
  assert.equal(readPredicates(new URLSearchParams('pf=a&po=exists&pv=&action=add-row')).length, 2);
  assert.deepEqual(exportParameters(new URLSearchParams('collections=&collections=c1&pf=dc.title&po=exists&pv=&pf=*&po=&pv=&filters=is_item')), [
    { name: '-c', value: 'c1' }, { name: '-qp', value: 'dc.title:exists' }, { name: '-f', value: 'filters=is_item' },
  ]);
});

test('filtered items page: REST calls, results table, paging, CSV export', async () => {
  dspace.on('GET /api/core/communities', () => ({ json: { _embedded: { communities: [{ uuid: 'cm1', name: 'Comm One' }] }, page: { totalElements: 1 } } }));
  dspace.on('GET /api/core/communities/cm1/collections', () => ({
    json: {
      _embedded: {
        collections: [
          { uuid: 'col-pub', name: 'Pubs', metadata: { 'dspace.entity.type': [{ value: 'Publication' }] } },
          { uuid: 'col-other', name: 'People', metadata: { 'dspace.entity.type': [{ value: 'Person' }] } },
        ],
      },
    },
  }));
  dspace.on('GET /api/core/metadataschemas', () => ({ json: { _embedded: { metadataschemas: [{ id: 1, prefix: 'dc' }] } } }));
  dspace.on('GET /api/core/metadatafields/search/bySchema', () => ({
    json: { _embedded: { metadatafields: [{ element: 'title', qualifier: null }, { element: 'subject', qualifier: 'other' }] } },
  }));
  dspace.on('GET /api/system/scripts/metadata-export-filtered-items-report', () => ({ json: { id: 'metadata-export-filtered-items-report' } }));
  dspace.on('GET /api/contentreport/filtereditems', () => ({
    json: {
      itemCount: 12,
      items: [{ uuid: 'it1', name: 'An item', handle: '1/9', owningCollection: { name: 'Pubs', handle: '1/5' }, metadata: { 'dc.title': [{ value: 'An item' }, { value: 'Second' }] } }],
    },
  }));
  dspace.on('POST /api/system/scripts/metadata-export-filtered-items-report/processes', () => ({ status: 201, json: { processId: 77 } }));
  const cookie = await login();
  let n = dspace.state.requests.length;
  let page = await (await get('/admin/reports/queries', cookie)).text();
  assert.equal(requestsSince(n, '/api/contentreport/filtereditems').length, 0);
  assert.ok(requestsSince(n, '/api/core/communities').some((q) => q.query.get('size') === '10000'));
  assert.match(page, /<option value="cm1" disabled>Comm One<\/option>/);
  assert.match(page, /<option value="col-pub">–Pubs<\/option>/);
  assert.doesNotMatch(page, /–People/);
  assert.match(page, /<option>dc\.title\.\*<\/option>/); // unqualified fields also as "element.*"
  assert.match(page, /<option>dc\.subject\.other<\/option>/);
  // a preset fills the rows
  page = await (await get('/admin/reports/queries?action=preset&presetQuery=q1', cookie)).text();
  assert.match(page, /<option value="doesnt_exist" selected>/);
  // run, page 2
  n = dspace.state.requests.length;
  page = await (await get('/admin/reports/queries?collections=&pf=dc.title&po=exists&pv=&pageLimit=10&additionalFields=dc.title&page=2', cookie)).text();
  const [call] = requestsSince(n, '/api/contentreport/filtereditems');
  assert.equal(call.query.toString(), 'pageNumber=1&pageLimit=10&collections=&queryPredicates=dc.title%3Aexists&additionalFields=dc.title');
  assert.match(page, /<td class="num">11<\/td><td>it1<\/td>/);
  assert.match(page, /<div>An item<\/div><div>Second<\/div>/);
  assert.match(page, /Page 2 of 2/);
  assert.match(page, /action="\/admin\/reports\/queries\/export"/);
  assert.match(page, /<a href="\/handle\/1\/9" target="_blank">1\/9<\/a>/);
  // HANDLE_INTERNAL_ONLY: no handle column, the title links to the item
  site.app.config.handles = { internalOnly: true };
  try {
    const internal = await (await get('/admin/reports/queries?collections=&pf=dc.title&po=exists&pv=&pageLimit=10&additionalFields=dc.title&page=2', cookie)).text();
    assert.doesNotMatch(internal, /1\/9|>URI</);
    assert.match(internal, /<td><a href="\/items\/it1" target="_blank">An item<\/a><\/td>/);
  } finally {
    delete site.app.config.handles;
  }
  // export
  const token = /name="_token" value="([^"]+)"/.exec(page)[1];
  n = dspace.state.requests.length;
  const r = await fetch(`${site.base}/admin/reports/queries/export`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie },
    body: new URLSearchParams([['_token', token], ['collections', ''], ['pf', 'dc.title'], ['po', 'exists'], ['pv', ''], ['filters', 'is_item']]),
  });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'http://ng.example/processes/77');
  const [post] = requestsSince(n, '/api/system/scripts/metadata-export-filtered-items-report/processes');
  assert.match(post.headers['content-type'], /^multipart\/form-data/);
  assert.match(post.text, /name="properties"\r\n\r\n\[\{"name":"-qp","value":"dc.title:exists"\},\{"name":"-f","value":"filters=is_item"\}\]/);
});

const EVENT = {
  id: 'ev1', eventType: 'MODIFY_METADATA', timeStamp: '2026-01-02T03:04:05Z', objectUUID: 'obj-1', objectType: 'ITEM',
  subjectUUID: 'sub-1', subjectType: 'COLLECTION', metadataField: 'dc_title', value: 'New', place: 0, confidence: null,
  _embedded: { eperson: { metadata: { 'eperson.firstname': [{ value: 'Ann' }], 'eperson.lastname': [{ value: 'Lee' }] } } },
};

test('audit overview: newest first with the EPerson, details, links to objects that resolve', async () => {
  dspace.on('GET /api/system/auditevents', () => ({
    json: { _embedded: { auditevents: [EVENT, { ...EVENT, id: 'ev2', metadataField: null, value: null, place: null, _embedded: {} }] }, page: { number: 0, size: 10, totalPages: 1, totalElements: 2 } },
  }));
  dspace.on('GET /api/dso/find', (req, q) => (q.query.get('uuid') === 'obj-1'
    ? { json: { uuid: 'obj-1', type: 'item', name: 'X' } } : { status: 404, json: { message: 'nope' } }));
  const cookie = await login();
  const n = dspace.state.requests.length;
  const page = await (await get('/auditlogs', cookie)).text();
  const [call] = requestsSince(n, '/api/system/auditevents');
  assert.equal(call.query.toString(), 'page=0&size=10&sort=timeStamp%2CDESC&embed=eperson');
  assert.match(page, /<summary>MODIFY_METADATA<\/summary>/);
  assert.match(page, /dc\.title/);
  assert.match(page, /<td>Ann Lee<\/td><td>2026-01-02 03:04:05<\/td>/);
  assert.match(page, /<td>n\/a<\/td>/);
  assert.match(page, /<a href="\/items\/obj-1\/auditlogs">obj-1<\/a>/);
  assert.match(page, /<span>sub-1<\/span>/);
});

test('audit of one object: findByObject, the other object, back link; 404 message', async () => {
  const uuid = '9b9b9b9b-1111-2222-3333-444444444444';
  dspace.on(`GET /api/core/items/${uuid}`, () => ({ json: { uuid, name: 'My item', type: 'item', metadata: {} } }));
  dspace.on('GET /api/system/auditevents/search/findByObject', () => ({
    json: { _embedded: { auditevents: [{ ...EVENT, objectUUID: uuid, _links: { subject: { href: `${dspace.rest}/api/core/collections/sub-1` } } }] }, page: { number: 0, size: 10, totalPages: 1, totalElements: 1 } },
  }));
  dspace.on('GET /api/core/collections/sub-1', () => ({ json: { uuid: 'sub-1', name: 'Parent coll', type: 'collection' } }));
  const cookie = await login();
  const n = dspace.state.requests.length;
  let page = await (await get(`/items/${uuid}/auditlogs`, cookie)).text();
  const [call] = requestsSince(n, '/api/system/auditevents/search/findByObject');
  assert.equal(call.query.get('object'), uuid);
  assert.equal(call.query.get('sort'), 'timeStamp,DESC');
  assert.match(page, /Parent coll <em>\(collection\)<\/em>/);
  assert.match(page, new RegExp(`<a href="/items/${uuid}">My item</a>`));
  dspace.on('GET /api/system/auditevents/search/findByObject', () => ({ status: 404, json: { message: 'disabled' } }));
  page = await (await get(`/items/${uuid}/auditlogs`, cookie)).text();
  assert.match(page, /<h2>Audit feature is currently disabled<\/h2>/);
});
