// HANDLE_INTERNAL_ONLY (src/core/handles.mjs): a repository cited by DOI shows
// no handle on any page (item "URI" field, full record, Signposting,
// citations, share links, community and collection pages, editor screens),
// cites the DOI or the item's own address instead, and still redirects the
// old /handle/… addresses. Off (the default), handles are shown as before.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  citeAsUrl, doiUrl, handleOf, handlesInternal, isOwnHandle, signpostingWithoutHandles, visibleMetadata, withoutHandles,
} from '../src/core/handles.mjs';
import { itemToCsl } from '../contrib/plugins/iplweb-citation/model.mjs';
import { actsSite, md } from './helpers/acts-site.mjs';

const ITEM = '44444444-4444-4444-4444-444444444444';
const PLAIN = '55555555-5555-5555-5555-555555555555';
const COLLECTION = '66666666-6666-6666-6666-666666666666';
const ORIGIN = 'https://repo.example.org';

const withDoi = {
  uuid: ITEM, type: 'item', name: 'Paper', handle: '123456789/42', entityType: null,
  metadata: md({
    'dc.title': 'Paper',
    'dc.identifier.uri': ['https://repo.example.org/handle/123456789/42', 'https://doi.org/10.1234/abc'],
    'dc.identifier.doi': '10.1234/abc',
    'dc.identifier.other': '123456789/42',
    'dc.relation.uri': 'https://hdl.handle.net/20.500.12345/7',
  }),
};
const withoutDoi = {
  uuid: PLAIN, type: 'item', name: 'Report', handle: '123456789/43', entityType: null,
  metadata: md({ 'dc.title': 'Report', 'dc.identifier.uri': 'https://repo.example.org/handle/123456789/43' }),
};

describe('handles.mjs', () => {
  it('the setting', () => {
    assert.equal(handlesInternal({ handles: { internalOnly: true } }), true);
    assert.equal(handlesInternal({ handles: { internalOnly: false } }), false);
    assert.equal(handlesInternal({}), false);
    assert.equal(handlesInternal(undefined), false);
  });
  it('handleOf: every way DSpace and people write a handle, nothing else', () => {
    assert.equal(handleOf('https://repo.example.org/handle/123456789/42'), '123456789/42');
    assert.equal(handleOf('http://repo.example.org/handle/123456789/42/'), '123456789/42');
    assert.equal(handleOf('https://hdl.handle.net/11089/7'), '11089/7');
    assert.equal(handleOf('hdl:11089/7'), '11089/7');
    assert.equal(handleOf('123456789/42'), '123456789/42');
    assert.equal(handleOf('20.500.12345/7'), '20.500.12345/7');
    for (const other of ['https://doi.org/10.1234/abc', '10.1234/abc', 'https://repo.example.org/items/x', 'urn:nbn:pl:1',
      'not a url', '', null, 'javascript:alert(1)//handle/1/2', 'https://hdl.handle.net/', 'https://x.example/%E0%A4%A']) {
      assert.equal(handleOf(other), null, String(other));
    }
  });
  it('isOwnHandle: the object\'s prefix and the default prefix, not other repositories', () => {
    assert.equal(isOwnHandle('123456789/42', withDoi), true);
    assert.equal(isOwnHandle('https://hdl.handle.net/123456789/1', { handle: '11089/5' }), true, 'default prefix');
    assert.equal(isOwnHandle('hdl:11089/1', { handle: '11089/5' }), true);
    assert.equal(isOwnHandle('https://hdl.handle.net/20.500.12345/7', withDoi), false);
    assert.equal(isOwnHandle('10.1234/abc', withDoi), false);
  });
  it('withoutHandles, doiUrl, citeAsUrl', () => {
    assert.deepEqual(withoutHandles(['https://repo.example.org/handle/1/2', 'https://doi.org/10.1/x', 'urn:x']),
      ['https://doi.org/10.1/x', 'urn:x']);
    assert.equal(doiUrl(withDoi), 'https://doi.org/10.1234/abc');
    assert.equal(doiUrl({ metadata: md({ 'dc.identifier.doi': 'https://dx.doi.org/10.1234/X' }) }), 'https://doi.org/10.1234/X');
    assert.equal(doiUrl({ metadata: md({ 'dc.identifier.doi': 'doi: 10.1234/X' }) }), 'https://doi.org/10.1234/X');
    assert.equal(doiUrl({ metadata: md({ 'dc.identifier.doi': 'none' }) }), undefined);
    assert.equal(doiUrl(withoutDoi), undefined);
    assert.equal(citeAsUrl(withoutDoi, `${ORIGIN}/items/${PLAIN}`), `${ORIGIN}/items/${PLAIN}`);
  });
  it('signposting: handle cite-as replaced in place, once; other links kept', () => {
    const links = [
      { href: 'https://orcid.org/0000-0001', rel: 'author' },
      { href: 'https://repo.example.org/handle/123456789/42', rel: 'cite-as' },
      { href: 'https://doi.org/10.1234/abc', rel: 'cite-as' },
      { href: 'https://hdl.handle.net/123456789/42', rel: 'cite-as' },
      { href: 'https://repo.example.org/server/signposting/linksets/x', rel: 'linkset', type: 'application/linkset' },
    ];
    assert.deepEqual(signpostingWithoutHandles(links, withDoi, `${ORIGIN}/items/${ITEM}`), [
      links[0], { href: 'https://doi.org/10.1234/abc', rel: 'cite-as' }, links[4],
    ]);
    assert.deepEqual(signpostingWithoutHandles([links[1]], withoutDoi, `${ORIGIN}/items/${PLAIN}`),
      [{ href: `${ORIGIN}/items/${PLAIN}`, rel: 'cite-as' }]);
    assert.deepEqual(signpostingWithoutHandles([], withoutDoi, 'x'), []);
  });
  it('visibleMetadata: own handles out of every field, other repositories\' kept', () => {
    const shown = visibleMetadata(withDoi);
    assert.deepEqual(shown['dc.identifier.uri'].map((v) => v.value), ['https://doi.org/10.1234/abc']);
    assert.equal(shown['dc.identifier.other'], undefined);
    assert.deepEqual(shown['dc.relation.uri'].map((v) => v.value), ['https://hdl.handle.net/20.500.12345/7']);
    assert.equal(shown['dc.title'][0].value, 'Paper');
  });
});

