// The core layout's result card (themes other than dspace, e.g. iplweb): the
// thumbnail links to the item, as in Angular's item-search-result-list-element.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { html } from '../src/core/html.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;

const uuid = '11111111-1111-1111-1111-111111111111';
const item = { type: 'item', uuid, name: 'A title', entityType: null, metadata: { 'dc.title': [{ value: 'A title' }] }, _embedded: {} };
const person = { ...item, entityType: 'Person' };

before(async () => {
  dspace = await fakeDSpace();
  const app = createApp({
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en'],
    colorScheme: 'auto', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 60000, inlineCss: true,
    pageSize: 10, plugins: [],
  });
  await app.use(new URL('../src/layout/index.mjs', import.meta.url).href);
  const withThumb = { ...item, _embedded: { thumbnail: { _links: { content: { href: `${dspace.rest}/api/core/bitstreams/t/content` } } } } };
  app.route('/thumb', (ctx) => ({ title: 't', body: html`${ctx.c.itemCard(withThumb)}` }));
  app.route('/none', (ctx) => ({ title: 't', body: html`${ctx.c.itemCard(item)}` }));
  app.route('/person', (ctx) => ({ title: 't', body: html`${ctx.c.itemCard(person)}` }));
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
});
after(async () => {
  await site.close();
  dspace.close();
});

test('result card: the thumbnail (or its placeholder) links to the item, out of the tab order', async () => {
  const page = await (await fetch(`${site.base}/thumb`)).text();
  assert.match(page, new RegExp(`<a class="thumb-link" href="/items/${uuid}" tabindex="-1" aria-hidden="true"><img class="thumb" src="[^"]+"`));
  const none = await (await fetch(`${site.base}/none`)).text();
  assert.match(none, /<a class="thumb-link" href="[^"]+" tabindex="-1" aria-hidden="true"><span class="thumb placeholder"/);
  // an entity without a thumbnail has no placeholder, so no empty link either
  const ent = await (await fetch(`${site.base}/person`)).text();
  assert.doesNotMatch(ent, /<a class="thumb-link"/);
});
