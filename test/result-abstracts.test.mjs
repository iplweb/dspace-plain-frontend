// HIDE_RESULT_ABSTRACTS (src/core/result-abstracts.mjs): result cards without
// the abstract on community and collection pages ("collections") or in every
// result list ("all"); the item page keeps it, and "off" (the default) shows
// it everywhere as before.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  abstractsHidden, hideAbstractsSetting, resultsForList, withoutAbstract,
} from '../src/core/result-abstracts.mjs';
import { actsSite, md } from './helpers/acts-site.mjs';

const ITEM = '44444444-4444-4444-4444-444444444444';
const COLLECTION = '66666666-6666-6666-6666-666666666666';
const COMMUNITY = '77777777-7777-7777-7777-777777777777';
const ABSTRACT = 'Badanie wpływu czynników środowiskowych';

const item = {
  uuid: ITEM, type: 'item', name: 'Paper', handle: '123456789/42', entityType: null,
  metadata: md({
    'dc.title': 'Paper', 'dc.contributor.author': 'Kowalska, Anna', 'dc.date.issued': '2024',
    'dc.publisher': 'Wydawnictwo APOŻ', 'dc.description.abstract': ABSTRACT,
  }),
};
const collection = { uuid: COLLECTION, type: 'collection', name: 'Reports', metadata: md({ 'dc.description.abstract': 'Short description of the collection' }) };

describe('the setting', () => {
  it('reads off, collections and all; booleans; unknown values warn and mean off', () => {
    for (const v of [undefined, '', ' OFF ', '0', 'false', 'no', 'none']) {
      assert.equal(hideAbstractsSetting(v), 'off', String(v));
    }
    for (const v of ['all', 'ALL', '1', 'true', 'yes', 'on']) {
      assert.equal(hideAbstractsSetting(v), 'all', v);
    }
    assert.equal(hideAbstractsSetting(' Collections'), 'collections');
    const warnings = [];
    assert.equal(hideAbstractsSetting('search', (m) => warnings.push(m)), 'off');
    assert.match(warnings[0], /HIDE_RESULT_ABSTRACTS="search"/);
  });
  it('which pages hide them', () => {
    const ctx = (mode, pathname) => ({ config: { results: { hideAbstracts: mode } }, url: new URL(pathname, 'http://x') });
    for (const path of [`/collections/${COLLECTION}`, `/collections/${COLLECTION}/search`, `/communities/${COMMUNITY}`,
      `/collections/${COLLECTION}/browse/title`]) {
      assert.equal(abstractsHidden(ctx('collections', path)), true, path);
      assert.equal(abstractsHidden(ctx('all', path)), true, path);
      assert.equal(abstractsHidden(ctx('off', path)), false, path);
    }
    for (const path of ['/search', '/', '/browse/title', '/community-list', `/items/${ITEM}`]) {
      assert.equal(abstractsHidden(ctx('collections', path)), false, path);
      assert.equal(abstractsHidden(ctx('all', path)), true, path);
    }
    assert.equal(abstractsHidden({ url: new URL('http://x/search') }), false, 'no setting: shown');
  });
  it('withoutAbstract: the metadata and the highlight go, the rest and the original stay', () => {
    const hit = { ...item, hitHighlights: { 'dc.description.abstract': ['<em>wpływu</em>'], 'dc.title': ['<em>Paper</em>'] } };
    const copy = withoutAbstract(hit);
    assert.equal(copy.metadata['dc.description.abstract'], undefined);
    assert.equal(copy.hitHighlights['dc.description.abstract'], undefined);
    assert.deepEqual(copy.hitHighlights['dc.title'], ['<em>Paper</em>']);
    assert.equal(copy.metadata['dc.title'][0].value, 'Paper');
    assert.equal(hit.metadata['dc.description.abstract'][0].value, ABSTRACT, 'the original is not changed');
    assert.equal(withoutAbstract(collection), collection, 'a collection keeps its description');
    const objects = [item];
    assert.equal(resultsForList({ config: {}, url: new URL('http://x/') }, objects), objects);
  });
});

async function site(hideAbstracts, plugins = []) {
  const s = await actsSite(['../../plugins/home/index.mjs', ...plugins], { results: { hideAbstracts } });
  const results = { json: { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: item }, hitHighlights: {} }] }, page: { number: 0, size: 10, totalPages: 1, totalElements: 1 } } } } };
  s.dspace.on('GET /api/discover/search/objects', () => results);
  s.dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: item }));
  s.dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({ json: collection }));
  return s;
}

/** The result cards of a page (the core layout's, or the dspace theme's). */
const cards = (page) => [...page.matchAll(/<article class="card[^"]*">[^]*?<\/article>/g)].map((m) => m[0]);

for (const [theme, plugins] of [['core layout', []], ['dspace theme', ['../../themes/dspace/index.mjs']]]) {
  describe(`${theme}: HIDE_RESULT_ABSTRACTS=collections`, () => {
    let s;
    before(async () => {
      s = await site('collections', plugins);
    });
    after(() => s.close());

    it('collection page: the card without the abstract, with title, authors, date and publisher', async () => {
      const page = await (await s.get(`/collections/${COLLECTION}`)).text();
      const [card] = cards(page);
      assert.ok(card, 'a result card');
      assert.match(card, /Paper/);
      assert.match(card, /Kowalska, Anna/);
      assert.match(card, /2024/);
      assert.match(card, /Wydawnictwo APOŻ/);
      assert.doesNotMatch(card, /class="abstract"/);
      assert.doesNotMatch(page, new RegExp(ABSTRACT));
    });
    it('the search page still shows it', async () => {
      const [card] = cards(await (await s.get('/search?query=x')).text());
      assert.match(card, new RegExp(ABSTRACT));
    });
  });

  describe(`${theme}: HIDE_RESULT_ABSTRACTS=all`, () => {
    let s;
    before(async () => {
      s = await site('all', plugins);
    });
    after(() => s.close());

    it('no abstract on the search page, the collection page or the home page', async () => {
      for (const path of ['/search?query=x', `/collections/${COLLECTION}`, '/']) {
        const page = await (await s.get(path)).text();
        assert.ok(cards(page).length, `${path}: a result card`);
        assert.doesNotMatch(page, new RegExp(ABSTRACT), path);
      }
    });
    it('the grid view neither', async () => {
      const page = await (await s.get('/search?query=x&view=grid')).text();
      assert.match(page, /class="grid-card"/);
      assert.doesNotMatch(page, new RegExp(ABSTRACT));
    });
    it('the item page keeps its abstract', async () => {
      assert.match(await (await s.get(`/items/${ITEM}`)).text(), new RegExp(ABSTRACT));
    });
  });

  describe(`${theme}: off (default)`, () => {
    let s;
    before(async () => {
      s = await site('off', plugins);
    });
    after(() => s.close());

    it('the abstract in the cards as before', async () => {
      for (const path of ['/search?query=x', `/collections/${COLLECTION}`, '/']) {
        const page = await (await s.get(path)).text();
        assert.match(cards(page).join(''), new RegExp(ABSTRACT), path);
      }
    });
  });
}
