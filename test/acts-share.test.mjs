// iplweb-share (docs/parity-iplweb.md I1): the address rule ported from
// dspace-iplweb's share.model.ts, and the button on item, community and
// collection pages (works without JavaScript: mailto link and the address).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { cleanLocation, mailtoHref, persistentUrl, shareEnabled, shareTarget } from '../contrib/plugins/iplweb-share/model.mjs';
import { actsSite, md } from './helpers/acts-site.mjs';

const SITE = 'https://repo.example.org/items/abc';
const ITEM = '22222222-2222-2222-2222-222222222222';
const COMMUNITY = '33333333-3333-3333-3333-333333333333';

describe('share address (share.model.ts)', () => {
  it('hdl.handle.net with a registered prefix, always https', () => {
    assert.equal(persistentUrl(['http://hdl.handle.net/11089/42'], '11089/42', SITE), 'https://hdl.handle.net/11089/42');
  });
  it('this site\'s own handle address, with the page\'s protocol', () => {
    assert.equal(persistentUrl(['http://repo.example.org/handle/11089/42'], '11089/42', SITE), 'https://repo.example.org/handle/11089/42');
  });
  it('picks the value with the own handle among other identifiers', () => {
    assert.equal(
      persistentUrl(['https://doi.org/10.1/x', 'not a url', 'urn:nbn:pl:1', 'https://repo.example.org/handle/11089/4',
        'https://repo.example.org/handle/11089/42/'], '11089/42', SITE),
      'https://repo.example.org/handle/11089/42/');
  });
  it('skips the unregistered prefix 123456789 and other installations', () => {
    assert.equal(persistentUrl(['http://hdl.handle.net/123456789/5'], '123456789/5', SITE), undefined);
    assert.equal(persistentUrl(['https://demo.example.com/handle/11089/42'], '11089/42', SITE), undefined);
    assert.equal(persistentUrl(['https://repo.example.org:8443/handle/11089/42'], '11089/42', SITE), undefined);
  });
  it('nothing without a handle or a matching value', () => {
    assert.equal(persistentUrl(['https://hdl.handle.net/11089/42'], undefined, SITE), undefined);
    assert.equal(persistentUrl(['https://hdl.handle.net/11089/42'], '', SITE), undefined);
    assert.equal(persistentUrl([], '11089/42', SITE), undefined);
    assert.equal(persistentUrl(['ftp://repo.example.org/11089/42', 'javascript:alert(1)//11089/42'], '11089/42', SITE), undefined);
  });
  it('page address without query and fragment; shareTarget', () => {
    assert.equal(cleanLocation('https://r.example/items/abc?query=secret&page=2#files'), 'https://r.example/items/abc');
    const page = 'https://r.example/entities/publication/abc?scope=x';
    assert.deepEqual(shareTarget(' Title ', page, { uris: ['https://hdl.handle.net/11089/42'], handle: '11089/42' }),
      { title: 'Title', url: 'https://hdl.handle.net/11089/42' });
    assert.deepEqual(shareTarget('Title', page, { uris: ['http://hdl.handle.net/123456789/5'], handle: '123456789/5' }),
      { title: 'Title', url: 'https://r.example/entities/publication/abc' });
    assert.deepEqual(shareTarget('News', 'https://r.example/news/new-version'), { title: 'News', url: 'https://r.example/news/new-version' });
  });
  it('mailto: title as the subject, title and address in the body', () => {
    assert.equal(mailtoHref({ title: 'A & B', url: 'https://r/x' }), 'mailto:?subject=A%20%26%20B&body=A%20%26%20B%0Ahttps%3A%2F%2Fr%2Fx');
    assert.equal(mailtoHref({ title: '', url: 'https://r/x' }), 'mailto:?subject=&body=https%3A%2F%2Fr%2Fx');
  });
  it('setting', () => {
    assert.equal(shareEnabled(undefined), true);
    assert.equal(shareEnabled('false'), false);
    assert.equal(shareEnabled(' FALSE '), false);
    assert.equal(shareEnabled('true'), true);
    assert.equal(shareEnabled(false), false);
  });
});