describe('citation export', () => {
  it('internal: the DOI address, else the item page, never the handle', () => {
    assert.equal(itemToCsl(withDoi.metadata, ITEM, `${ORIGIN}/items/${ITEM}`, { handlesInternal: true }).URL,
      'https://doi.org/10.1234/abc');
    const csl = itemToCsl(withoutDoi.metadata, PLAIN, `${ORIGIN}/items/${PLAIN}`, { handlesInternal: true });
    assert.equal(csl.URL, `${ORIGIN}/items/${PLAIN}`);
    assert.doesNotMatch(JSON.stringify(csl), /123456789|handle/);
    // another address in dc.identifier.uri (not a handle, not the DOI) is still the URL
    const other = md({ 'dc.title': 'X', 'dc.identifier.uri': ['https://repo.example.org/handle/1/2', 'https://publisher.example/x'] });
    assert.equal(itemToCsl(other, 'x', 'page', { handlesInternal: true }).URL, 'https://publisher.example/x');
  });
  it('off: the handle address as before', () => {
    assert.equal(itemToCsl(withoutDoi.metadata, PLAIN, 'page').URL, 'https://repo.example.org/handle/123456789/43');
  });
});

const SIGNPOSTING = (uuid, handle) => ({
  json: [
    { href: `https://repo.example.org/handle/${handle}`, rel: 'cite-as' },
    { href: `https://repo.example.org/server/signposting/linksets/${uuid}`, rel: 'linkset', type: 'application/linkset' },
  ],
});

async function site(internalOnly) {
  const s = await actsSite(['../../contrib/plugins/iplweb-share/index.mjs', '../../contrib/plugins/iplweb-citation/index.mjs'],
    { handles: { internalOnly } });
  for (const item of [withDoi, withoutDoi]) {
    s.dspace.on(`GET /api/core/items/${item.uuid}`, () => ({ json: item }));
    s.dspace.on(`GET /signposting/links/${item.uuid}`, () => SIGNPOSTING(item.uuid, item.handle));
  }
  s.dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({
    json: { uuid: COLLECTION, type: 'collection', name: 'Reports', handle: '123456789/2', metadata: md({ 'dc.identifier.uri': 'https://repo.example.org/handle/123456789/2' }) },
  }));
  s.dspace.on('GET /api/pid/find', (req, { query }) => (query.get('id') === '123456789/42'
    ? { json: withDoi } : { status: 404, json: {} }));
  return s;
}
const forwarded = { 'X-Forwarded-Host': 'repo.example.org', 'X-Forwarded-Proto': 'https' };

