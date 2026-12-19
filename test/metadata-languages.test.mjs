// Metadata in the visitor's language (src/core/languages.mjs): communities
// and collections named by their dc.title in the interface language, item
// fields (abstract, keywords) in that language when the item has them,
// vocabulary terms and untagged values always, the original title kept, and
// the full record with every value. The pages are checked against a fake
// DSpace that filters languages as DSpace 10 does
// (test/fixtures/multilingual.mjs).

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import {
  allLanguagesUrl, cardLanguages, highlightLanguage, itemValueLanguage, localizeNames, metaAllIn, metaIn, nameIn, otherLanguage, resourceLanguage,
  valueIn, valueLanguage, valuesIn,
} from '../src/core/languages.mjs';
import { hierarchyLeaf, hierarchyPath } from '../src/core/hierarchy.mjs';
import { actsSite } from './helpers/acts-site.mjs';
import {
  ABSTRACT, COLLECTION, COLLECTION_TITLES, COMMUNITY, COMMUNITY_TITLES, DISCIPLINE, ENGLISH_TITLE, ITEM, KEYWORDS,
  OTHER_COMMUNITY_TITLES, TITLE, UNTAGGED_KEYWORD, collection, community, item, serveMultilingual,
} from './fixtures/multilingual.mjs';

describe('helpers', () => {
  test('valueLanguage: the primary subtag, "" for untagged and "*"', () => {
    assert.equal(valueLanguage({ language: 'en_US' }), 'en');
    assert.equal(valueLanguage({ language: 'PL' }), 'pl');
    assert.equal(valueLanguage({ language: 'en-GB' }), 'en');
    assert.equal(valueLanguage({ language: null }), '');
    assert.equal(valueLanguage({ language: '*' }), '');
    assert.equal(valueLanguage({}), '');
  });

  test('metaIn: the value in the language, else the untagged one, else the first', () => {
    const dso = { metadata: { f: [{ value: 'pl', language: 'pl' }, { value: 'any' }, { value: 'en', language: 'en' }] } };
    assert.equal(metaIn(dso, 'f', 'en'), 'en');
    assert.equal(metaIn(dso, 'f', 'pl'), 'pl');
    assert.equal(metaIn(dso, 'f', 'de'), 'any');
    assert.equal(metaIn({ metadata: { f: [{ value: 'pl', language: 'pl' }] } }, 'f', 'en'), 'pl');
    assert.equal(metaIn({}, 'f', 'en'), '');
  });

  test('otherLanguage: a value\'s tag when it is not the page\'s (WCAG 3.1.2), else ""', () => {
    assert.equal(otherLanguage({ language: 'en_US' }, 'pl'), 'en');
    assert.equal(otherLanguage({ language: 'pl' }, 'pl'), '');
    assert.equal(otherLanguage({ language: 'PL' }, 'pl-PL'), '');
    assert.equal(otherLanguage({}, 'pl'), '');
    assert.equal(otherLanguage({ language: '*' }, 'pl'), '');
    assert.equal(otherLanguage({ language: 'x"onload' }, 'pl'), '', 'not a language code');
    assert.equal(otherLanguage('de', 'en'), 'de');
    assert.equal(otherLanguage(null, 'en'), '');
  });

  test('valueIn and cardLanguages: the shown value\'s language; a highlight matched to its value', () => {
    const item = {
      metadata: {
        'dc.title': [{ value: 'Lokalni liderzy', language: 'pl' }],
        'dc.description.abstract': [{ value: 'Monografia o liderach.', language: 'pl' }, { value: 'A monograph on leaders.', language: 'en' }],
      },
    };
    assert.equal(valueIn(item, 'dc.description.abstract', 'en').value, 'A monograph on leaders.');
    assert.equal(valueIn(item, 'nope', 'en'), null);
    assert.deepEqual(cardLanguages(item, 'en'), { titleLang: 'pl', abstractLang: '' });
    assert.deepEqual(cardLanguages(item, 'pl'), { titleLang: '', abstractLang: '' });
    const hit = { ...item, hitHighlights: { 'dc.description.abstract': ['A <em>monograph</em> on'], 'dc.title': ['<em>Lokalni</em> liderzy'] } };
    assert.deepEqual(cardLanguages(hit, 'pl'), { titleLang: '', abstractLang: 'en' });
    assert.equal(highlightLanguage(item, 'dc.description.abstract', 'nowhere'), '');
    assert.deepEqual(cardLanguages({ metadata: { 'dc.title': [{ value: 'Untagged' }] } }, 'en'), { titleLang: '', abstractLang: '' });
  });

  test('untagged values: the title and a single value take the resource\'s language (dc.language.iso)', () => {
    const item = {
      metadata: {
        'dc.language.iso': [{ value: 'en_US' }],
        'dc.title': [{ value: 'Artificial intelligence' }],
        'dc.description.abstract': [{ value: 'The use of AI.' }],
        'dc.subject': [{ value: 'a' }, { value: 'b' }],
      },
    };
    assert.equal(resourceLanguage(item), 'en');
    assert.equal(resourceLanguage({ metadata: { 'dc.language.iso': [{ value: 'en' }, { value: 'pl' }] } }), '', 'two: unknown');
    assert.equal(resourceLanguage({}), '');
    assert.equal(itemValueLanguage(item, 'dc.title', item.metadata['dc.title'][0]), 'en');
    assert.equal(itemValueLanguage(item, 'dc.subject', item.metadata['dc.subject'][0]), '', 'one of several: not known');
    assert.equal(itemValueLanguage(item, 'dc.title', { value: 'x', language: 'pl' }), 'pl', 'a tag wins');
    assert.deepEqual(cardLanguages(item, 'pl'), { titleLang: 'en', abstractLang: 'en' });
    assert.deepEqual(cardLanguages(item, 'en'), { titleLang: '', abstractLang: '' });
  });

  test('valuesIn: the language\'s values with the untagged ones and vocabulary terms; all when none is in it', () => {
    const values = item().metadata['dc.subject'];
    assert.deepEqual(valuesIn(values, 'en').map((x) => x.value), [DISCIPLINE, ...KEYWORDS.en, UNTAGGED_KEYWORD]);
    assert.deepEqual(valuesIn(values, 'pl').map((x) => x.value), [DISCIPLINE, ...KEYWORDS.pl, UNTAGGED_KEYWORD]);
    // nothing in German: everything
    assert.equal(valuesIn(values, 'de').length, values.length);
    // a field only in Polish stays whole on the English page
    const polish = [{ value: 'a', language: 'pl' }, { value: 'b', language: 'pl' }];
    assert.deepEqual(valuesIn(polish, 'en'), polish);
    assert.deepEqual(metaAllIn(item(), 'dc.description.abstract', 'en'), [ABSTRACT.en]);
    assert.deepEqual(metaAllIn(item(), 'dc.description.abstract', 'pl'), [ABSTRACT.pl]);
    assert.deepEqual(valuesIn(undefined, 'en'), []);
  });

  test('nameIn: communities and collections by their title in the language, items keep the original title', () => {
    assert.equal(nameIn(collection(), 'en'), COLLECTION_TITLES.en);
    assert.equal(nameIn(collection(), 'pl'), COLLECTION_TITLES.pl);
    assert.equal(nameIn(item(), 'en'), TITLE);
    assert.equal(nameIn({ type: 'community', name: 'No metadata' }, 'en'), 'No metadata');
  });

  test('localizeNames: names in the language at any depth, copy on write', () => {
    const shared = { _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: item() } }] } } } };
    const before = JSON.stringify(shared);
    const out = localizeNames(shared, 'en');
    assert.equal(JSON.stringify(shared), before, 'the shared answer is not changed');
    const found = out._embedded.searchResult._embedded.objects[0]._embedded.indexableObject;
    assert.equal(found.name, TITLE);
    assert.equal(found._embedded.owningCollection.name, COLLECTION_TITLES.en);
    assert.equal(found._embedded.owningCollection._embedded.parentCommunity.name, COMMUNITY_TITLES.en);
    // the metadata itself is not touched (edit pages, the full record)
    assert.equal(found._embedded.owningCollection.metadata, shared._embedded.searchResult._embedded.objects[0]._embedded.indexableObject._embedded.owningCollection.metadata);
    const pl = { ...community() };
    assert.equal(localizeNames(pl, 'pl'), pl, 'nothing to change: the same object');
    assert.equal(localizeNames(null, 'en'), null);
  });

  test('allLanguagesUrl: objects below the REST base, unless a projection is named', () => {
    const rest = 'http://r/server';
    assert.equal(allLanguagesUrl(`${rest}/api/core/items/x`, rest), `${rest}/api/core/items/x?projection=allLanguages`);
    assert.equal(allLanguagesUrl(`${rest}/api/core/collections/x?embed=logo`, rest), `${rest}/api/core/collections/x?embed=logo&projection=allLanguages`);
    assert.equal(allLanguagesUrl(`${rest}/api/core/communities/search/top?size=5`, rest), `${rest}/api/core/communities/search/top?size=5&projection=allLanguages`);
    assert.equal(allLanguagesUrl(`${rest}/api/discover/search/objects?query=a`, rest), `${rest}/api/discover/search/objects?query=a&projection=allLanguages`);
    assert.equal(allLanguagesUrl(`${rest}/api/discover/browses/title/items?size=1`, rest), `${rest}/api/discover/browses/title/items?size=1&projection=allLanguages`);
    for (const same of [`${rest}/api/core/items/x?projection=full`, `${rest}/api/discover/browses/author/entries`,
      `${rest}/api/discover/facets/subject`, `${rest}/api/authz/authorizations/search/object?uri=x`,
      `${rest}/api/core/itemsx`, 'http://other/server/api/core/items/x']) {
      assert.equal(allLanguagesUrl(same, rest), same);
    }
  });
});

