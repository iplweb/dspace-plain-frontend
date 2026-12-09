// Hardening found in a security review: the site's address taken from a
// forged Host (or X-Forwarded-Host) never reaches other visitors through the page cache (without
// PUBLIC_URL), and only a real creativecommons.org address shows as a
// Creative Commons licence. Redirects and cross-site posts: test/xss.test.mjs;
// multipart limits: test/foundation.test.mjs.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { actsSite, md } from './helpers/acts-site.mjs';

const ITEM = '22222222-2222-2222-2222-222222222222';
const CC_ITEM = '33333333-3333-3333-3333-333333333333';
const FAKE_CC = '44444444-4444-4444-4444-444444444444';
const item = (uuid, metadata) => ({ uuid, type: 'item', name: 'Paper', handle: '11089/42', inArchive: true, metadata: md(metadata) });

function serveItems(site) {
  site.dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item(ITEM, { 'dc.title': 'Paper' }) }));
  site.dspace.on(`GET /api/core/items/${CC_ITEM}`, () => ({
    json: item(CC_ITEM, { 'dc.title': 'Paper', 'dc.rights': 'CC BY 4.0', 'dc.rights.uri': 'https://creativecommons.org/licenses/by/4.0/' }),
  }));
  site.dspace.on(`GET /api/core/items/${FAKE_CC}`, () => ({
    json: item(FAKE_CC, { 'dc.title': 'Paper', 'dc.rights': 'CC BY 4.0', 'dc.rights.uri': 'https://evil.example/?x=creativecommons.org/licenses/by/4.0/' }),
  }));
}

describe('page cache and the Host header', () => {
  describe('without PUBLIC_URL', () => {
    let site;
    before(async () => {
      site = await actsSite([]);
      serveItems(site);
    });
    after(() => site.close());

    it('a page with the site\'s address from Host is not cached: a forged Host reaches no one else', async () => {
      const forged = await site.get(`/items/${ITEM}`, { 'X-Forwarded-Host': 'evil.example' });
      assert.equal(forged.status, 200);
      assert.match(await forged.text(), /evil\.example/, 'the page shows the address from Host');
      const next = await site.get(`/items/${ITEM}`);
      const text = await next.text();
      assert.doesNotMatch(text, /evil\.example/);
      assert.notEqual(next.headers.get('x-cache'), 'hit');
    });

    it('pages without the site\'s address are still cached', async () => {
      await (await site.get('/community-list')).arrayBuffer();
      assert.equal((await site.get('/community-list')).headers.get('x-cache'), 'hit');
    });
  });

  describe('with PUBLIC_URL', () => {
    let site;
    before(async () => {
      site = await actsSite([], { publicUrl: 'https://repo.example.org' });
      serveItems(site);
    });
    after(() => site.close());

    it('the address is PUBLIC_URL whatever the Host, and the page is cached', async () => {
      const first = await (await site.get(`/items/${ITEM}`, { 'X-Forwarded-Host': 'evil.example' })).text();
      assert.doesNotMatch(first, /evil\.example/);
      assert.match(first, /https:\/\/repo\.example\.org\/items\//);
      assert.equal((await site.get(`/items/${ITEM}`)).headers.get('x-cache'), 'hit');
    });
  });
});

describe('Creative Commons licence', () => {
  let site;
  before(async () => {
    site = await actsSite([], { publicUrl: 'https://repo.example.org' });
    serveItems(site);
  });
  after(() => site.close());

  it('a creativecommons.org address: the Creative Commons block', async () => {
    const page = await (await site.get(`/items/${CC_ITEM}`)).text();
    assert.match(page, /class="field license cc"[^]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/);
  });

  it('another site that only mentions creativecommons.org: an ordinary licence link', async () => {
    const page = await (await site.get(`/items/${FAKE_CC}`)).text();
    assert.doesNotMatch(page, /class="field license cc"/);
    assert.match(page, /class="field license"/);
  });
});

describe('statistics beacons', () => {
  let site;
  before(async () => {
    site = await actsSite(['../../plugins/statistics/index.mjs']);
  });
  after(() => site.close());

  for (const [path, body] of [['/_plain/view', { type: 'item', id: ITEM }], ['/_plain/search-event', { query: 'a', page: { number: 1 } }]]) {
    it(`${path}: another site cannot count views or searches`, async () => {
      const post = (headers) => fetch(`${site.base}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: JSON.stringify(body),
      });
      const before = site.dspace.state.requests.filter((r) => r.method === 'POST').length;
      const refused = await post({ Origin: 'https://evil.example' });
      await refused.arrayBuffer();
      assert.equal(refused.status, 403);
      assert.equal(site.dspace.state.requests.filter((r) => r.method === 'POST').length, before, 'nothing sent to DSpace');
      const own = await post({ Origin: site.base });
      await own.arrayBuffer();
      assert.notEqual(own.status, 403);
    });
  }
});
