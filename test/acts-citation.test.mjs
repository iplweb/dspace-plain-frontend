// iplweb-citation (docs/parity-iplweb.md I2): the port of dspace-iplweb's
// citation.model.ts, its output compared with what dspace-iplweb's own code
// produces for the same items (test/fixtures/acts-citations.json, made by
// test/fixtures/acts-citations.make.ts; except RIS with editors, given as ED
// here: docs/status/acts.md), and the pages: the "Cite" panel, the
// citation page, its preview block and downloads.
//
// Formatting needs citation-js in the plugin's own node_modules
// (`cd plugins/iplweb-citation && npm ci`); without it those tests are skipped.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';

import {
  CITATION_STYLES, citationFilename, citationSettings, cslJson, cslLocale, cslType, initialStyle, isCitable, itemToCsl,
  missingFields, normalizeDoi, parseDate, parseName, settingsFromEnv,
} from '../contrib/plugins/iplweb-citation/model.mjs';
import { loadCitationJs, renderCitation } from '../contrib/plugins/iplweb-citation/render.mjs';
import { actsSite, md } from './helpers/acts-site.mjs';

const FIXTURES = JSON.parse(readFileSync(new URL('./fixtures/acts-citations.json', import.meta.url), 'utf8'));
const style = (key) => CITATION_STYLES.find((s) => s.key === key);

let citationJs = true;
try {
  await loadCitationJs();
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') {
    throw error;
  }
  citationJs = false;
}
const needsLib = citationJs ? {} : { skip: 'citation-js not installed (npm ci in plugins/iplweb-citation)' };

describe('settings (citation.model.ts)', () => {
  it('all formats, APA first, when nothing is set', () => {
    const s = citationSettings(undefined);
    assert.equal(s.enabled, true);
    assert.equal(s.defaultStyle, 'apa');
    assert.deepEqual(s.styles.map((x) => x.key), CITATION_STYLES.map((x) => x.key));
  });
  it('reads citationExport, strings from the environment too', () => {
    const s = citationSettings({ citationExport: { enabled: 'false', defaultStyle: 'IEEE', styles: 'ieee, apa ;bibtex' } });
    assert.equal(s.enabled, false);
    assert.equal(s.defaultStyle, 'ieee');
    assert.deepEqual(s.styles.map((x) => x.key), ['ieee', 'apa', 'bibtex']);
    const e = settingsFromEnv({ DSPACE_CITATIONEXPORT_DEFAULTSTYLE: 'mla', DSPACE_CITATIONEXPORT_STYLES: 'apa,unknown' });
    assert.equal(e.defaultStyle, 'apa', 'a default that is not offered falls back to the first');
    assert.deepEqual(e.styles.map((x) => x.key), ['apa']);
    assert.equal(settingsFromEnv({}).enabled, true);
  });
  it('initial style: the saved one if offered, else the default', () => {
    const s = citationSettings({ citationExport: { styles: ['mla', 'ris'], defaultStyle: 'ris' } });
    assert.equal(initialStyle(s, 'mla').key, 'mla');
    assert.equal(initialStyle(s, 'apa').key, 'ris');
    assert.equal(initialStyle(s, null).key, 'ris');
  });
  it('locale, citable entity types', () => {
    assert.equal(cslLocale('pl'), 'pl-PL');
    assert.equal(cslLocale('pl-PL'), 'pl-PL');
    assert.equal(cslLocale('en'), 'en-US');
    assert.equal(cslLocale(undefined), 'en-US');
    for (const t of [undefined, '', 'Publication', 'Dataset', 'none']) {
      assert.equal(isCitable(t), true, t);
    }
    for (const t of ['Person', 'OrgUnit', 'Project', 'Funding', 'Journal', 'JournalVolume', 'JournalIssue']) {
      assert.equal(isCitable(t), false, t);
    }
  });
});

