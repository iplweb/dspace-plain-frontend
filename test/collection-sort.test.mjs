// COLLECTION_SORT (plugins/communities/sort.mjs): the default order of the
// items on community and collection pages. Date added (as dspace-angular)
// unless set; a value that is a sort option of the discovery configuration is
// sent to DSpace and shown as chosen in the sort select; ?sort= still wins;
// one that is not falls back to the date added. /search keeps relevance.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { collectionSort, collectionSortSetting, DEFAULT_COLLECTION_SORT } from '../plugins/communities/sort.mjs';
import { actsSite } from './helpers/acts-site.mjs';

const COLLECTION = '66666666-6666-6666-6666-666666666666';
const COMMUNITY = '77777777-7777-7777-7777-777777777777';

// DSpace 10.1's default discovery configuration
const SORT_OPTIONS = [
  { name: 'score', sortOrder: 'desc' }, { name: 'dc.title', sortOrder: 'asc' },
  { name: 'dc.date.issued', sortOrder: 'desc' }, { name: 'dc.date.accessioned', sortOrder: 'desc' },
];

describe('the setting', () => {
  it('reads <field>,ASC|DESC; empty means the date added; bad forms warn and mean the date added', () => {
    assert.equal(DEFAULT_COLLECTION_SORT, 'dc.date.accessioned,DESC');
    for (const v of [undefined, '', '  ']) {
      assert.equal(collectionSortSetting(v), DEFAULT_COLLECTION_SORT, String(v));
    }
    assert.equal(collectionSortSetting('dc.date.issued,DESC'), 'dc.date.issued,DESC');
    assert.equal(collectionSortSetting(' dc.date.issued , desc '), 'dc.date.issued,DESC');
    assert.equal(collectionSortSetting('dc.title,asc'), 'dc.title,ASC');
    for (const v of ['dc.date.issued', 'dc.date.issued,NEWEST', ',DESC', 'dc.title,ASC,x', 'a b,DESC']) {
      const warnings = [];
      assert.equal(collectionSortSetting(v, (m) => warnings.push(m)), DEFAULT_COLLECTION_SORT, v);
      assert.match(warnings[0], /^COLLECTION_SORT=/, v);
    }
  });
  it('collectionSort: the configured value, else the date added', () => {
    assert.equal(collectionSort({ config: { results: { collectionSort: 'dc.date.issued,DESC' } } }), 'dc.date.issued,DESC');
    assert.equal(collectionSort({ config: { results: {} } }), DEFAULT_COLLECTION_SORT);
    assert.equal(collectionSort({ config: {} }), DEFAULT_COLLECTION_SORT);
  });
});

async function site(value) {
  const s = await actsSite([], value === undefined ? {} : { results: { collectionSort: collectionSortSetting(value) } });
  s.dspace.on('GET /api/discover/search', () => ({ json: { filters: [], sortOptions: SORT_OPTIONS } }));
  s.dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalPages: 0, totalElements: 0 } } } },
  }));
  s.dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({ json: { uuid: COLLECTION, type: 'collection', name: 'Reports', metadata: {} } }));
  s.dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({ json: { uuid: COMMUNITY, type: 'community', name: 'Faculty', metadata: {} } }));
  return s;
}

/** The sort of the last results request the page made (null: none, DSpace's relevance). */
function lastSort(s) {
  const requests = s.dspace.state.requests.filter((r) => r.path === '/api/discover/search/objects');
  assert.ok(requests.length, 'a results request');
  return requests.at(-1).query.get('sort');
}

const selected = (page) => /<select name="sort"[^>]*>[^]*?<option value="([^"]*)" selected>/.exec(page)?.[1];

describe('COLLECTION_SORT=dc.date.issued,DESC', () => {
  let s;
  before(async () => {
    s = await site('dc.date.issued,DESC');
  });
  after(() => s.close());

  for (const path of [`/collections/${COLLECTION}`, `/communities/${COMMUNITY}`, `/collections/${COLLECTION}/search`]) {
    it(`${path}: by publication date, newest first, and the select shows it`, async () => {
      const res = await s.get(path);
      assert.equal(res.status, 200);
      const page = await res.text();
      assert.equal(lastSort(s), 'dc.date.issued,DESC');
      assert.equal(selected(page), 'dc.date.issued,DESC');
    });
  }
  it('?sort= still wins', async () => {
    const page = await (await s.get(`/collections/${COLLECTION}?sort=dc.title,ASC`)).text();
    assert.equal(lastSort(s), 'dc.title,ASC');
    assert.equal(selected(page), 'dc.title,ASC');
  });
  it('relevance chosen in the select: no sort sent, relevance shown', async () => {
    const page = await (await s.get(`/collections/${COLLECTION}?sort=score,DESC`)).text();
    assert.equal(lastSort(s), null);
    assert.equal(selected(page), 'score,DESC');
  });
  it('/search keeps relevance', async () => {
    await s.get('/search?query=x');
    assert.equal(lastSort(s), null);
  });
});

describe('not set: the date added, as before', () => {
  let s;
  before(async () => {
    s = await site(undefined);
  });
  after(() => s.close());

  it('collection page', async () => {
    const page = await (await s.get(`/collections/${COLLECTION}`)).text();
    assert.equal(lastSort(s), 'dc.date.accessioned,DESC');
    assert.equal(selected(page), 'dc.date.accessioned,DESC');
  });
});

describe('a field or order DSpace does not offer: the date added', () => {
  for (const value of ['dc.subject,DESC', 'dc.date.issued,ASC']) {
    it(value, async () => {
      const s = await site(value);
      try {
        const page = await (await s.get(`/collections/${COLLECTION}`)).text();
        assert.equal(lastSort(s), 'dc.date.accessioned,DESC');
        assert.equal(selected(page), 'dc.date.accessioned,DESC');
      } finally {
        await s.close();
      }
    });
  }
});
