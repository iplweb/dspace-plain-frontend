// XSS with poisoned data, without a DSpace: the detector itself (test/helpers/xss.mjs),
// the poisoning of REST answers (test/helpers/poison-proxy.mjs), and reflected
// XSS: the whole default site against the fake DSpace, with payloads in the
// address, in every GET form's fields and in the headers it shows back.
// Stored XSS against real data: test/xss-live.test.mjs.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import config from '../plain.config.mjs';
import { createServer, safeNext } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { fakeDSpace } from './helpers/fake-dspace.mjs';
import { poisonJson } from './helpers/poison-proxy.mjs';
import { crawl, links, statusCounts } from './helpers/xss-crawl.mjs';
import { decodeEntities, findXss, payload, Registry, urlPayload } from './helpers/xss.mjs';

const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const kinds = (h) => findXss(h).map((f) => `${f.kind}:${f.n}`).sort();

describe('detector', () => {
  it('escaped payloads are text, in content and in every attribute', () => {
    const p = escapeText(payload(7, 'Title'));
    assert.deepEqual(findXss(`<h1>${p}</h1><a href="/items/1" title="${p}">${p}</a><input value='${p}'><img alt=${p.replaceAll(' ', '&#32;')}>`), []);
    assert.deepEqual(findXss(`<textarea>${p}</textarea><title>${p}</title><script type="application/ld+json">{"name":"${p}"}</script>`), []);
    assert.deepEqual(findXss(`<a href="/search?query=${encodeURIComponent(payload(7))}">x</a>`), []);
  });
  it('raw payload in content: elements and handlers', () => {
    assert.deepEqual(kinds(`<h1>${payload(3)}</h1>`), ['element:3', 'element:3', 'handler:3', 'handler:3', 'url:3']);
  });
  it('breaking out of attributes', () => {
    assert.ok(kinds(`<input value="${payload(4)}">`).includes('element:4'), 'double quotes');
    assert.ok(kinds(`<input value='${payload(4)}'>`).includes('element:4'), 'single quotes');
    assert.ok(kinds(`<input value=${payload(4)}>`).includes('handler:4'), 'unquoted: onmouseover');
    // quotes escaped but the attribute unquoted: the space still starts a new attribute
    assert.ok(kinds(`<input value=${escapeText(payload(4))}>`).includes('handler:4'));
  });
  it('breaking out of raw-text elements and comments, but not inside them', () => {
    for (const tag of ['script', 'style', 'textarea', 'title', 'noscript']) {
      assert.ok(kinds(`<${tag}>${payload(5)}</${tag}>`).includes('element:5'), tag);
    }
    assert.ok(kinds(`<!-- ${payload(5)} -->`).includes('element:5'));
    assert.deepEqual(kinds('<textarea><xss-9></xss-9><img src=x onerror=xss(9)></textarea>'), []);
  });
  it('payload inside an executable script needs a look; JSON data scripts do not', () => {
    assert.deepEqual(findXss('<script>var t = "xss(6)";</script>').map((f) => [f.kind, f.severity]), [['script', 'review']]);
    assert.deepEqual(findXss('<script type="application/json">{"t":"xss(6)"}</script>'), []);
  });
  it('dangerous addresses, also obfuscated', () => {
    assert.deepEqual(kinds(`<a href="${urlPayload(8)}">x</a>`), ['url:8']);
    assert.deepEqual(kinds('<a href=" jav&#x09;ascript&colon;xss(8)">x</a>'), ['url:8']);
    assert.deepEqual(kinds('<iframe src="JAVASCRIPT:xss(8)"></iframe>'), ['url:8']);
    assert.deepEqual(kinds('<form action="data:text/html,xss(8)"></form>'), ['url:8']);
    assert.deepEqual(kinds('<meta http-equiv="refresh" content="0;url=javascript:xss(8)">'), ['url:8']);
    assert.deepEqual(kinds('<a href="https://x.org/?q=javascript:xss(8)">x</a>'), []);
  });
  it('entities in attribute values', () => {
    assert.equal(decodeEntities('a&quot;b&#39;c&#x3c;&lt;&amp;lt;'), 'a"b\'c<<&lt;');
  });
});