describe('pages', () => {
  let site;
  before(async () => {
    site = await actsSite([]);
    serveMultilingual(site.dspace);
  });
  after(() => site.close());

  const page = async (path, lang) => {
    const res = await site.get(path, { 'Accept-Language': lang });
    assert.equal(res.status, 200, path);
    return res.text();
  };

  test('the community list: names in the interface language, in its order', async () => {
    const en = await page('/community-list', 'en');
    assert.match(en, new RegExp(`>${COMMUNITY_TITLES.en}</a>`));
    assert.match(en, new RegExp(`>${COLLECTION_TITLES.en}</a>`));
    assert.match(en, /About: Fire University Press/);
    assert.doesNotMatch(en, new RegExp(`>${COMMUNITY_TITLES.pl}<`));
    assert.ok(en.indexOf(COMMUNITY_TITLES.en) < en.indexOf(OTHER_COMMUNITY_TITLES.en), 'F before S');
    const pl = await page('/community-list', 'pl');
    assert.match(pl, new RegExp(`>${COMMUNITY_TITLES.pl}</a>`));
    assert.match(pl, new RegExp(`>${COLLECTION_TITLES.pl}</a>`));
    assert.ok(pl.indexOf(OTHER_COMMUNITY_TITLES.pl) < pl.indexOf(COMMUNITY_TITLES.pl), 'P before W');
    const asked = site.dspace.state.requests.filter((r) => r.path === '/api/core/communities/search/top');
    assert.ok(asked.length && asked.every((r) => r.query.getAll('projection').includes('allLanguages')));
  });

  test('a collection: title, heading, breadcrumbs and texts in the interface language', async () => {
    const en = await page(`/collections/${COLLECTION}`, 'en');
    assert.match(en, new RegExp(`<title>${COLLECTION_TITLES.en}`));
    assert.match(en, new RegExp(`<h1>${COLLECTION_TITLES.en}</h1>`));
    assert.match(en, new RegExp(`href="/communities/${COMMUNITY}"[^>]*>${COMMUNITY_TITLES.en}<`));
    assert.match(en, /Scholarly monographs of the Academy/);
    assert.doesNotMatch(en, /Monografie naukowe/);
    const pl = await page(`/collections/${COLLECTION}`, 'pl');
    assert.match(pl, new RegExp(`<h1>${COLLECTION_TITLES.pl}</h1>`));
    assert.match(pl, /Monografie naukowe Akademii/);
  });

  test('a community: its collections in the interface language', async () => {
    const en = await page(`/communities/${COMMUNITY}/subcoms-cols`, 'en');
    assert.match(en, new RegExp(`<h1>${COMMUNITY_TITLES.en}</h1>`));
    assert.match(en, new RegExp(`href="/collections/${COLLECTION}">${COLLECTION_TITLES.en}</a>`));
  });

  test('an item in English: original title, English title labelled, English abstract and keywords, the discipline', async () => {
    const en = await page(`/items/${ITEM}`, 'en');
    assert.match(en, new RegExp(`<h1>${TITLE}</h1>`));
    assert.match(en, new RegExp(`<meta name="citation_title" content="${TITLE}">`));
    assert.match(en, new RegExp(`<h3>English title</h3><div class="value" lang="en">${ENGLISH_TITLE}</div>`));
    assert.match(en, new RegExp(ABSTRACT.en));
    assert.doesNotMatch(en, new RegExp(`<p>${ABSTRACT.pl}`));
    assert.match(en, new RegExp(`<meta name="description" content="${ABSTRACT.en}">`));
    for (const k of [...KEYWORDS.en, UNTAGGED_KEYWORD]) {
      assert.match(en, new RegExp(`>${k}</a>`), k);
    }
    assert.match(en, /nauki o bezpieczeństwie/);
    for (const k of KEYWORDS.pl) {
      assert.doesNotMatch(en, new RegExp(`>${k}</a>`), k);
    }
    // Collections and breadcrumbs: names in English
    assert.match(en, new RegExp(`href="/collections/${COLLECTION}"[^>]*>${COLLECTION_TITLES.en}</a>`));
    assert.match(en, new RegExp(`>${COMMUNITY_TITLES.en}</a>`));
  });

  test('an item in Polish: Polish abstract and keywords, the English title labelled', async () => {
    const pl = await page(`/items/${ITEM}`, 'pl');
    assert.match(pl, new RegExp(`<h1>${TITLE}</h1>`));
    assert.match(pl, new RegExp(`<h3>Tytuł w języku angielskim</h3><div class="value" lang="en">${ENGLISH_TITLE}</div>`));
    assert.match(pl, new RegExp(ABSTRACT.pl));
    assert.doesNotMatch(pl, new RegExp(ABSTRACT.en));
    for (const k of KEYWORDS.pl) {
      assert.match(pl, new RegExp(`>${k}</a>`), k);
    }
    for (const k of KEYWORDS.en) {
      assert.doesNotMatch(pl, new RegExp(`>${k}</a>`), k);
    }
    assert.match(pl, new RegExp(`href="/collections/${COLLECTION}"[^>]*>${COLLECTION_TITLES.pl}</a>`));
  });

  test('the full record shows every value with its language, in both interface languages', async () => {
    for (const lang of ['en', 'pl']) {
      const full = await page(`/items/${ITEM}/full`, lang);
      for (const text of [ABSTRACT.pl, ABSTRACT.en, ...KEYWORDS.pl, ...KEYWORDS.en, ENGLISH_TITLE]) {
        assert.ok(full.includes(text), `${lang}: ${text}`);
      }
      // a discipline: its last segment, the whole path as the tooltip (test/hierarchy.test.mjs)
      assert.ok(full.includes(`title="${hierarchyPath(DISCIPLINE)}">${hierarchyLeaf(DISCIPLINE)}</span>`), `${lang}: ${DISCIPLINE}`);
      assert.match(full, /<td>en<\/td>/);
      assert.match(full, /<td>pl<\/td>/);
    }
  });

  test('search results: the abstract and collection names in the interface language', async () => {
    const en = await page('/search?query=leaders', 'en');
    assert.match(en, new RegExp(ABSTRACT.en));
    assert.doesNotMatch(en, new RegExp(ABSTRACT.pl));
    assert.match(en, new RegExp(`>${COLLECTION_TITLES.en}</a>`));
    const pl = await page('/search?query=liderzy', 'pl');
    assert.match(pl, new RegExp(ABSTRACT.pl));
    assert.match(pl, new RegExp(`>${COLLECTION_TITLES.pl}</a>`));
  });
});