describe('metadata → CSL-JSON (citation.model.ts)', () => {
  it('names, dates, DOIs', () => {
    assert.deepEqual(parseName('Kowalska, Anna'), { family: 'Kowalska', given: 'Anna' });
    assert.deepEqual(parseName('Smith, John, Jr.'), { family: 'Smith', given: 'John', suffix: 'Jr.' });
    assert.deepEqual(parseName('World Health Organization'), { literal: 'World Health Organization' });
    assert.deepEqual(parseName('Plato,'), { literal: 'Plato' });
    assert.deepEqual(parseDate('2024-03-15T10:00:00Z'), { 'date-parts': [[2024, 3, 15]] });
    assert.deepEqual(parseDate('2024-13'), { 'date-parts': [[2024]] });
    assert.deepEqual(parseDate('circa 1999'), { 'date-parts': [[1999]] });
    assert.deepEqual(parseDate('unknown'), { raw: 'unknown' });
    assert.equal(normalizeDoi('https://doi.org/10.1234/a%2Fb.'), '10.1234/a/b');
    assert.equal(normalizeDoi('doi:10.5555/x'), '10.5555/x');
    assert.equal(normalizeDoi('no doi'), undefined);
  });
  it('types', () => {
    assert.equal(cslType(md({ 'dc.type': 'Journal Article' })), 'article-journal');
    assert.equal(cslType(md({ 'dc.type': 'Rozdział' })), 'chapter');
    assert.equal(cslType(md({ 'dc.type': 'Praca doktorska' })), 'thesis');
    assert.equal(cslType(md({ 'dspace.entity.type': 'Dataset' })), 'dataset');
    assert.equal(cslType(md({ 'dc.publisher': 'P' })), 'book');
    assert.equal(cslType(md({})), 'document');
  });
  it('a journal article without the journal becomes "article"; missing fields', () => {
    const csl = itemToCsl(md({ 'dc.title': 'T', 'dc.type': 'Journal Article' }), 'u');
    assert.equal(csl.type, 'article');
    assert.deepEqual(missingFields(csl), ['author', 'issued']);
    assert.deepEqual(missingFields(itemToCsl({}, 'x')), ['title', 'author', 'issued']);
    assert.equal(cslJson({ id: 'a', type: 'book' }), '[\n  {\n    "id": "a",\n    "type": "book"\n  }\n]\n');
  });
  it('file names', () => {
    assert.equal(citationFilename('Łódzkie źródła: część 1', style('apa')), 'Lodzkie-zrodla-czesc-1-apa.txt');
    assert.equal(citationFilename('', style('bibtex')), 'citation.bib');
    assert.equal(citationFilename('x'.repeat(80), style('ris')), `${'x'.repeat(60)}.ris`);
  });
});

describe('same output as dspace-iplweb (fixtures made by its own code)', () => {
  it(`${FIXTURES.length} items: CSL-JSON, missing fields, file names`, () => {
    for (const f of FIXTURES) {
      const csl = itemToCsl(f.metadata, f.uuid, f.url);
      assert.deepEqual(csl, f.csl, f.uuid);
      assert.deepEqual(missingFields(csl), f.missing, f.uuid);
      for (const s of CITATION_STYLES) {
        assert.equal(citationFilename(csl.title, s), f.results[`filename|${s.key}`], `${f.uuid} ${s.key}`);
      }
    }
  });
  for (const s of CITATION_STYLES) {
    it(`${s.key}: every item, English and Polish`, s.kind === 'csl-json' ? {} : needsLib, async () => {
      for (const f of FIXTURES) {
        for (const locale of s.kind === 'csl' ? ['en-US', 'pl-PL'] : ['en-US']) {
          const got = await renderCitation(itemToCsl(f.metadata, f.uuid, f.url), s, locale);
          assert.deepEqual(got, f.results[`${s.key}|${locale}`], `${f.uuid} ${s.key} ${locale}`);
        }
      }
    });
  }
});