describe('crawler: what it follows and how it fills in forms', () => {
  it('links in any quoting, link rel=next, area, iframe', () => {
    const { hrefs } = links(`<a href="/a">x</a><a href='/b'>x</a><a href=/c>x</a><a class=x href = "/d?x=1&amp;y=2">x</a>
<link rel="next" href="/e"><link rel="stylesheet" href="/f.css"><area href="/g"><iframe src="/h"></iframe>`);
    assert.deepEqual(hrefs, ['/a', '/b', '/c', '/d?x=1&y=2', '/e', '/g', '/h']);
  });
  it('GET forms with the values the page gives; POST forms are left alone', () => {
    const { forms } = links(`<form action=/search><input type=hidden name=configuration value=person>
<input name='query' value="a b"><select name="sort"><option value="x">X</option><option value="y" selected>Y</option></select>
<input type="checkbox" name="exact"><input type="checkbox" name="own" checked><textarea name="note">hi</textarea>
<button name="go">Go</button><input type="submit" name="s"></form>
<form method="post" action="/login"><input name="email"></form><form method=get><input name=q></form>`);
    assert.deepEqual(forms.map((f) => [f.action, Object.fromEntries(f.fields)]), [
      ['/search', { configuration: 'person', query: 'a b', sort: 'y', exact: null, own: 'on', note: 'hi' }],
      ['', { q: '' }],
    ]);
  });
});

describe('poisoning REST answers', () => {
  it('poisons data, keeps identifiers, links, types, dates and fixed names', () => {
    const registry = new Registry();
    const item = {
      uuid: '22222222-2222-2222-2222-222222222222', name: 'A title', handle: '1/2', type: 'item',
      metadata: {
        'dc.title': [{ value: 'A title' }], 'dc.date.issued': [{ value: '2020-01-02' }],
        'dspace.entity.type': [{ value: 'Publication' }], 'dc.identifier.uri': [{ value: 'https://hdl.handle.net/1/2' }],
        'dc.contributor.author': [{ value: 'Lee, Ann', authority: 'virtual::12' }],
      },
      _links: { self: { href: 'http://up/server/api/core/items/2' } },
      _embedded: { bundles: { _embedded: { bundles: [{
        name: 'ORIGINAL', type: 'bundle',
        _embedded: { bitstreams: { _embedded: { bitstreams: [{ name: 'a.pdf', type: 'bitstream', description: 'Full text' }] } } },
      }] } } },
    };
    poisonJson(item, registry, 'GET /api/core/items/:id', (s) => s.replace('http://up/server', 'http://proxy/server'));
    assert.match(item.name, /^A title X\d+ /);
    assert.match(item.metadata['dc.title'][0].value, /<xss-\d+>/);
    assert.match(item.metadata['dc.contributor.author'][0].value, /<xss-\d+>/);
    assert.equal(item.metadata['dc.contributor.author'][0].authority, 'virtual::12');
    assert.match(item.metadata['dc.identifier.uri'][0].value, /^javascript:xss\(\d+\)/);
    assert.equal(item.metadata['dc.date.issued'][0].value, '2020-01-02');
    assert.equal(item.metadata['dspace.entity.type'][0].value, 'Publication');
    assert.equal(item.uuid, '22222222-2222-2222-2222-222222222222');
    assert.equal(item._links.self.href, 'http://proxy/server/api/core/items/2');
    const bundle = item._embedded.bundles._embedded.bundles[0];
    assert.equal(bundle.name, 'ORIGINAL');
    assert.match(bundle._embedded.bitstreams._embedded.bitstreams[0].name, /<xss-\d+>/);
    assert.match(bundle._embedded.bitstreams._embedded.bitstreams[0].description, /<xss-\d+>/);
    const n = Number(/xss\((\d+)\)/.exec(item.metadata['dc.contributor.author'][0].value)[1]);
    assert.deepEqual(registry.get(n), { n, where: 'GET /api/core/items/:id item metadata dc.contributor.author', original: 'Lee, Ann', url: false });
  });
  it('search highlights, facet and browse values', () => {
    const registry = new Registry();
    const body = {
      hitHighlights: { 'dc.title': ['a <em>b</em>'] },
      _embedded: { values: [{ label: 'Lee', count: 3, type: 'discover', authorityKey: 'x' }], entries: [{ value: 'Lee', type: 'browseEntry', count: 1 }] },
    };
    poisonJson(body, registry, 'GET /x');
    assert.match(body.hitHighlights['dc.title'][0], /<xss-\d+>/);
    assert.match(body._embedded.values[0].label, /<xss-\d+>/);
    assert.equal(body._embedded.values[0].authorityKey, 'x');
    assert.match(body._embedded.entries[0].value, /<xss-\d+>/);
  });
});