describe('share button on pages', () => {
  let site;
  before(async () => {
    site = await actsSite(['../../contrib/plugins/iplweb-share/index.mjs']);
    site.dspace.on(`GET /api/core/items/${ITEM}`, () => ({
      json: {
        uuid: ITEM, type: 'item', name: 'Paper', handle: '11089/42', entityType: 'Publication',
        metadata: md({ 'dc.title': 'Paper <one>', 'dc.identifier.uri': 'https://hdl.handle.net/11089/42', 'dspace.entity.type': 'Publication' }),
      },
    }));
    site.dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({
      json: { uuid: COMMUNITY, type: 'community', name: 'Faculty', handle: '11089/1', metadata: md({ 'dc.identifier.uri': 'http://elsewhere.example/handle/11089/1' }) },
    }));
  });
  after(() => site.close());

  it('item page: menu with e-mail link and the persistent address; script and style only here', async () => {
    const r = await site.get(`/entities/publication/${ITEM}`);
    assert.equal(r.status, 200);
    const page = await r.text();
    assert.match(page, /<div class="title-row"><h1>[^]*<details class="iplweb-share" data-iplweb-share data-title="Paper &lt;one&gt;" data-url="https:\/\/hdl.handle.net\/11089\/42">/);
    assert.match(page, /href="mailto:\?subject=Paper%20%3Cone%3E&amp;body=Paper%20%3Cone%3E%0Ahttps%3A%2F%2Fhdl.handle.net%2F11089%2F42"/);
    assert.match(page, /<input id="iplweb-share-1-url" type="text" readonly value="https:\/\/hdl.handle.net\/11089\/42"/);
    assert.match(page, /data-share-copy hidden/, 'copy needs JavaScript');
    assert.match(page, /<script src="\/_plain\/page\/iplweb-share\.[\w-]+\.js" defer>/);
    assert.match(page, /<link rel="stylesheet" href="\/_plain\/page\/iplweb-share\.[\w-]+\.css">/);
    const full = await (await site.get(`/entities/publication/${ITEM}/full`)).text();
    assert.match(full, /data-iplweb-share/);
  });

  it('community page: page address when the URI belongs to another installation', async () => {
    const page = await (await site.get(`/communities/${COMMUNITY}?cp.page=2`, { 'X-Forwarded-Host': 'repo.example.org', 'X-Forwarded-Proto': 'https' })).text();
    assert.match(page, /data-title="Faculty" data-url="https:\/\/repo.example.org\/communities\/33333333-3333-3333-3333-333333333333"/);
    assert.match(page, /Udost|Share/);
  });

  it('Polish texts', async () => {
    const page = await (await site.get(`/communities/${COMMUNITY}`, { 'Accept-Language': 'pl' })).text();
    assert.match(page, /<span class="iplweb-share-text">Udostępnij<\/span>/);
    assert.match(page, /Wyślij e-mailem/);
  });

  it('other pages do not load the script', async () => {
    const page = await (await site.get('/search')).text();
    assert.doesNotMatch(page, /data-iplweb-share|page\/iplweb-share/);
  });
});

describe('share button switched off', () => {
  let site;
  before(async () => {
    site = await actsSite(['../../contrib/plugins/iplweb-share/index.mjs'], { shareButton: { enabled: false } });
    site.dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({ json: { uuid: COMMUNITY, type: 'community', name: 'Faculty', metadata: {} } }));
  });
  after(() => site.close());
  it('no button, plain heading', async () => {
    const page = await (await site.get(`/communities/${COMMUNITY}`)).text();
    assert.doesNotMatch(page, /data-iplweb-share|<div class="title-row">/);
  });
});