const ITEM = '44444444-4444-4444-4444-444444444444';
const PERSON = '55555555-5555-5555-5555-555555555555';
const ARTICLE = md({
  'dc.title': 'Ochrona danych osobowych w praktyce',
  'dc.contributor.author': ['Kowalska, Anna', 'Nowak, Jan'],
  'dc.date.issued': '2023-05-10',
  'dc.relation.ispartof': 'Przegląd Prawniczy',
  'oaire.citation.volume': '12',
  'oaire.citation.issue': '3',
  'oaire.citation.startPage': '45',
  'oaire.citation.endPage': '67',
  'dc.identifier.doi': 'https://doi.org/10.1234/pp.2023.003',
  'dc.type': 'Article',
});

describe('pages', () => {
  let site;
  before(async () => {
    // with PUBLIC_URL: a citation carries the item's address, and without it
    // (taken from the request) the answer is not cached (test/hardening.test.mjs)
    site = await actsSite(['../../contrib/plugins/iplweb-citation/index.mjs'], {
      citationExport: { styles: 'apa, iso690, bibtex, ris, csl-json' }, publicUrl: 'https://repo.example.org',
    });
    site.dspace.on(`GET /api/core/items/${ITEM}`, () => ({ json: { uuid: ITEM, type: 'item', name: 'Ochrona', metadata: ARTICLE } }));
    site.dspace.on(`GET /api/core/items/${PERSON}`, () => ({
      json: { uuid: PERSON, type: 'item', name: 'Doe, J', entityType: 'Person', metadata: md({ 'dc.title': 'Doe, J', 'dspace.entity.type': 'Person' }) },
    }));
  });
  after(() => site.close());

  it('item page: the panel with the format menu, a form to the citation page without JavaScript', async () => {
    const page = await (await site.get(`/items/${ITEM}`)).text();
    assert.match(page, /<details class="iplweb-cite" data-iplweb-cite="44444444-[^"]+" data-default-style="apa">/);
    assert.match(page, /<form class="iplweb-cite-form" method="get" action="\/items\/44444444-4444-4444-4444-444444444444\/cite">/);
    assert.match(page, /<optgroup label="Citation styles"><option value="apa" selected>APA 7<\/option><option value="iso690">ISO 690 \(author-date\)<\/option><\/optgroup>/);
    assert.match(page, /<optgroup label="Files for reference managers"><option value="bibtex">BibTeX<\/option><option value="ris">RIS \(EndNote, Zotero, Mendeley\)<\/option><option value="csl-json">CSL-JSON<\/option><\/optgroup>/);
    assert.match(page, /<script src="\/_plain\/page\/iplweb-citation\.[\w-]+\.js" defer>/);
    assert.equal(site.dspace.state.requests.filter((r) => r.path.includes('/cite')).length, 0);
  });

  it('no button for persons', async () => {
    const page = await (await site.get(`/entities/person/${PERSON}`)).text();
    assert.doesNotMatch(page, /data-iplweb-cite/);
    assert.equal((await site.get(`/items/${PERSON}/cite`)).status, 404);
  });

  it('citation page (Polish): preview, missing nothing, copy (JS) and download link', needsLib, async () => {
    const r = await site.get(`/items/${ITEM}/cite?style=iso690`, { 'Accept-Language': 'pl' });
    assert.equal(r.status, 200);
    const page = await r.text();
    assert.match(page, /<h1>Eksportuj cytowanie<\/h1>/);
    assert.match(page, /<option value="iso690" selected>ISO 690 \/ PN-ISO 690 \(autor–data\)<\/option>/);
    assert.match(page, /KOWALSKA, Anna i NOWAK, Jan, 2023\. <i>Ochrona danych osobowych w praktyce<\/i>|KOWALSKA, Anna i NOWAK, Jan, 2023\. Ochrona danych osobowych w praktyce\. <i>Przegląd Prawniczy<\/i>/);
    assert.match(page, /href="\/items\/44444444-4444-4444-4444-444444444444\/cite\.txt\?style=iso690" download="Ochrona-danych-osobowych-w-praktyce-iso690\.txt"/);
    assert.match(page, /data-cite-copy hidden/);
    assert.doesNotMatch(page, /data-test="iplweb-citation-missing"/);
    assert.match(page, /<meta name="robots" content="noindex, follow">/);
  });

  it('preview block alone for the script, cached like a page', needsLib, async () => {
    const r = await site.get(`/items/${ITEM}/cite?style=apa&partial=1`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    const text = await r.text();
    assert.ok(text.startsWith('\n<div class="iplweb-cite-label"') || text.startsWith('<div class="iplweb-cite-label"'), text.slice(0, 80));
    assert.doesNotMatch(text, /<html/);
    assert.match(text, /Kowalska, A\., &amp; Nowak, J\. \(2023\)\. Ochrona danych osobowych w praktyce\. <i>Przegląd Prawniczy<\/i>, <i>12<\/i>\(3\), 45–67\. https:\/\/doi\.org\/10\.1234\/pp\.2023\.003/);
    assert.equal((await site.get(`/items/${ITEM}/cite?style=apa&partial=1`)).headers.get('x-cache'), 'hit');
  });

  it('missing fields are reported; unknown style falls back to the default', needsLib, async () => {
    site.dspace.on('GET /api/core/items/66666666-6666-6666-6666-666666666666', () => ({
      json: { uuid: '66666666-6666-6666-6666-666666666666', type: 'item', name: 'x', metadata: md({ 'dc.title': 'Only a title' }) },
    }));
    const page = await (await site.get('/items/66666666-6666-6666-6666-666666666666/cite?style=nope&partial=1')).text();
    assert.match(page, /The citation may be incomplete\. The item has no <strong>authors or editors<\/strong>, <strong>date of issue<\/strong>\./);
    assert.match(page, /cite\.txt\?style=apa/);
  });

  it('downloads: file types and names as dspace-iplweb', needsLib, async () => {
    const expect = {
      'cite.bib?style=bibtex': ['application/x-bibtex;charset=utf-8', 'Ochrona-danych-osobowych-w-praktyce.bib', /^@article\{Kowalska2023Ochrona,/],
      'cite.ris?style=ris': ['application/x-research-info-systems;charset=utf-8', 'Ochrona-danych-osobowych-w-praktyce.ris', /^TY {2}- JOUR$/m],
      'cite.json?style=csl-json': ['application/vnd.citationstyles.csl+json;charset=utf-8', 'Ochrona-danych-osobowych-w-praktyce.json', /"DOI": "10\.1234\/pp\.2023\.003"/],
      'cite.txt?style=apa': ['text/plain;charset=utf-8', 'Ochrona-danych-osobowych-w-praktyce-apa.txt', /^Kowalska, A\., & Nowak, J\. \(2023\)/],
      'cite.bib': ['application/x-bibtex;charset=utf-8', 'Ochrona-danych-osobowych-w-praktyce.bib', /^@article/],
    };
    for (const [path, [type, name, body]] of Object.entries(expect)) {
      const r = await site.get(`/items/${ITEM}/${path}`);
      assert.equal(r.status, 200, path);
      assert.equal(r.headers.get('content-type'), type, path);
      assert.equal(r.headers.get('content-disposition'), `attachment; filename="${name}"`, path);
      assert.match(await r.text(), body, path);
    }
    assert.equal((await site.get(`/items/${ITEM}/cite.bib?style=apa`)).status, 404, 'extension of another format');
    assert.equal((await site.get(`/items/${ITEM}/cite.txt?style=mla`)).status, 404, 'a format that is not offered');
    assert.equal((await site.get('/items/not-a-uuid/cite')).status, 404);
  });

  it('bundled CSL files are served', async () => {
    const r = await site.get('/_plugin/iplweb-citation/styles/apa.csl');
    assert.equal(r.status, 200);
    assert.match(await r.text(), /<style xmlns="http:\/\/purl\.org\/net\/xbiblio\/csl"/);
    assert.equal((await site.get('/_plugin/iplweb-citation/locales/locales-pl-PL.xml')).status, 200);
  });
});
