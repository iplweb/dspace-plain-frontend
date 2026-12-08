// iplweb-grobid: the TEI reader, the settings, the field mapping, and the
// pages against a fake DSpace and a fake GROBID (200, 204, 503, timeout, down).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { parseForm } from '../plugins/submission/model.mjs';
import { clearConfigCache } from '../plugins/submission/rest.mjs';
import { planFill, formatValues } from '../contrib/plugins/iplweb-grobid/fill.mjs';
import { looksLikePdf, processHeader } from '../contrib/plugins/iplweb-grobid/grobid.mjs';
import { DEFAULT_FIELDS, grobidSettings, parseFields } from '../contrib/plugins/iplweb-grobid/settings.mjs';
import {
  TeiError, decodeEntities, extractTei, normalizeDate, normalizeDoi, normalizeOrcid, parseXml,
} from '../contrib/plugins/iplweb-grobid/tei.mjs';
import { ANN, PASSWORD, fakeDSpace } from './helpers/fake-dspace.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/grobid/${name}`, import.meta.url), 'utf8');
const ARTICLE = fixture('article.tei.xml');
const MINIMAL = fixture('minimal.tei.xml');
const HOSTILE = fixture('hostile.tei.xml');
const PDF = Buffer.from('%PDF-1.4\n% test\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

// ---- TEI -----------------------------------------------------------------------

test('tei: a full GROBID 0.9 header', () => {
  const h = extractTei(ARTICLE);
  assert.equal(h.title, 'Machine learning in bibliometrics: a review & outlook');
  assert.deepEqual(h.authors.map((a) => [a.surname, a.forenames, a.orcid]), [
    ['Kowalski', 'Jan Maria', '0000-0002-1825-009X'],
    ['Nowak-Żółć', 'Anna', ''],
    ['Tolkien', 'J R R', ''],
  ], 'an author without persName (an organisation) is left out');
  assert.deepEqual(h.authors[0].affiliations, ['Department of Computer Science, University of Testing', 'Institute of Examples']);
  assert.equal(h.authors[1].email, 'anna@example.org');
  assert.equal(h.doi, '10.1016/j.joi.2023.101400');
  assert.equal(h.issn, '1751-1577');
  assert.equal(h.eissn, '1875-5879');
  assert.equal(h.date, '2023-05-12');
  assert.equal(h.journal, 'Journal of Informetrics');
  assert.equal(h.journalAbbrev, 'J. Informetr.');
  assert.equal(h.publisher, 'Elsevier');
  assert.deepEqual([h.volume, h.issue, h.firstPage, h.lastPage], ['17', '2', '101', '115']);
  assert.equal(h.abstract, 'First paragraph of the abstract – with a dash and [1].\n\nSecond paragraph: x < y & z.');
  assert.deepEqual(h.keywords, ['bibliometrics', 'machine learning', 'citation <analysis>']);
  assert.equal(h.language, 'en');
  assert.equal(h.grobidVersion, '0.9.1');
});

test('tei: real GROBID 0.9.1-crf output (live-0.9.1.tei.xml, a synthetic paper, consolidateHeader=0)', () => {
  const h = extractTei(fixture('live-0.9.1.tei.xml'));
  assert.equal(h.title, 'Warm-up of a PDF header extraction service: a synthetic test document');
  assert.deepEqual(h.authors.map((a) => [a.surname, a.forenames, a.email, a.affiliations]), [
    ['Kowalski', 'Jan', 'jan.kowalski@example.org', ['Department of Testing, Example University']],
    ['Nowak', 'Anna', '', ['Department of Testing, Example University']],
  ]);
  assert.deepEqual([h.doi, h.date, h.journal, h.publisher], ['', '', '', '']);
  assert.deepEqual(h.keywords, ['header extraction', 'warm-up', 'test document']);
  assert.match(h.abstract, /^This document is synthetic\. .* to load\.$/);
  assert.equal(h.language, 'en');
  assert.equal(h.grobidVersion, '0.9.1');
});

test('tei: missing fields, keywords without terms, a page range as text', () => {
  const h = extractTei(MINIMAL);
  assert.equal(h.title, 'Only in the analytic part');
  assert.deepEqual(h.authors.map((a) => [a.surname, a.forenames]), [['Single', '']]);
  assert.equal(h.doi, '10.5555/ABC.123');
  assert.equal(h.date, '2019');
  assert.equal(h.publisher, '');
  assert.equal(h.journal, '');
  assert.deepEqual([h.firstPage, h.lastPage], ['33', '47']);
  assert.equal(h.abstract, '');
  assert.deepEqual(h.keywords, ['alpha', 'beta', 'gamma']);
  assert.equal(h.language, 'de');
  assert.equal(extractTei('<TEI/>').title, '');
  assert.equal(extractTei('').authors.length, 0);
});

test('tei: no entity expansion (DOCTYPE skipped), prefixes, broken markup', () => {
  const h = extractTei(HOSTILE);
  assert.equal(h.title, 'Title &xxe; &lol2; � 😀 � &amp;');
  assert.equal(h.authors[0].surname, '<script>alert(1)</script>', 'decoded text, escaped only when shown');
  assert.equal(h.doi, '', 'not a DOI');
  assert.equal(h.abstract, 'Unclosed emphasis');
  assert.equal(decodeEntities('&lt;&gt;&amp;&quot;&apos;&#65;&#x42;&nbsp;&foo'), '<>&"\'AB&nbsp;&foo');
  assert.throws(() => parseXml('<a>'.repeat(300)), TeiError);
  assert.throws(() => parseXml('<a/>'.repeat(60000)), TeiError);
  assert.throws(() => parseXml('x'.repeat(5 * 1024 * 1024)), TeiError);
  const doc = parseXml('<r a="1 > 2" b=\'x\'>t<![CDATA[<c>]]><!-- <d> --><e/></r>');
  assert.deepEqual(doc.children[0].attrs, { a: '1 > 2', b: 'x' });
  assert.deepEqual(doc.children[0].children.map((c) => (typeof c === 'string' ? c : c.name)), ['t', '<c>', 'e']);
});

test('tei: identifiers and dates normalised', () => {
  assert.equal(normalizeDoi('https://doi.org/10.1000/xyz'), '10.1000/xyz');
  assert.equal(normalizeDoi('DOI: 10.1000/xyz'), '10.1000/xyz');
  assert.equal(normalizeDoi('10.1/x'), '');
  assert.equal(normalizeOrcid('000000021825009X'), '0000-0002-1825-009X');
  assert.equal(normalizeOrcid('nope'), '');
  assert.equal(normalizeDate('2023-13-01'), '2023');
  assert.equal(normalizeDate('2023-02-40'), '2023-02');
  assert.equal(normalizeDate('', 'published in March 1999'), '1999');
});

test('pdf check: %PDF- within the first KB', () => {
  assert.equal(looksLikePdf(PDF), true);
  assert.equal(looksLikePdf(Buffer.concat([Buffer.alloc(100, 32), PDF])), true);
  assert.equal(looksLikePdf(Buffer.from('<html>%PDF-')), true);
  assert.equal(looksLikePdf(Buffer.concat([Buffer.alloc(2000, 32), PDF])), false);
  assert.equal(looksLikePdf(Buffer.from('GIF89a')), false);
});

// ---- settings ----------------------------------------------------------------

test('settings: off without GROBID_URL, mapping overrides, problems reported', () => {
  assert.equal(grobidSettings({}).url, '');
  const s = grobidSettings({
    GROBID_URL: 'http://grobid:8070/', GROBID_TIMEOUT_MS: '5000', GROBID_CONSOLIDATE: '2',
    GROBID_FIELDS: 'doi=dc.identifier.doi|dc.identifier.other; journal=dc.source; abstract=',
  });
  assert.equal(s.url, 'http://grobid:8070');
  assert.equal(s.timeoutMs, 5000);
  assert.equal(s.consolidate, '2');
  assert.deepEqual(s.fields.doi, ['dc.identifier.doi', 'dc.identifier.other']);
  assert.deepEqual(s.fields.journal, ['dc.source']);
  assert.deepEqual(s.fields.abstract, []);
  assert.deepEqual(s.fields.title, DEFAULT_FIELDS.title);
  assert.deepEqual(s.problems, []);
  const bad = grobidSettings({ GROBID_URL: 'ftp://x', GROBID_CONSOLIDATE: '9', GROBID_FIELDS: 'nope=dc.x;title=not-a-field' });
  assert.equal(bad.url, '');
  assert.equal(bad.consolidate, '0');
  assert.equal(bad.problems.length, 4);
  assert.deepEqual(parseFields('title=dc.title.main').fields.title, ['dc.title.main']);
});

// ---- mapping -----------------------------------------------------------------

// like DSpace 10.1's traditionalpageone / traditionalpagetwo (submission-forms.xml)
const FORM_ONE = {
  rows: [
    { fields: [{ input: { type: 'onebox' }, label: 'Author', repeatable: true, selectableMetadata: [{ metadata: 'dc.contributor.author' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Title', mandatory: true, selectableMetadata: [{ metadata: 'dc.title' }] }] },
    { fields: [{ input: { type: 'date' }, label: 'Date of Issue', mandatory: true, selectableMetadata: [{ metadata: 'dc.date.issued' }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Publisher', selectableMetadata: [{ metadata: 'dc.publisher' }] }] },
    { fields: [{ input: { type: 'series' }, label: 'Series/Report No.', repeatable: true, selectableMetadata: [{ metadata: 'dc.relation.ispartofseries' }] }] },
    {
      fields: [{
        input: { type: 'onebox' }, label: 'Identifiers', repeatable: true,
        selectableMetadata: ['issn', 'other', 'isbn', 'uri'].map((q) => ({ metadata: `dc.identifier.${q}`, label: q.toUpperCase() })),
      }],
    },
    { fields: [{ input: { type: 'dropdown' }, label: 'Type', selectableMetadata: [{ metadata: 'dc.type', controlledVocabulary: 'common_types', closed: true }] }] },
    { fields: [{ input: { type: 'onebox' }, label: 'Volume', typeBind: ['Article'], selectableMetadata: [{ metadata: 'oaire.citation.volume' }] }] },
    { fields: [{ input: { type: 'dropdown' }, label: 'Language', selectableMetadata: [{ metadata: 'dc.language.iso', controlledVocabulary: 'common_iso_languages', closed: true }] }] },
  ],
};
const FORM_TWO = {
  rows: [
    { fields: [{ input: { type: 'tag' }, label: 'Subject Keywords', repeatable: true, selectableMetadata: [{ metadata: 'dc.subject' }] }] },
    { fields: [{ input: { type: 'textarea' }, label: 'Abstract', selectableMetadata: [{ metadata: 'dc.description.abstract' }] }] },
  ],
};
const LANGUAGES = ['en_US', 'en', 'de', 'pl'].map((v) => ({ value: v, display: v, authority: null }));

function sectionsOf(data = {}) {
  return [
    { id: 'one', parsed: parseForm(FORM_ONE), data: data.one ?? {}, entries: new Map([['dc.language.iso', LANGUAGES]]) },
    { id: 'two', parsed: parseForm(FORM_TWO), data: data.two ?? {}, entries: new Map() },
  ];
}

const opsByPath = (ops) => Object.fromEntries(ops.map((o) => [o.path, o.value.map((v) => v.value)]));

test('mapping: the stock forms get what they have fields for', () => {
  const plan = planFill(sectionsOf(), extractTei(ARTICLE), DEFAULT_FIELDS);
  assert.ok(plan.ops.every((o) => o.op === 'add'));
  assert.deepEqual(opsByPath(plan.ops), {
    '/sections/one/dc.title': ['Machine learning in bibliometrics: a review & outlook'],
    '/sections/one/dc.contributor.author': ['Kowalski, Jan Maria', 'Nowak-Żółć, Anna', 'Tolkien, J R R'],
    '/sections/one/dc.date.issued': ['2023-05-12'],
    '/sections/one/dc.identifier.uri': ['https://doi.org/10.1016/j.joi.2023.101400'],
    '/sections/one/dc.identifier.issn': ['1751-1577', '1875-5879'],
    '/sections/one/dc.relation.ispartofseries': ['Journal of Informetrics'],
    '/sections/one/dc.publisher': ['Elsevier'],
    '/sections/two/dc.description.abstract': ['First paragraph of the abstract – with a dash and [1].\n\nSecond paragraph: x < y & z.'],
    '/sections/two/dc.subject': ['bibliometrics', 'machine learning', 'citation <analysis>'],
    '/sections/one/dc.language.iso': ['en'],
  });
  const author = plan.ops.find((o) => o.path === '/sections/one/dc.contributor.author').value[1];
  assert.deepEqual(author, {
    value: 'Nowak-Żółć, Anna', language: null, authority: null, display: 'Nowak-Żółć, Anna', confidence: -1, place: 1, otherInformation: null,
  });
  // the volume is bound to the type Article: not filled while the type is empty
  assert.deepEqual(plan.missing.map((m) => m.key), ['volume', 'issue', 'startPage', 'endPage']);
  assert.deepEqual(plan.kept, []);
  const article = planFill(sectionsOf(), extractTei(ARTICLE), DEFAULT_FIELDS, ['Article']);
  assert.deepEqual(opsByPath(article.ops)['/sections/one/oaire.citation.volume'], ['17']);
});

test('mapping: filled fields are kept, values that do not fit are skipped', () => {
  const data = { one: { 'dc.title': [{ value: 'Mine', place: 0 }], 'dc.identifier.issn': [{ value: '0000-0000', place: 0 }] } };
  const header = { ...extractTei(ARTICLE), language: 'xx', date: '' };
  const plan = planFill(sectionsOf(data), header, DEFAULT_FIELDS);
  const paths = plan.ops.map((o) => o.path);
  assert.ok(!paths.includes('/sections/one/dc.title'));
  assert.ok(!paths.includes('/sections/one/dc.identifier.issn'));
  assert.ok(paths.includes('/sections/one/dc.identifier.uri'), 'another identifier of the same qualdrop field');
  assert.deepEqual(plan.kept.map((k) => k.key), ['title', 'issn']);
  assert.deepEqual(plan.invalid.map((k) => [k.key, k.values]), [['language', ['xx']]]);
  // the first candidate the form has wins; a DOI field takes the bare DOI
  const custom = planFill(sectionsOf(), extractTei(ARTICLE), { doi: ['dc.identifier.other', 'dc.identifier.uri'] });
  assert.deepEqual(opsByPath(custom.ops), { '/sections/one/dc.identifier.other': ['10.1016/j.joi.2023.101400'] });
  // not repeatable: keywords joined, authors: the first
  const single = { repeatable: false, kind: 'onebox' };
  assert.deepEqual(formatValues('keywords', 'dc.subject', single, ['a', 'b']).values.map((v) => v.value), ['a; b']);
  assert.deepEqual(formatValues('authors', 'dc.contributor.author', single, ['A, B', 'C, D']).values.map((v) => v.value), ['A, B']);
  assert.equal(formatValues('date', 'dc.date.issued', { kind: 'date' }, ['May 2020']).invalid, true);
  assert.equal(formatValues('title', 'dc.title', { kind: 'onebox', regex: '/^x/' }, ['abc']).invalid, true);
  assert.equal(formatValues('keywords', 'dc.subject', { kind: 'onebox', vocabulary: 'srsc', closed: true, repeatable: true }, ['a']).invalid, true);
});

test('mapping: an author group gets names with affiliation and ORCID', () => {
  const form = {
    rows: [{
      fields: [{
        input: { type: 'inline-group' }, label: 'Authors', repeatable: true,
        selectableMetadata: [{ metadata: 'dc.contributor.author' }],
        rows: [{
          fields: [
            { input: { type: 'onebox' }, label: 'Author', selectableMetadata: [{ metadata: 'dc.contributor.author' }] },
            { input: { type: 'onebox' }, label: 'Affiliation', selectableMetadata: [{ metadata: 'oairecerif.author.affiliation' }] },
            { input: { type: 'onebox' }, label: 'ORCID', selectableMetadata: [{ metadata: 'person.identifier.orcid' }] },
          ],
        }],
      }],
    }],
  };
  const plan = planFill([{ id: 'p', parsed: parseForm(form), data: {}, entries: new Map() }], extractTei(ARTICLE), DEFAULT_FIELDS);
  assert.deepEqual(opsByPath(plan.ops), {
    '/sections/p/dc.contributor.author': ['Kowalski, Jan Maria', 'Nowak-Żółć, Anna', 'Tolkien, J R R'],
    '/sections/p/oairecerif.author.affiliation': ['Department of Computer Science, University of Testing', 'Department of Computer Science, University of Testing', '#PLACEHOLDER_PARENT_METADATA_VALUE#'],
    '/sections/p/person.identifier.orcid': ['0000-0002-1825-009X', '#PLACEHOLDER_PARENT_METADATA_VALUE#', '#PLACEHOLDER_PARENT_METADATA_VALUE#'],
  });
  assert.ok(!plan.missing.some((m) => m.key === 'affiliations'));
});

// ---- a fake GROBID ---------------------------------------------------------------

/** The URL of a port nobody listens on. */
async function closedUrl() {
  const closed = http.createServer();
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  const { port } = closed.address();
  await new Promise((r) => closed.close(r));
  return `http://127.0.0.1:${port}`;
}

let grobid;
async function fakeGrobid() {
  const state = { mode: 'ok', requests: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) {
      chunks.push(c);
    }
    const body = Buffer.concat(chunks);
    state.requests.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (req.url === '/api/isalive') {
      res.writeHead(200).end('true');
      return;
    }
    if (state.mode === 'busy') {
      res.writeHead(503).end();
    } else if (state.mode === 'empty') {
      res.writeHead(204).end();
    } else if (state.mode === 'error') {
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end('[GENERAL] An exception occurred');
    } else if (state.mode === 'slow') {
      setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200, { 'Content-Type': 'application/xml' }).end(ARTICLE);
        }
      }, 1500);
    } else {
      res.writeHead(200, { 'Content-Type': 'application/xml' }).end(state.mode === 'minimal' ? MINIMAL : ARTICLE);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}

test('client: what GROBID gets and the error kinds', async () => {
  const g = await fakeGrobid();
  try {
    const settings = { url: g.url, timeoutMs: 300, consolidate: '0' };
    const ok = await processHeader(settings, PDF);
    assert.equal(ok.header.doi, '10.1016/j.joi.2023.101400');
    const [req] = g.state.requests;
    assert.equal(req.url, '/api/processHeaderDocument');
    assert.equal(req.headers.accept, 'application/xml');
    const text = req.body.toString('latin1');
    assert.match(text, /name="input"; filename="document\.pdf"\r\nContent-Type: application\/pdf/);
    assert.match(text, /name="consolidateHeader"\r\n\r\n0\r\n/);
    assert.ok(req.body.includes(PDF));
    for (const [mode, error] of [['busy', 'busy'], ['empty', 'empty'], ['error', 'failed'], ['slow', 'timeout']]) {
      g.state.mode = mode;
      assert.equal((await processHeader(settings, PDF)).error, error, mode);
    }
  } finally {
    await g.close();
  }
  assert.equal((await processHeader({ url: await closedUrl(), timeoutMs: 1000, consolidate: '0' }, PDF)).error, 'unavailable');
  assert.equal((await processHeader({ url: '' }, PDF)).error, 'off');
});

// ---- pages -------------------------------------------------------------------

const COLLECTION = '22222222-2222-2222-2222-222222222222';
const link = (path) => ({ href: `http://dspace.example/server${path}` });

function submission(id, sections) {
  return {
    id,
    type: 'workspaceitem',
    errors: [],
    sections,
    _links: { self: link(`/api/submission/workspaceitems/${id}`) },
    _embedded: {
      item: { uuid: '44444444-4444-4444-4444-444444444444', metadata: {}, inArchive: false },
      collection: { uuid: COLLECTION, name: 'Articles', metadata: {} },
      submissionDefinition: {
        id: 'traditional',
        _embedded: {
          sections: {
            _embedded: {
              sections: [
                { id: 'collection', header: 'submit.progressbar.collection', mandatory: true, sectionType: 'collection', _links: {} },
                { id: 'one', header: 'submit.progressbar.describe.stepone', mandatory: true, sectionType: 'submission-form', _links: { config: link('/api/config/submissionforms/one') } },
                { id: 'two', header: 'submit.progressbar.describe.steptwo', mandatory: false, sectionType: 'submission-form', _links: { config: link('/api/config/submissionforms/two') } },
                { id: 'upload', header: 'submit.progressbar.upload', mandatory: true, sectionType: 'upload', _links: { config: link('/api/config/submissionuploads/upload') } },
              ],
            },
          },
        },
      },
    },
  };
}

let dspace;
let site;
let items;
let createFails;
before(async () => {
  grobid = await fakeGrobid();
  dspace = await fakeDSpace();
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['en', 'pl'],
    colorScheme: 'light', cache: { max: 100, ttlMs: 60000, staleMs: 60000 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false,
    grobid: { url: grobid.url, timeoutMs: 400, startupCheck: false, maxBytes: 64 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/info/index.mjs', '../plugins/auth/index.mjs',
    '../plugins/admin-menu/index.mjs', '../plugins/account/index.mjs', '../plugins/mydspace/index.mjs', '../plugins/workflow/index.mjs',
    '../plugins/submission/index.mjs',
    '../contrib/plugins/iplweb-grobid/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { app, server, base: `http://127.0.0.1:${server.address().port}` };

  for (const id of [7, 8]) {
    dspace.on(`GET /api/submission/workspaceitems/${id}`, () => ({ json: items[id] }));
    dspace.on(`PATCH /api/submission/workspaceitems/${id}`, () => ({ json: items[id] }));
    dspace.on(`POST /api/submission/workspaceitems/${id}`, () => ({ status: 201, json: items[id] }));
  }
  dspace.on('POST /api/submission/workspaceitems', () => (createFails ? { status: 422, json: { message: 'no' } } : { status: 201, json: items[8] }));
  dspace.on('GET /api/config/submissionforms/one', () => ({ json: FORM_ONE }));
  dspace.on('GET /api/config/submissionforms/two', () => ({ json: FORM_TWO }));
  dspace.on('GET /api/config/submissionuploads/upload', () => ({ json: { required: false, accessConditionOptions: [], _embedded: { metadata: { rows: [] } } } }));
  for (const [name, values] of [['common_types', ['Article', 'Book']], ['common_iso_languages', LANGUAGES.map((l) => l.value)]]) {
    dspace.on(`GET /api/submission/vocabularies/${name}`, () => ({ json: { name, hierarchical: false } }));
    dspace.on(`GET /api/submission/vocabularies/${name}/entries`, () => ({
      json: { _embedded: { entries: values.map((v) => ({ display: v, value: v, authority: null })) }, page: { totalElements: values.length } },
    }));
  }
  dspace.on('GET /api/discover/search', () => ({ json: { sortOptions: [{ name: 'lastModified', sortOrder: 'desc' }], filters: [] } }));
  dspace.on('GET /api/discover/search/objects', () => ({
    json: { _embedded: { searchResult: { _embedded: { objects: [] }, page: { number: 0, size: 10, totalElements: 0, totalPages: 0 } }, facets: [] } },
  }));
  dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({ json: { uuid: COLLECTION, name: 'Articles', type: 'collection' } }));
  dspace.on('GET /api/core/collections/search/findSubmitAuthorized', () => ({
    json: { _embedded: { collections: [{ uuid: COLLECTION, name: 'Articles', _embedded: { parentCommunity: { name: 'Science' } } }] }, page: { number: 0, totalPages: 1, totalElements: 1 } },
  }));
});
after(async () => {
  site.server.close();
  await dspace.close();
  await grobid.close();
});
beforeEach(() => {
  items = {
    7: submission(7, { one: { 'dc.title': [{ value: 'My own title', language: null, authority: null, confidence: -1, place: 0 }] }, upload: { files: [] } }),
    8: submission(8, { one: {}, upload: { files: [] } }),
  };
  createFails = false;
  grobid.state.mode = 'ok';
  grobid.state.requests.length = 0;
  dspace.state.person = structuredClone(ANN);
  dspace.state.requests.length = 0;
  clearConfigCache();
});

async function login() {
  const r = await fetch(`${site.base}/login`, {
    method: 'POST', redirect: 'manual', headers: { Origin: site.base },
    body: new URLSearchParams({ email: ANN.email, password: PASSWORD, next: '/' }),
  });
  return r.headers.get('set-cookie').split(';')[0];
}

const get = (path, cookie) => fetch(`${site.base}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
const tokenOf = (page) => /name="_token" value="([^"]+)"/.exec(page)?.[1];
const requests = (method, path) => dspace.state.requests.filter((r) => r.method === method && r.path === path);
const unescape = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

async function postPdf(cookie, path, { data = PDF, name = 'paper.pdf', fields = {} } = {}) {
  const page = await (await get(path, cookie)).text();
  const body = new FormData();
  body.append('_token', tokenOf(page));
  for (const [k, v] of Object.entries(fields)) {
    body.append(k, v);
  }
  body.append('file', new Blob([data], { type: 'application/pdf' }), name);
  return fetch(`${site.base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body });
}

/** The flash messages shown on the next page. */
async function flashes(cookie) {
  const page = await (await get('/submit/pdf', cookie)).text();
  return [...page.matchAll(/<p class="flash flash-(\w+)" role="status">([\s\S]*?)<\/p>/g)].map((m) => `${m[1]}: ${unescape(m[2])}`);
}

test('new submission from a PDF: login, collection, then the form', async () => {
  assert.match((await get('/submit/pdf')).headers.get('location'), /^\/login/);
  const cookie = await login();
  const mydspace = await (await get('/mydspace?configuration=workspace', cookie)).text();
  assert.match(mydspace, /<div class="mds-new">[\s\S]*href="\/submit\/pdf"[\s\S]*New submission from a PDF[\s\S]*<\/div>/);
  const chooser = await (await get('/submit/pdf', cookie)).text();
  assert.match(chooser, new RegExp(`href="/submit/pdf\\?collection=${COLLECTION}"`));
  assert.match(chooser, /Science/);
  const form = await (await get(`/submit/pdf?collection=${COLLECTION}`, cookie)).text();
  assert.match(form, /enctype="multipart\/form-data"/);
  assert.match(form, /type="file"[^>]*name="file"|name="file"[^>]*type="file"/);
  assert.match(form, /name="anyway"[^>]*checked|checked[^>]*name="anyway"/);
  assert.match(form, /Articles/);
  assert.equal((await get('/submit/pdf?collection=nope', cookie)).status, 404);
});

test('new submission from a PDF: created, file uploaded, form sections patched', async () => {
  const cookie = await login();
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`, { fields: { anyway: '1' } });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/workspaceitems/8/edit?new=1');
  // Angular's createSubmission
  const [create] = requests('POST', '/api/submission/workspaceitems');
  assert.equal(create.query.get('owningCollection'), COLLECTION);
  assert.equal(create.query.get('embed'), 'item,sections,collection');
  // the upload section's uploader
  const [upload] = requests('POST', '/api/submission/workspaceitems/8');
  assert.match(upload.headers['content-type'], /^multipart\/form-data/);
  assert.match(upload.text, /name="file"; filename="paper\.pdf"\r\nContent-Type: application\/pdf/);
  assert.ok(upload.body.includes(PDF));
  // one PATCH with the fields of the form
  const [patch] = requests('PATCH', '/api/submission/workspaceitems/8');
  const ops = JSON.parse(patch.text);
  assert.deepEqual(ops.map((o) => `${o.op} ${o.path}`).sort(), [
    'add /sections/one/dc.contributor.author',
    'add /sections/one/dc.date.issued',
    'add /sections/one/dc.identifier.issn',
    'add /sections/one/dc.identifier.uri',
    'add /sections/one/dc.language.iso',
    'add /sections/one/dc.publisher',
    'add /sections/one/dc.relation.ispartofseries',
    'add /sections/one/dc.title',
    'add /sections/two/dc.description.abstract',
    'add /sections/two/dc.subject',
  ]);
  // GROBID got the bytes, not the name
  assert.equal(grobid.state.requests.length, 1);
  assert.doesNotMatch(grobid.state.requests[0].body.toString('latin1'), /paper\.pdf/);
  const shown = await flashes(cookie);
  assert.ok(shown.some((f) => /^success: Upload successful: paper\.pdf/.test(f)), shown.join('\n'));
  assert.ok(shown.some((f) => f === 'success: Read from the PDF and filled in: Title, Author (3), Date of Issue, Identifiers: URI, Identifiers: ISSN (2), Series/Report No., Publisher, Abstract, Subject Keywords (3), Language.'), shown.join('\n'));
  assert.ok(shown.some((f) => f.startsWith('info: Not in this collection\'s form, so not filled: Volume (17), Issue (2), First page (101), Last page (115)')), shown.join('\n'));
});

test('new submission from a PDF: not a PDF, nothing created', async () => {
  const cookie = await login();
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`, { data: Buffer.from('<html>hello</html>'), name: 'x.pdf', fields: { anyway: '1' } });
  assert.equal(r.status, 422);
  assert.match(await r.text(), /This file is not a PDF/);
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, 0);
  assert.equal(grobid.state.requests.length, 0);
});

test('new submission from a PDF: over the size limit', async () => {
  const cookie = await login();
  const big = Buffer.concat([PDF, Buffer.alloc(70 * 1024, 32)]);
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`, { data: big, fields: { anyway: '1' } });
  assert.equal(r.status, 413);
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, 0);
});

test('new submission from a PDF: GROBID busy, created with the file only', async () => {
  const cookie = await login();
  grobid.state.mode = 'busy';
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`, { fields: { anyway: '1' } });
  assert.equal(r.headers.get('location'), '/workspaceitems/8/edit?new=1');
  assert.equal(requests('POST', '/api/submission/workspaceitems/8').length, 1);
  assert.equal(requests('PATCH', '/api/submission/workspaceitems/8').length, 0);
  const shown = await flashes(cookie);
  assert.ok(shown.includes('warning: The PDF reading service (GROBID) is busy. Try again in a moment.'), shown.join('\n'));
  assert.ok(shown.includes('info: The submission was created with the file; fill in the form yourself.'));
});

test('new submission from a PDF: GROBID times out, without "anyway" nothing is created', async () => {
  const cookie = await login();
  grobid.state.mode = 'slow';
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`);
  assert.equal(r.status, 422);
  const page = await r.text();
  assert.match(page, /did not answer in time/);
  assert.match(page, /choose the file again/);
  assert.doesNotMatch(page, /name="anyway"[^>]*checked/);
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, 0);
});

test('new submission from a PDF: DSpace refuses the workspace item', async () => {
  const cookie = await login();
  createFails = true;
  const r = await postPdf(cookie, `/submit/pdf?collection=${COLLECTION}`, { fields: { anyway: '1' } });
  assert.equal(r.status, 303);
  assert.equal(requests('POST', '/api/submission/workspaceitems/8').length, 0);
  assert.ok((await flashes(cookie)).some((f) => f.startsWith('error: ')));
});

test('fill from PDF: the button saves the form first, then only empty fields are filled', async () => {
  const cookie = await login();
  const edit = await (await get('/workspaceitems/7/edit', cookie)).text();
  assert.match(edit, /name="_action" value="open:pdf"/);
  const body = new FormData();
  body.append('_token', tokenOf(edit));
  body.append('_action', 'open:pdf');
  const open = await fetch(`${site.base}/workspaceitems/7/edit`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body });
  assert.equal(open.headers.get('location'), '/workspaceitems/7/edit/pdf');
  const bad = new FormData();
  bad.append('_token', tokenOf(edit));
  bad.append('_action', 'open:../../x');
  assert.equal((await fetch(`${site.base}/workspaceitems/7/edit`, { method: 'POST', redirect: 'manual', headers: { Origin: site.base, Cookie: cookie }, body: bad })).status, 400);

  const page = await (await get('/workspaceitems/7/edit/pdf', cookie)).text();
  assert.match(page, /name="addfile"[^>]*checked|checked[^>]*name="addfile"/);
  dspace.state.requests.length = 0;
  const r = await postPdf(cookie, '/workspaceitems/7/edit/pdf', { fields: { addfile: '1' } });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/workspaceitems/7/edit');
  assert.equal(requests('POST', '/api/submission/workspaceitems').length, 0, 'no new submission');
  assert.equal(requests('POST', '/api/submission/workspaceitems/7').length, 1);
  const ops = JSON.parse(requests('PATCH', '/api/submission/workspaceitems/7')[0].text);
  assert.ok(!ops.some((o) => o.path === '/sections/one/dc.title'), 'the title the user typed stays');
  assert.ok(ops.some((o) => o.path === '/sections/one/dc.contributor.author'));
  const shown = await flashes(cookie);
  assert.ok(shown.includes('info: Already filled, left as they were: Title.'), shown.join('\n'));
});

test('fill from PDF: without the file, and GROBID down', async () => {
  const cookie = await login();
  const r = await postPdf(cookie, '/workspaceitems/7/edit/pdf');
  assert.equal(r.status, 303);
  assert.equal(requests('POST', '/api/submission/workspaceitems/7').length, 0, 'the file was not added');
  grobid.state.mode = 'empty';
  const empty = await postPdf(cookie, '/workspaceitems/7/edit/pdf', { fields: { addfile: '1' } });
  assert.equal(empty.status, 422);
  assert.match(await empty.text(), /No title, authors or DOI were found/);
  grobid.state.mode = 'error';
  const failed = await postPdf(cookie, '/workspaceitems/7/edit/pdf', { fields: { addfile: '1' } });
  assert.equal(failed.status, 422);
  assert.match(await failed.text(), /could not read this file/);
  assert.equal(requests('PATCH', '/api/submission/workspaceitems/7').length, 1, 'only the first post patched');
});

test('without GROBID_URL the plugin adds nothing', async () => {
  const app = createApp({ rest: dspace.rest, languages: ['en'], grobid: { url: '', startupCheck: false } });
  await app.use(new URL('../contrib/plugins/iplweb-grobid/index.mjs', import.meta.url).href);
  assert.equal(app.match('/submit/pdf'), null);
  assert.equal(app.hasSlot('mydspace.new-submission'), false);
});
