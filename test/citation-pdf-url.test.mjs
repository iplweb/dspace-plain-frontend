// Google Scholar's citation_pdf_url (plugins/item) points only at a PDF a
// visitor can download: not at a hidden file or a file under embargo.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const MIXED = '11111111-1111-1111-1111-111111111111';
const HIDDEN = '22222222-2222-2222-2222-222222222222';
const EMBARGO = '33333333-3333-3333-3333-333333333333';

let dspace;
let site;

const pdf = (n, status, extra = {}) => ({
  uuid: `99999999-9999-9999-9999-99999999999${n}`, type: 'bitstream', name: `book-${n}.pdf`, sizeBytes: 1024, metadata: {},
  _embedded: { format: { shortDescription: 'Adobe PDF', mimetype: 'application/pdf' }, accessStatus: { status, ...extra } },
  _links: { content: { href: `http://rest.example/api/core/bitstreams/99999999-9999-9999-9999-99999999999${n}/content` } },
});

function item(uuid, files) {
  dspace.on(`GET /api/core/items/${uuid}`, () => ({
    json: { uuid, type: 'item', name: 'A book', metadata: { 'dc.title': [{ value: 'A book' }] } },
  }));
  dspace.on(`GET /api/core/items/${uuid}/bundles`, () => ({
    json: { _embedded: { bundles: [{ uuid: `b${uuid.slice(1)}`, name: 'ORIGINAL', _embedded: { bitstreams: { _embedded: { bitstreams: files }, page: { totalElements: files.length } } } }] } },
  }));
}

before(async () => {
  dspace = await fakeDSpace();
  item(MIXED, [pdf(1, 'restricted'), pdf(2, 'open.access')]);
  item(HIDDEN, [pdf(3, 'restricted')]);
  item(EMBARGO, [pdf(4, 'embargo', { embargoDate: '2099-01-01' })]);
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs', '../plugins/item/index.mjs']) {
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

const page = async (uuid) => {
  const res = await fetch(`${site.base}/items/${uuid}`, { headers: { 'Accept-Language': 'en' } });
  assert.equal(res.status, 200);
  return res.text();
};
const pdfUrls = (html) => [...html.matchAll(/<meta name="citation_pdf_url" content="([^"]*)">/g)].map((m) => m[1]);

test('citation_pdf_url skips a hidden PDF and takes the open one', async () => {
  const urls = pdfUrls(await page(MIXED));
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/bitstreams\/99999999-9999-9999-9999-999999999992\/download$/);
});

test('no citation_pdf_url when the only PDF is hidden', async () => {
  const html = await page(HIDDEN);
  assert.deepEqual(pdfUrls(html), []);
  assert.match(html, /<meta name="citation_title" content="A book">/);
});

test('no citation_pdf_url when the only PDF is under embargo', async () => {
  assert.deepEqual(pdfUrls(await page(EMBARGO)), []);
});
