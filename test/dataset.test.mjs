// The Dataset item page (plugins/entities, plugins/item) against a fake
// DSpace: the fields, order and labels of dspace-angular 10.1's
// dataset.component.html, its relations, the "Related places" field and the
// paginated extended file section ("Bitstreams") with Angular's REST call.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const DATASET = '55555555-5555-5555-5555-555555555555';
const PROJECT = '66666666-6666-6666-6666-666666666666';
const PERSON = '77777777-7777-7777-7777-777777777777';
const BUNDLE = '88888888-8888-8888-8888-888888888888';

let dspace;
let site;

const md = (pairs) => Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, [].concat(v).map((value) => (typeof value === 'object' ? value : { value }))]));

const file = (n) => ({
  uuid: `99999999-9999-9999-9999-99999999999${n}`, type: 'bitstream', name: `data-${n}.csv`, sizeBytes: 2048 * n, metadata: {},
  _embedded: { format: { shortDescription: 'CSV', mimetype: 'text/csv' }, accessStatus: { status: 'open.access' } },
  _links: { content: { href: `http://rest.example/api/core/bitstreams/99999999-9999-9999-9999-99999999999${n}/content` } },
});

before(async () => {
  dspace = await fakeDSpace();
  dspace.on(`GET /api/core/items/${DATASET}`, () => ({
    json: {
      uuid: DATASET, type: 'item', name: 'Rainfall', entityType: 'Dataset', metadata: md({
        'dc.title': 'Rainfall',
        'dc.date.issued': '2024-05-01',
        'dc.contributor.author': ['Plain, Author', { value: 'Linked, Person', authority: `virtual::12` }],
        'relation.isAuthorOfDataset': PERSON,
        'relation.isProjectOfDataset': PROJECT,
        'dc.description.abstract': 'Daily rainfall.',
        'dc.description': 'Measured by hand.',
        'dc.subject': 'weather',
        'dc.identifier.citation': 'Cite the data',
        'dc.identifier.uri': 'http://hdl.example/ds',
        'datacite.relation.isSupplementedBy': 'http://suppl.example/1',
        'datacite.relation.isReviewedBy': 'http://review.example/1',
        'dc.rights': 'CC-BY',
        'journal.title': 'Not on a Dataset page',
        'dcterms.spatial': 'near the river',
      }),
    },
  }));
  dspace.on(`GET /api/core/items/${DATASET}/bundles`, () => ({
    json: {
      _embedded: {
        bundles: [{
          uuid: BUNDLE, name: 'ORIGINAL',
          _embedded: { bitstreams: { _embedded: { bitstreams: [file(1)] }, page: { totalElements: 7 } } },
        }],
      },
    },
  }));
  dspace.on(`GET /api/core/bundles/${BUNDLE}/bitstreams`, (req, { query }) => {
    const page = Number(query.get('page'));
    const files = page === 0 ? [1, 2, 3, 4, 5] : [6, 7];
    return { json: { _embedded: { bitstreams: files.map(file) }, page: { number: page, size: 5, totalElements: 7, totalPages: 2 } } };
  });
  dspace.on('GET /api/discover/search/objects', () => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: {
            objects: [
              { _embedded: { indexableObject: { uuid: PROJECT, type: 'item', name: 'Rain project', entityType: 'Project', metadata: md({ 'dc.title': 'Rain project' }) } } },
              { _embedded: { indexableObject: { uuid: PERSON, type: 'item', name: 'Linked, Person', entityType: 'Person', metadata: md({ 'dc.title': 'Linked, Person' }) } } },
            ],
          },
          page: { number: 0, size: 2, totalElements: 2, totalPages: 1 },
        },
      },
    },
  }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10, geospatial: { itemPage: true },
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs',
    '../plugins/item/index.mjs', '../plugins/entities/index.mjs', '../plugins/geospatial/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const get = (path) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: { 'Accept-Language': 'en' } });
const since = (n) => dspace.state.requests.slice(n);
/** Asserts that the strings appear in the page in this order. */
function inOrder(page, parts) {
  let at = -1;
  for (const part of parts) {
    const i = page.indexOf(part, at + 1);
    assert.ok(i > at, `"${part}" after the previous part`);
    at = i;
  }
}

