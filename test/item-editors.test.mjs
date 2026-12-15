// Editors (dc.contributor.editor) of edited volumes: on the item page a
// "Editors" / "Redakcja" field under the authors (in their place when there
// are none), names linking to the author index as the authors do; on result
// cards and in related lists the editors with "(ed.)" / "(red.)" when there
// are no authors; in RIS as ED (not citation-js's A2/A3, read as a series
// editor).

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { loadCitationJs, renderCitation } from '../contrib/plugins/iplweb-citation/render.mjs';
import { cardPeople } from '../src/layout/util.mjs';
import { actsSite } from './helpers/acts-site.mjs';
import { ITEM, asDSpace, item, serveMultilingual } from './fixtures/multilingual.mjs';

const v = (value, place = 0) => ({ value, language: null, authority: null, confidence: -1, place });
const EDITORS = ['Wiśniewski, Bernard', 'Zwęgliński, Tomasz', 'Gwardyński, Robert'];

/** The fixture item with the given authors and editors. */
function volume(authors, editors) {
  const it = item();
  it.metadata['dc.contributor.author'] = authors.map(v);
  it.metadata['dc.contributor.editor'] = editors.map(v);
  return it;
}

async function siteWith(it, plugins = []) {
  const site = await actsSite(plugins);
  serveMultilingual(site.dspace);
  site.dspace.on(`GET /api/core/items/${ITEM}`, (req, { query }) => ({ json: asDSpace(it, query) }));
  site.dspace.on('GET /api/discover/search/objects', (req, { query }) => ({
    json: {
      _embedded: {
        searchResult: {
          _embedded: { objects: [{ _embedded: { indexableObject: asDSpace(it, query) } }] },
          page: { size: 10, totalElements: 1, totalPages: 1, number: 0 },
        },
      },
    },
  }));
  return site;
}

async function page(site, path, lang = 'en') {
  const res = await site.get(path, { 'Accept-Language': lang, Cookie: `lang=${lang}` });
  assert.equal(res.status, 200);
  return res.text();
}

const editorLinks = EDITORS.map((n) => `<div class="value"><a href="/browse/author?startsWith=${encodeURIComponent(n)}">${n}</a></div>`).join('');

describe('cardPeople', () => {
  const ctx = { t: (key) => ({ 'people.editor': '(ed.)', 'people.editors': '(eds.)' })[key] };
  const md = (authors, editors, creators = []) => ({
    metadata: {
      'dc.contributor.author': authors.map(v), 'dc.creator': creators.map(v), 'dc.contributor.editor': editors.map(v),
    },
  });

  test('authors first; editors only when there are no authors', () => {
    assert.equal(cardPeople(ctx, md(['A, A'], ['E, E'])), 'A, A');
    assert.equal(cardPeople(ctx, md([], ['E, E'], ['C, C'])), 'C, C');
    assert.equal(cardPeople(ctx, md([], ['E, E'])), 'E, E (ed.)');
    assert.equal(cardPeople(ctx, md([], EDITORS)), `${EDITORS.join('; ')} (eds.)`);
    assert.equal(cardPeople(ctx, md([], EDITORS), { max: 2 }), `${EDITORS.slice(0, 2).join('; ')} … (eds.)`);
    assert.equal(cardPeople(ctx, md([], [])), '');
  });
});

describe('edited volume without authors', () => {
  let site;
  before(async () => {
    site = await siteWith(volume([], EDITORS));
  });
  after(() => site.close());

  test('item page: "Editors" with links to the author index, no empty authors field', async () => {
    const html = await page(site, `/items/${ITEM}`);
    assert.ok(html.includes(`<div class="field"><h3>Editors</h3>${editorLinks}</div>`), 'the editors field');
    assert.doesNotMatch(html, /<h3>Authors<\/h3>/);
  });

  test('item page in Polish: "Redakcja"', async () => {
    const html = await page(site, `/items/${ITEM}`, 'pl');
    assert.match(html, /<div class="field"><h3>Redakcja<\/h3><div class="value"><a href="\/browse\/author\?startsWith=Wi%C5%9Bniewski%2C%20Bernard">/);
  });

  test('result card: the editors with "(eds.)" / "(red.)"', async () => {
    assert.ok((await page(site, '/search?query=x')).includes(`<p class="authors">${EDITORS.join('; ')} (eds.)</p>`));
    assert.ok((await page(site, '/search?query=x', 'pl')).includes(`<p class="authors">${EDITORS.join('; ')} (red.)</p>`));
  });
});

describe('edited volume with authors', () => {
  let site;
  before(async () => {
    site = await siteWith(volume(['Nowak, Anna'], ['Gromek, Paweł']));
  });
  after(() => site.close());

  test('item page: the authors, then the editors', async () => {
    const html = await page(site, `/items/${ITEM}`);
    const authors = html.indexOf('<h3>Authors</h3>');
    const editors = html.indexOf('<div class="field"><h3>Editors</h3><div class="value"><a href="/browse/author?startsWith=Gromek%2C%20Pawe%C5%82">Gromek, Paweł</a></div></div>');
    assert.ok(authors > 0 && editors > authors, 'Editors after Authors');
  });

  test('result card: the authors only', async () => {
    const html = await page(site, '/search?query=x');
    assert.ok(html.includes('<p class="authors">Nowak, Anna</p>'));
    assert.doesNotMatch(html, /Gromek/);
  });
});

describe('dspace theme result card', () => {
  let site;
  before(async () => {
    site = await siteWith(volume([], EDITORS), ['../../themes/dspace/index.mjs']);
  });
  after(() => site.close());

  test('the editors with "(red.)" in the authors span', async () => {
    const html = await page(site, '/search?query=x', 'pl');
    assert.ok(html.includes(`<span class="item-list-authors">${EDITORS.join('; ')} (red.)</span>`));
  });
});

let citationJs = true;
try {
  await loadCitationJs();
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') {
    throw error;
  }
  citationJs = false;
}
const needsLib = citationJs ? {} : { skip: 'citation-js not installed (npm ci in contrib/plugins/iplweb-citation)' };

describe('RIS', () => {
  const names = [{ family: 'Wiśniewski', given: 'Bernard' }, { family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' }];

  test('editors as ED, before ER; no A2/A3 for them', needsLib, async () => {
    for (const type of ['book', 'chapter']) {
      const csl = { id: 'x', type, title: 'T', author: type === 'chapter' ? [{ family: 'Nowak', given: 'Anna' }] : [], editor: names };
      const { text } = await renderCitation(csl, { kind: 'ris' });
      assert.match(text, /^ED {2}- Wiśniewski, Bernard\nED {2}- van Beethoven, Ludwig\nER {2}-\n$/m, type);
      assert.doesNotMatch(text, /^A[23] {2}-/m, type);
      assert.match(text, /^TY {2}- /, type);
    }
  });

  test('without editors: as citation-js writes it', needsLib, async () => {
    const { text } = await renderCitation({ id: 'x', type: 'book', title: 'T', author: [{ family: 'Nowak', given: 'Anna' }] }, { kind: 'ris' });
    assert.match(text, /^AU {2}- Nowak, Anna$/m);
    assert.doesNotMatch(text, /^ED/m);
  });
});