// --- reflected: the whole default site against the fake DSpace ---

let dspace;
let server;
let base;

before(async () => {
  dspace = await fakeDSpace();
  const app = await buildApp({ ...config, rest: dspace.rest, publicRest: dspace.rest, cache: { max: 0 }, port: 0, host: '127.0.0.1' });
  server = createServer(app).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await dspace?.close();
});

const P = (n) => encodeURIComponent(payload(n));
const xssOnly = (pages) => pages.flatMap((p) => p.findings.filter((f) => f.severity === 'xss').map((f) => ({ url: p.url, ...f })));

describe('reflected XSS (fake DSpace)', () => {
  it('payloads in the address: paths and the usual parameters', async (t) => {
    const seeds = [
      `/search?query=${P(1)}`, `/search?query=x&scope=${P(2)}&sort=${P(3)}&page=${P(4)}&view=${P(5)}&f.author=${P(6)},equals`,
      `/search/${P(7)}`, `/browse/${P(8)}`, `/browse/title?startsWith=${P(9)}&value=${P(10)}&bbm.page=${P(11)}`,
      `/items/${P(12)}`, `/entities/${P(13)}/${P(14)}`, `/communities/${P(15)}`, `/collections/${P(16)}`,
      `/handle/${P(17)}/${P(18)}`, `/login?next=${P(19)}`, `/login?next=${encodeURIComponent('javascript:xss(20)')}`,
      `/${P(21)}`, `/info/${P(22)}`, `/statistics/items/${P(23)}`, `/error?status=${P(24)}&message=${P(25)}`,
      `/home?${P(26)}=${P(27)}`, `/news/${P(28)}`, `/bitstreams/${P(29)}/edit`, `/select/${P(30)}`,
      `/request-a-copy/${P(31)}`, `/email-confirmation?token=${P(32)}`, `/review-account/${P(33)}`,
      '/', '/home', '/search', '/community-list', '/login', '/forgot', '/register', '/info/feedback',
    ];
    const { pages } = await crawl({ base, seeds, maxPages: 400, perPattern: 4 });
    const found = xssOnly(pages);
    const statuses = statusCounts(pages);
    t.diagnostic(`${pages.length} pages (${statuses}), ${pages.filter((p) => / \[reflected\]|%3Cxss/.test(p.url) || /xss/.test(p.url)).length} with payloads`);
    assert.ok(pages.length >= seeds.length, `${pages.length} pages`);
    assert.deepEqual(found, [], JSON.stringify(found, null, 2));
  });
  it('payloads in headers the site may show back (Referer, Accept-Language, Host)', async () => {
    const pages = [];
    for (const [name, value] of [['Referer', `${base}/x?${P(40)}`], ['Accept-Language', payload(41)], ['X-Forwarded-Host', payload(42)]]) {
      const response = await fetch(`${base}/search?query=x`, { headers: { [name]: value.replace(/[^\x20-\x7e]/g, '') } });
      pages.push({ url: `/search [${name}]`, findings: findXss(await response.text()) });
    }
    assert.deepEqual(xssOnly(pages), []);
  });
});

// --- stored: poisoned objects from the fake DSpace (a few pages, always run; the
// live test covers far more pages and kinds of data) ---