test('Dataset: /items/<uuid> goes to /entities/dataset/<uuid>', async () => {
  const r = await get(`/items/${DATASET}`);
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), `/entities/dataset/${DATASET}`);
});

test('Dataset page: Angular\'s fields, order and labels', async () => {
  const r = await get(`/entities/dataset/${DATASET}`);
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /<h1><span class="title-prefix">Dataset<\/span> Rainfall<\/h1>/);
  assert.match(page, /class="item-page entity-dataset"/);
  const [side, main] = page.split('<aside>')[1].split('</aside>');
  inOrder(side, ['<h3>Date</h3>', '2024-05-01', '<h3>Authors</h3>', 'Plain, Author', `/entities/person/${PERSON}`]);
  // no file list, journal fields in the left column (untyped and Publication pages have them)
  assert.doesNotMatch(side, /<h3>Files<\/h3>|Not on a Dataset page/);
  inOrder(main, ['<h3>Research Projects</h3>', `/entities/project/${PROJECT}`, '<h3>Abstract</h3>',
    // Angular has no translation for its label and shows the key
    '<h3>dataset.page.description</h3>', 'Measured by hand.',
    '<h3>Keywords</h3>', 'weather', '<h3>Citation</h3>', '<h3>URI</h3>', '<h3>Supplemented By</h3>',
    '<h3>Related places</h3>', 'Full item page']);
  // no review and licence fields on Angular's Dataset page
  assert.doesNotMatch(page, /review\.example|CC-BY/);
  // the authors' relation of a Dataset
  const search = dspace.state.requests.findLast((q) => q.path === '/api/discover/search/objects');
  assert.match(search.query.get('query'), new RegExp(`${PROJECT}.*${PERSON}|${PERSON}.*${PROJECT}`));
});

test('Dataset page: "Related places" for a value that is neither a point nor a box', async () => {
  const page = await (await get(`/entities/dataset/${DATASET}`)).text();
  assert.match(page, /<h3>Related places<\/h3>/);
  const m = /data-geo-map="([^"]*)"/.exec(page);
  const data = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  assert.deepEqual([data.points, data.boxes, data.fit], [[], [], []]);
});

test('Dataset page: the extended file section, Angular\'s REST call and pagination (efs.page)', async () => {
  let n = dspace.state.requests.length;
  const page = await (await get(`/entities/dataset/${DATASET}`)).text();
  const asked = since(n).filter((q) => q.path.startsWith('/api/core/bundles/'));
  assert.deepEqual(asked.map((q) => `${q.path}?${q.query}`), [`/api/core/bundles/${BUNDLE}/bitstreams?page=0&size=5&embed=format&embed=accessStatus`]);
  const section = page.slice(page.indexOf('<section class="field extended-files">'));
  assert.ok(page.indexOf('<section class="field extended-files">') > page.indexOf('</aside>'));
  inOrder(section, ['<h3>Bitstreams</h3>', '>Document</th>', '>Type</th>', '>Size</th>', 'data-1.csv', 'CSV', 'data-5.csv']);
  assert.match(section, /<a href="\/bitstreams\/99999999-9999-9999-9999-999999999991\/download" title="Download data-1\.csv"/);
  assert.doesNotMatch(section, /data-6\.csv/);
  assert.match(section, /href="\/entities\/dataset\/55555555-5555-5555-5555-555555555555\?efs\.page=2"/);

  n = dspace.state.requests.length;
  const second = await (await get(`/entities/dataset/${DATASET}?efs.page=2`)).text();
  assert.equal(since(n).find((q) => q.path.startsWith('/api/core/bundles/')).query.get('page'), '1');
  assert.match(second, /data-7\.csv/);
  assert.doesNotMatch(second.slice(second.indexOf('extended-files')), /data-1\.csv/);

  // not on the full item page
  n = dspace.state.requests.length;
  await (await get(`/entities/dataset/${DATASET}/full`)).text();
  assert.ok(!since(n).some((q) => q.path.startsWith('/api/core/bundles/')));
});
