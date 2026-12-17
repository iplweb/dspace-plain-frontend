// Descriptors of the National Library of Poland (dc.subject.dbn, dspace-iplweb
// SUBJECT_DBN): on the item page a field "National Library of Poland
// descriptors" / "Deskryptory BN" right after the keywords, each a link like a
// keyword's; citation_keywords lists the keywords, then the descriptors.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { actsSite } from './helpers/acts-site.mjs';
import { ITEM, asDSpace, item, serveMultilingual } from './fixtures/multilingual.mjs';

const v = (value, place = 0) => ({ value, language: null, authority: null, confidence: -1, place });

async function siteWith(it) {
  const site = await actsSite([]);
  serveMultilingual(site.dspace);
  site.dspace.on(`GET /api/core/items/${ITEM}`, (req, { query }) => ({ json: asDSpace(it, query) }));
  return site;
}

async function page(site, path, lang = 'en') {
  const res = await site.get(path, { 'Accept-Language': lang, Cookie: `lang=${lang}` });
  assert.equal(res.status, 200);
  return res.text();
}

/** The <div class="field"> whose heading is `label`, or null. */
function field(html, label) {
  const start = html.indexOf(`<div class="field"><h3>${label}</h3>`);
  if (start < 0) {
    return null;
  }
  return html.slice(start, html.indexOf('</div></div>', start) + 12);
}

describe('item with keywords and DBN descriptors', () => {
  let site;
  before(async () => {
    const it = item();
    it.metadata['dc.subject'] = [v('ewakuacja')];
    it.metadata['dc.subject.dbn'] = [v('Ochrona przeciwpożarowa'), v('Straż pożarna', 1)];
    site = await siteWith(it);
  });
  after(() => site.close());

  test('item page: the descriptors after the keywords, each a link', async () => {
    const html = await page(site, `/items/${ITEM}`);
    const descriptors = field(html, 'National Library of Poland descriptors');
    assert.ok(descriptors, 'the descriptors field');
    assert.ok(html.indexOf('<h3>Keywords</h3>') < html.indexOf('<h3>National Library of Poland descriptors</h3>'));
    assert.match(descriptors, /<a href="[^"]+">Ochrona przeciwpożarowa<\/a>/);
    assert.match(descriptors, /<a href="[^"]+">Straż pożarna<\/a>/);
    // the same kind of link as a keyword's
    const keyword = field(html, 'Keywords').match(/<a href="([^"]+)">ewakuacja<\/a>/)[1];
    const descriptor = descriptors.match(/<a href="([^"]+)">Straż pożarna<\/a>/)[1];
    assert.equal(descriptor.replace(/Stra.*$/, ''), keyword.replace(/ewakuacja.*$/, ''));
  });

  test('item page in Polish: "Deskryptory BN"', async () => {
    assert.ok(field(await page(site, `/items/${ITEM}`, 'pl'), 'Deskryptory BN'));
  });

  test('citation_keywords: keywords, then descriptors', async () => {
    assert.match(await page(site, `/items/${ITEM}`),
      /<meta name="citation_keywords" content="ewakuacja; Ochrona przeciwpożarowa; Straż pożarna">/);
  });
});

describe('item without descriptors', () => {
  let site;
  before(async () => {
    const it = item();
    it.metadata['dc.subject'] = [v('ewakuacja')];
    delete it.metadata['dc.subject.dbn'];
    site = await siteWith(it);
  });
  after(() => site.close());

  test('no empty descriptors field', async () => {
    assert.doesNotMatch(await page(site, `/items/${ITEM}`), /National Library of Poland descriptors/);
  });
});
