// Renders every page type against a running DSpace backend.
// REST=http://localhost:8080/server npm test  (skipped when the backend does not answer)

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import config from '../ungular.config.mjs';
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
async function rest(path) {
  return (await fetch(`${REST}${path}`)).json();
}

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

async function page(path, status = 200) {
  const response = await fetch(base + path, { redirect: 'manual' });
  assert.equal(response.status, status, `${path} -> ${response.status}`);
  return response;
}

test('home, search, browse, community list, info, 404', { skip }, async () => {
  for (const path of ['/', '/search?query=a', '/browse/title', '/browse/author', '/community-list',
    '/info/privacy', '/info/end-user-agreement']) {
    const text = await (await page(path)).text();
    assert.match(text, /<main id="main"/);
  }
  await page('/nope', 404);
  await page('/items/not-a-uuid', 404);
});

test('item, full item, community, collection, entity redirect', { skip }, async () => {
  const found = await rest('/api/discover/search/objects?dsoType=ITEM&size=1');
  const item = found._embedded.searchResult._embedded.objects[0]._embedded.indexableObject;
  const first = await page(`/items/${item.uuid}`, item.entityType && item.entityType !== 'none' ? 301 : 200);
  const url = first.status === 301 ? first.headers.get('location') : `/items/${item.uuid}`;
  assert.match(await (await page(url)).text(), /<h1>/);
  await page(`${url}/full`);
  const communities = await rest('/api/core/communities/search/top?size=1');
  await page(`/communities/${communities._embedded.communities[0].uuid}`);
  const collections = await rest('/api/core/collections?size=1');
  await page(`/collections/${collections._embedded.collections[0].uuid}`);
});