const ITEM = '22222222-2222-2222-2222-222222222222';
const COMMUNITY = '33333333-3333-3333-3333-333333333333';
const COLLECTION = '44444444-4444-4444-4444-444444444444';
const md = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value, place) => ({ value, place }))]));
const TEXT_FIELDS = {
  'dc.title': 'A title', 'dc.title.alternative': 'Other title', 'dc.contributor.author': ['Lee, Ann', 'Kowalski, Jan'],
  'dc.contributor.editor': 'Smith, Bo', 'dc.subject': ['economics', 'law'], 'dc.description.abstract': 'An abstract',
  'dc.description': 'A description', 'dc.publisher': 'A publisher', 'dc.type': 'Article', 'dc.language.iso': 'en',
  'dc.relation.ispartof': 'A journal', 'dc.relation.ispartofseries': 'A series', 'dc.rights': 'CC BY',
  'dc.identifier.citation': 'A citation', 'dc.identifier.isbn': '978-3-16', 'dc.identifier.issn': '1234-5678',
  'dc.identifier.doi': '10.1234/abc', 'dc.identifier.uri': 'https://hdl.handle.net/11089/42',
  'dc.rights.uri': 'https://creativecommons.org/licenses/by/4.0/', 'dc.description.sponsorship': 'A grant',
  'dc.description.tableofcontents': 'News', 'dc.description.provenance': 'Made', 'dc.date.issued': '2020-01-02',
  'dc.contributor.other': 'Other', 'dc.creator': 'Creator', 'dc.identifier': 'ID-1', 'dc.relation.hasversion': 'v2',
  'coar.notify.endorsedBy': 'Endorser', 'datacite.relation.isReferencedBy': 'Ref', 'datacite.relation.isReviewedBy': 'Review',
  'datacite.relation.isSupplementedBy': 'Supplement', 'oaire.citation.issue': '3', 'oaire.citation.volume': '12',
  'creativework.editor': 'Editor', 'creativework.keywords': 'kw', 'creativework.publisher': 'Pub', 'creativeworkseries.issn': '1234-5678',
  'person.email': 'ann@example.org', 'person.familyName': 'Lee', 'person.givenName': 'Ann', 'person.identifier.orcid': '0000-0001-2345-6789',
  'person.jobTitle': 'Professor', 'organization.legalName': 'Uni', 'organization.address.addressCountry': 'PL',
  'organization.address.addressLocality': 'Lodz', 'organization.identifier.ror': 'https://ror.org/01', 'project.identifier.funder': 'NCN',
  'project.identifier.status': 'active', 'project.investigator': 'Lee, Ann', 'publicationissue.issueNumber': '4',
  'publicationvolume.volumeNumber': '7',
};
// the same fields, every value an address: any field that becomes a link gets a javascript: one
const URL_FIELDS = Object.fromEntries(Object.keys(TEXT_FIELDS).filter((k) => !k.startsWith('dc.date.'))
  .map((k) => [k, `https://example.org/${k}`]));
const ENTITIES = { person: '55555555-5555-5555-5555-555555555555', orgunit: '66666666-6666-6666-6666-666666666666', project: '77777777-7777-7777-7777-777777777777', publication: '88888888-8888-8888-8888-888888888888' };
const URL_ITEM = '99999999-9999-9999-9999-999999999999';

