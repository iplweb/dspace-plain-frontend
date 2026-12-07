// Anonymous features that follow dspace-angular 10.1 (plugins: bitstreams,
// item, entities, search, communities, home, chrome, info, statistics), against
// a running DSpace backend. Skipped when the backend does not answer.
// REST=http://localhost:8080/server node --test test/anonymous.test.mjs

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';

const REST = process.env.REST ?? config.rest;
let backendUp = false;
try {
  backendUp = (await fetch(`${REST}/api`, { signal: AbortSignal.timeout(3000) })).ok;
} catch (error) {
  if (!(error instanceof TypeError || error.name === 'TimeoutError')) {
    throw error;
  }
}
const skip = backendUp ? false : `backend ${REST} not available`;

let server;
let base;
const rest = async (path) => (await fetch(`${REST}${path}`)).json();
const first = (body) => body._embedded.searchResult._embedded.objects[0]?._embedded.indexableObject;

before(async () => {
  if (!backendUp) {
    return;
  }
  const app = await buildApp({ ...config, rest: REST, publicRest: process.env.PUBLIC_REST ?? REST, cache: { max: 0 } });
  server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

async function get(path, status = 200) {
  const response = await fetch(base + path, { redirect: 'manual', headers: { 'Accept-Language': 'en' } });
  assert.equal(response.status, status, `${path} -> ${response.status}`);
  return response;
}

test('files go through this server: download, thumbnail, DSpace 6 URLs', { skip }, async () => {
  const item = first(await rest('/api/discover/search/objects?dsoType=ITEM&size=1&f.has_content_in_original_bundle=true,equals'));
  const bundles = await rest(`/api/core/items/${item.uuid}/bundles?embed=bitstreams`);
  const original = bundles._embedded.bundles.find((b) => b.name === 'ORIGINAL');
  const file = original._embedded.bitstreams._embedded.bitstreams[0];
  const download = await get(`/bitstreams/${file.uuid}/download`);
  assert.equal(Number(download.headers.get('content-length')), file.sizeBytes);
  await download.arrayBuffer();
  const ranged = await fetch(`${base}/bitstreams/${file.uuid}/download`, { headers: { Range: 'bytes=0-9' } });
  assert.equal(ranged.status, 206);
  await ranged.arrayBuffer();
  await get('/bitstreams/00000000-0000-0000-0000-000000000000/download', 404);
  // As in Angular (ItemPageResolver), an entity item answers 301 to /entities/<type>/<uuid>: follow it.
  let page = await fetch(`${base}/items/${item.uuid}`, { redirect: 'manual', headers: { 'Accept-Language': 'en' } });
  if (page.status === 301) {
    const location = page.headers.get('location');
    assert.match(location, new RegExp(`^/entities/[^/]+/${item.uuid}$`));
    page = await get(location);
  }
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, new RegExp(`${REST}/api/core/bitstreams/[^"]*/content`), 'no backend content URLs in the page');
  const legacy = await get(`/bitstream/handle/${item.handle}/${encodeURIComponent(file.name)}?sequence=${file.sequenceId}`, 301);
  assert.equal(legacy.headers.get('location'), `/bitstreams/${file.uuid}/download`);
});

test('lookups: /handle, /id/handle, /id/uuid, legacy /id, unknown identifier', { skip }, async () => {
  const item = first(await rest('/api/discover/search/objects?dsoType=ITEM&size=1'));
  for (const path of [`/handle/${item.handle}`, `/id/handle/${item.handle}`, `/id/uuid/${item.uuid}`, `/id/${item.handle}`]) {
    assert.match((await get(path, 301)).headers.get('location'), new RegExp(item.uuid));
  }
  assert.match(await (await get('/id/uuid/00000000-0000-0000-0000-000000000000', 404)).text(), /No item found for the identifier/);
});

test('person page: Angular fields, no dc.description, related search tab', { skip }, async () => {
  const person = first(await rest('/api/discover/search/objects?dsoType=ITEM&size=1&f.entityType=Person,equals'));
  if (!person) {
    return;
  }
  const html = await (await get(`/entities/person/${person.uuid}`)).text();
  assert.doesNotMatch(html, /<h3>Description<\/h3>/);
  assert.match(html, /Now showing|Your search returned no results/);
  assert.match(html, /Full item page/);
});

test('search: Angular parameters, facets, date range, facet value search', { skip }, async () => {
  let html = await (await get('/search?spc.rpp=5&spc.sf=dc.title&spc.sd=ASC')).text();
  assert.match(html, /Now showing 1 - 5 of \d+/);
  assert.match(html, /<option value="dc.title,ASC" selected>Title Ascending/);
  html = await (await get('/search?f.dateIssued.min=1900&f.dateIssued.max=2100')).text();
  assert.match(html, /Start date: 1900/);
  const redirect = await get('/search?fq.author=a', 302);
  assert.equal(redirect.headers.get('location'), '/search?f.author=a%2Cquery');
  await get('/search/default');
});

test('home, community tabs, collection, info pages, statistics menu', { skip }, async () => {
  const home = await (await get('/')).text();
  assert.match(home, /Communities in DSpace/);
  assert.match(home, /Recent Submissions/);
  assert.match(home, /copyright © 2002-/);
  const community = (await rest('/api/core/communities/search/top?size=1'))._embedded.communities[0];
  for (const path of ['', '/search', '/subcoms-cols', '/browse/title']) {
    const text = await (await get(`/communities/${community.uuid}${path}`)).text();
    assert.match(text, /Permanent URI for this community|<h1>/);
  }
  await get('/info/accessibility');
  const feedback = await rest(`/api/authz/authorizations/search/object?uri=${encodeURIComponent(`${process.env.PUBLIC_REST ?? REST}/api/core/sites/${(await rest('/api/core/sites'))._embedded.sites[0].uuid}`)}&feature=canSendFeedback`);
  await get('/info/feedback', feedback.page.totalElements ? 200 : 403);
  const bad = await fetch(`${base}/_plain/feedback`, { method: 'POST', body: 'email=x&message=', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(bad.status, 400);
});
