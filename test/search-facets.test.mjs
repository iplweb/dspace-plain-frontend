// Search facets (plugins/search) against a fake DSpace: DSpace's link of every
// facet value repeats the filters already applied and appends the value's own
// filter last. Only the values that are applied are marked as selected (as in
// dspace-angular 10.1); clicking another value adds its filter.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

let dspace;
let site;

before(async () => {
  dspace = await fakeDSpace();
  dspace.on('GET /api/discover/search', () => ({
    json: { filters: [{ filter: 'subject', hasFacets: true, type: 'text', openByDefault: true }], sortOptions: [] },
  }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalElements: 0, totalPages: 0 } } } },
  }));
  dspace.on('GET /api/discover/facets/subject', () => {
    const link = (v) => ({ search: { href: `${dspace.rest}/api/discover/search/objects?f.subject=communication,equals&f.subject=${v},equals` } });
    return {
      json: {
        name: 'subject',
        _embedded: { values: [{ label: 'communication', count: 61, _links: link('communication') }, { label: 'komunikacja', count: 50, _links: link('komunikacja') }] },
      },
    };
  });
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs']) {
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

test('only the applied facet value is selected; another value adds its filter', async () => {
  const res = await fetch(`${site.base}/search?f.subject=communication%2Cequals`, { headers: { 'Accept-Language': 'en' } });
  assert.equal(res.status, 200);
  const page = await res.text();
  const items = [...page.matchAll(/<li( class="selected")?><a href="([^"]*)"[^>]*>([^<]*)<\/a> <span class="count">/g)]
    .map(([, sel, href, label]) => ({ selected: Boolean(sel), href: href.replaceAll('&amp;', '&'), label: label.trim() }));
  const comm = items.find((x) => x.label.endsWith('communication'));
  const komu = items.find((x) => x.label === 'komunikacja');
  assert.ok(comm.selected);
  assert.equal(comm.href, '/search');
  assert.ok(!komu.selected);
  assert.deepEqual(new URL(komu.href, 'http://x').searchParams.getAll('f.subject'), ['communication,equals', 'komunikacja,equals']);
});
