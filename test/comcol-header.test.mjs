// The community/collection page header (plugins/communities) against a fake
// DSpace: like dspace-angular 10.1's community-page and collection-page
// templates it shows the introductory text (dc.description) and news, but
// not the short description (dc.description.abstract), which Angular uses
// only in lists and the meta description.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';

const COMMUNITY = '12121212-1212-1212-1212-121212121212';

let dspace;
let site;

before(async () => {
  dspace = await fakeDSpace();
  dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({
    json: {
      uuid: COMMUNITY, type: 'community', name: 'Theses', metadata: {
        'dc.title': [{ value: 'Theses' }],
        'dc.description': [{ value: 'Introductory text' }],
        'dc.description.abstract': [{ value: 'Short description' }],
        'dc.description.tableofcontents': [{ value: 'Latest news' }],
      },
    },
  }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs',
    '../plugins/communities/index.mjs']) {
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

test('the header shows the introductory text and news, not the short description', async () => {
  const res = await fetch(`${site.base}/communities/${COMMUNITY}/subcoms-cols`, { headers: { 'Accept-Language': 'en' } });
  assert.equal(res.status, 200);
  const page = await res.text();
  const header = page.slice(page.indexOf('<header class="dso-head">'), page.indexOf('</header>', page.indexOf('<header class="dso-head">')));
  assert.match(header, /Introductory text/);
  assert.match(header, /Latest news/);
  assert.doesNotMatch(header, /Short description/);
  // Angular's meta description still uses the short description.
  assert.match(page, /<meta name="description" content="Short description">/);
});