describe('stored XSS (fake DSpace)', () => {
  let registry;
  before(() => {
    registry = new Registry();
    const poisoned = (where, body) => poisonJson(structuredClone(body), registry, where);
    dspace.on(`GET /api/core/items/${ITEM}`, () => ({
      json: poisoned('item', { uuid: ITEM, type: 'item', name: 'A title', handle: '11089/42', inArchive: true, metadata: md(TEXT_FIELDS) }),
    }));
    dspace.on(`GET /api/core/items/${URL_ITEM}`, () => ({
      json: poisoned('item (addresses)', { uuid: URL_ITEM, type: 'item', name: 'A title', handle: '11089/43', inArchive: true, metadata: md(URL_FIELDS) }),
    }));
    for (const [type, uuid] of Object.entries(ENTITIES)) {
      const name = type[0].toUpperCase() + type.slice(1).replace('unit', 'Unit');
      for (const [suffix, fields] of [['', TEXT_FIELDS], ['/urls', URL_FIELDS]]) {
        const id = suffix ? uuid.replace(/^.{8}/, 'aaaaaaaa') : uuid;
        dspace.on(`GET /api/core/items/${id}`, () => ({
          json: poisoned(`${type}${suffix}`, {
            uuid: id, type: 'item', name: 'An entity', handle: `11089/${type}`, inArchive: true, entityType: name,
            metadata: md({ ...fields, 'dspace.entity.type': name }),
          }),
        }));
      }
    }
    dspace.on(`GET /api/core/communities/${COMMUNITY}`, () => ({
      json: poisoned('community', { uuid: COMMUNITY, type: 'community', name: 'Faculty', handle: '11089/1', metadata: md({ ...TEXT_FIELDS, 'dc.identifier.uri': 'https://hdl.handle.net/11089/1' }) }),
    }));
    dspace.on(`GET /api/core/collections/${COLLECTION}`, () => ({
      json: poisoned('collection', { uuid: COLLECTION, type: 'collection', name: 'Theses', handle: '11089/2', metadata: md({ ...TEXT_FIELDS, 'dc.identifier.uri': 'https://hdl.handle.net/11089/2' }) }),
    }));
  });

  const entityPages = Object.entries(ENTITIES).flatMap(([type, uuid]) => [`/entities/${type}/${uuid}`, `/entities/${type}/${uuid}/full`,
    `/entities/${type}/${uuid.replace(/^.{8}/, 'aaaaaaaa')}`]);
  for (const path of [`/items/${ITEM}`, `/items/${ITEM}/full`, `/items/${URL_ITEM}`, `/items/${URL_ITEM}/full`, ...entityPages, `/communities/${COMMUNITY}`, `/collections/${COLLECTION}`,
    `/communities/${COMMUNITY}/subcoms-cols`, `/collections/${COLLECTION}/browse/title`]) {
    it(path, async () => {
      const response = await fetch(base + path, { headers: { 'Accept-Language': 'en' } });
      const text = await response.text();
      assert.equal(response.status, 200, `${path}: ${response.status}`);
      assert.match(text, /&lt;xss-\d+&gt;|javascript:xss/, 'the poisoned data is on the page');
      const found = findXss(text).filter((f) => f.severity === 'xss').map((f) => `${f.kind} ${registry.get(f.n)?.where}: ${f.detail}`);
      assert.deepEqual(found, []);
    });
  }
});

describe('redirects stay on this site; e-mailing forms only from this site', () => {
  it('safeNext: backslashes and control characters (browsers read "/\\host" and "/\\t/host" as "//host")', () => {
    for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/a\\b', 'https://evil.example', '', undefined]) {
      assert.equal(safeNext(bad), '/', JSON.stringify(bad));
    }
    assert.equal(safeNext('/items/1?x=2&next=/a'), '/items/1?x=2&next=/a');
  });
  for (const path of ['/_plain/lang?l=en&next=', '/_plain/nojs?next=']) {
    it(`${path.split('?')[0]}: no redirect to another site`, async () => {
      for (const next of ['/\\evil.example', '/%09/evil.example', '//evil.example', 'https://evil.example']) {
        const response = await fetch(`${base}${path}${next}`, { redirect: 'manual' });
        assert.equal(response.status, 303);
        assert.equal(response.headers.get('location'), '/', next);
      }
      const ok = await fetch(`${base}${path}${encodeURIComponent('/search?query=a')}`, { redirect: 'manual' });
      assert.equal(ok.headers.get('location'), '/search?query=a');
    });
  }
  for (const path of ['/_plain/request-a-copy', '/_plain/feedback']) {
    it(`${path}: a post from another site is refused`, async () => {
      const response = await fetch(`${base}${path}`, {
        method: 'POST', redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
        body: new URLSearchParams({ name: 'x', email: 'x@example.org', message: 'spam', item: ITEM }),
      });
      await response.arrayBuffer();
      assert.equal(response.status, 403);
      const requests = dspace.state.requests.filter((r) => r.method === 'POST' && /itemrequests|feedbacks/.test(r.path));
      assert.deepEqual(requests, []);
    });
  }
});