describe('pages with HANDLE_INTERNAL_ONLY', () => {
  let s;
  before(async () => {
    s = await site(true);
  });
  after(() => s.close());

  it('item page: no handle anywhere; the DOI cited, shared and in Signposting', async () => {
    const r = await s.get(`/items/${ITEM}`, forwarded);
    assert.equal(r.status, 200);
    const page = await r.text();
    assert.doesNotMatch(page, /123456789/);
    assert.match(page, /https:\/\/doi\.org\/10\.1234\/abc/);
    assert.match(page, /<link href="https:\/\/doi.org\/10.1234\/abc" rel="cite-as">/);
    assert.match(page, /data-iplweb-share data-title="Paper" data-url="https:\/\/doi.org\/10.1234\/abc"/);
    assert.equal(r.headers.get('link').match(/rel="cite-as"/g).length, 1);
    assert.match(r.headers.get('link'), /<https:\/\/doi.org\/10.1234\/abc> ; rel="cite-as"/);
    assert.doesNotMatch(r.headers.get('link'), /handle/);
  });
  it('item without a DOI: its own address, no URI field', async () => {
    const r = await s.get(`/items/${PLAIN}`, forwarded);
    const page = await r.text();
    assert.doesNotMatch(page, /123456789|\/handle\//);
    assert.doesNotMatch(page, /class="[^"]*\bfield\b[^"]*"[^>]*data-field="dc.identifier.uri"/);
    assert.match(r.headers.get('link'), new RegExp(`<https://repo.example.org/items/${PLAIN}> ; rel="cite-as"`));
    assert.match(page, new RegExp(`data-url="https://repo.example.org/items/${PLAIN}"`));
  });
  it('full record: own handles left out, other repositories\' handles kept', async () => {
    const page = await (await s.get(`/items/${ITEM}/full`, forwarded)).text();
    assert.doesNotMatch(page, /123456789/);
    assert.match(page, /20\.500\.12345\/7/);
  });
  it('citation page and downloads use the DOI', async () => {
    const page = await (await s.get(`/items/${ITEM}/cite?style=csl-json`, forwarded)).text();
    assert.doesNotMatch(page, /123456789/);
    const json = await (await s.get(`/items/${PLAIN}/cite.json?style=csl-json`, forwarded)).text();
    assert.match(json, new RegExp(`"URL": "https://repo.example.org/items/${PLAIN}"`));
    assert.doesNotMatch(json, /123456789/);
  });
  it('collection page: no handle as the permanent URI', async () => {
    const page = await (await s.get(`/collections/${COLLECTION}`, forwarded)).text();
    assert.doesNotMatch(page, /123456789|class="handle"/);
  });
  it('old /handle/ addresses still redirect; an unknown one is not echoed', async () => {
    const r = await s.get('/handle/123456789/42');
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), `/items/${ITEM}`);
    const missing = await s.get('/handle/123456789/999');
    assert.equal(missing.status, 404);
    // (the language switch keeps the address the visitor typed; the message does not repeat it)
    const message = /<div class="error-page">[^]*?<\/div>/.exec(await missing.text())[0];
    assert.doesNotMatch(message, /123456789/);
  });
});

describe('pages without it (default)', () => {
  let s;
  before(async () => {
    s = await site(false);
  });
  after(() => s.close());

  it('item page shows and signposts the handle as before', async () => {
    const r = await s.get(`/items/${PLAIN}`, forwarded);
    const page = await r.text();
    assert.match(page, /https:\/\/repo.example.org\/handle\/123456789\/43/);
    assert.match(r.headers.get('link'), /handle\/123456789\/43> ; rel="cite-as"/);
    const collection = await (await s.get(`/collections/${COLLECTION}`, forwarded)).text();
    assert.match(collection, /class="handle"/);
    const missing = await (await s.get('/handle/123456789/999')).text();
    assert.match(missing, /handle: 123456789\/999/);
  });
});
