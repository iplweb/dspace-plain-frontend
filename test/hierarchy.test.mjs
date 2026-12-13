// Values of hierarchical vocabularies and the simple item page's identifiers,
// against the portal demo's fake DSpace (test/e2e/portal-demo.mjs).
//
// DSpace stores a discipline chosen from a hierarchical vocabulary with its
// path, "Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa".
// Pages show the last segment ("inżynieria bezpieczeństwa") with the whole
// path as the tooltip; links and filters keep the stored value, so searching
// finds the items. The item page: the DOI and the record in BPP in the wide
// column, long links breaking only after "/" and ".", the cover as wide as
// the narrow column.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { hierarchyLeaf, hierarchyPath, hierarchySegments } from '../src/core/hierarchy.mjs';
import { createServer } from '../src/core/server.mjs';
import { hierarchyLabel } from '../src/layout/util.mjs';
import { itemToCsl } from '../contrib/plugins/iplweb-citation/model.mjs';
import { subjectResult } from '../contrib/plugins/iplweb-quick-search/model.mjs';
import { ITEMS, SUBJECTS, portalDemo } from './e2e/portal-demo.mjs';

const FULL = SUBJECTS[0][0];
const LEAF = 'inżynieria bezpieczeństwa';
const PATH = 'Dziedzina nauk inżynieryjno-technicznych › inżynieria bezpieczeństwa';
const ITEM = ITEMS[0].uuid;

let dspace;
let site;

before(async () => {
  dspace = await portalDemo(0);
  // the subject facet with whole stored values (a vocabulary indexed without skipFirstNodeLevel)
  dspace.on('GET /api/discover/facets/subject', () => ({
    json: {
      name: 'subject', facetType: 'text',
      _embedded: {
        values: SUBJECTS.map(([label, count]) => {
          const search = new URL(`${dspace.rest}/api/discover/search/objects`);
          search.searchParams.append('f.subject', `${label},equals`);
          return { label, count, type: 'discover', _links: { search: { href: search.href } } };
        }),
      },
    },
  }));
  const config = {
    port: 0, host: '127.0.0.1', rest: dspace.rest, publicRest: dspace.rest, siteName: 'T', languages: ['pl', 'en'],
    colorScheme: 'light', cache: { max: 0 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    limits: { formBytes: 1024 * 1024, fileBytes: 10 * 1024 * 1024 },
  };
  const app = createApp(config);
  for (const p of ['../src/layout/index.mjs', '../plugins/chrome/index.mjs', '../plugins/search/index.mjs',
    '../plugins/browse/index.mjs', '../plugins/item/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  site = { server, base: `http://127.0.0.1:${server.address().port}` };
});
after(async () => {
  site.server.close();
  await dspace.close();
});

const get = async (path, lang = 'pl') => {
  const res = await fetch(`${site.base}${path}`, { headers: { 'Accept-Language': lang } });
  assert.equal(res.status, 200, path);
  return res.text();
};
const unescape = (s) => s.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
const tip = `<span class="hierarchy" title="${PATH}">${LEAF}</span>`;

test('a hierarchical value: its segments, last segment and path; other values stay as they are', () => {
  assert.deepEqual(hierarchySegments(FULL), ['Dziedzina nauk inżynieryjno-technicznych', LEAF]);
  assert.equal(hierarchyLeaf(FULL), LEAF);
  assert.equal(hierarchyPath(FULL), PATH);
  assert.equal(hierarchyLeaf('A::B::C'), 'C');
  for (const other of ['ochrona przeciwpożarowa', 'C++ :: templates', 'fe80::1', '2001:db8::1', '::lead', 'trail::',
    'a:::b', 'line\none::two', '10::20', '', null]) {
    assert.equal(hierarchySegments(other), null, String(other));
    assert.equal(hierarchyLeaf(other), String(other ?? ''));
  }
  assert.equal(String(hierarchyLabel(FULL)), tip);
  assert.equal(String(hierarchyLabel('<b>')), '&lt;b&gt;');
  assert.equal(String(hierarchyLabel('X::<i>')), '<span class="hierarchy" title="X › &lt;i&gt;">&lt;i&gt;</span>');
});

test('item page: keywords show the discipline, link with the stored value', async () => {
  const page = await get(`/items/${ITEM}`);
  const link = `<a href="/search?f.subject=${encodeURIComponent(FULL)},equals">${tip}</a>`;
  assert.ok(unescape(page).includes(unescape(link)), 'keyword link');
  // a plain keyword is untouched
  assert.ok(page.includes('>ewakuacja</a>'));
  // no raw path in the visible text
  const body = page.slice(page.indexOf('<body'));
  const main = body.slice(body.indexOf('<main'), body.indexOf('</main>'));
  assert.ok(!main.replace(/<[^>]*>/g, '').includes('::'));
});

test('item page: citation_keywords carries the disciplines, not their paths', async () => {
  const page = await get(`/items/${ITEM}`);
  assert.match(page, /<meta name="citation_keywords" content="inżynieria bezpieczeństwa; nauki o bezpieczeństwie; ewakuacja">/);
});

test('full record: the stored value under the discipline\'s tooltip', async () => {
  const page = await get(`/items/${ITEM}/full`);
  assert.ok(page.includes(`<td class="field-name">dc.subject</td><td>${tip}</td>`));
});

test('search: the subject facet and the applied filter show the discipline, filter by the stored value', async () => {
  const page = unescape(await get(`/search?f.subject=${encodeURIComponent(`${FULL},equals`)}`));
  // the facet value (applied: its link takes the filter off; the next one adds its own stored value)
  assert.match(page, new RegExp(`<li class="selected"><a href="/search"[^>]*>☑ ${tip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</a>`));
  const other = SUBJECTS[1][0];
  assert.ok(page.includes(`f.subject=${encodeURIComponent(other).replace(/%20/g, '+')}%2Cequals`)
    || page.includes(`f.subject=${new URLSearchParams({ x: other }).toString().slice(2)}%2Cequals`), 'filter link keeps the stored value');
  // the chip of the applied filter
  assert.match(page, /class="chip"[^>]*>[^<]*: <span class="hierarchy" title="Dziedzina nauk inżynieryjno-technicznych › inżynieria bezpieczeństwa">inżynieria bezpieczeństwa<\/span> ✕/);
});

test('browse by subject: entries show the discipline, open the stored value', async () => {
  const page = unescape(await get('/browse/subject'));
  assert.ok(page.includes(`?value=${encodeURIComponent(FULL).replace(/%20/g, '+')}">${tip}</a>`)
    || page.includes(`value=${new URLSearchParams({ v: FULL }).toString().slice(2)}">${tip}</a>`), 'entry link');
  const items = unescape(await get(`/browse/subject?value=${encodeURIComponent(FULL)}`));
  assert.ok(items.includes(`<h2 title="${PATH}">`));
  assert.ok(items.includes(LEAF));
});

test('quick search and citation export: the discipline', () => {
  const r = subjectResult({ label: FULL, count: 3 }, 'bezp', 0);
  assert.equal(r.label, LEAF);
  assert.ok(r.href.includes(encodeURIComponent(FULL)) || r.href.includes(new URLSearchParams({ v: FULL }).toString().slice(2)));
  assert.equal(r.detail.map((s) => s.text).join(''), 'Dziedzina nauk inżynieryjno-technicznych');
  const csl = itemToCsl({ 'dc.title': [{ value: 'T' }], 'dc.subject': [{ value: FULL }, { value: 'fire' }] }, 'x', 'https://r.example/x');
  assert.equal(csl.keyword, `${LEAF}, fire`);
});

test('item page: DOI in the wide column under the abstract, the record in BPP after the URI', async () => {
  const page = await get(`/items/${ITEM}`);
  const aside = page.slice(page.indexOf('<aside>'), page.indexOf('</aside>'));
  assert.ok(!aside.includes('doi.org'), 'no DOI in the narrow column');
  const main = page.slice(page.indexOf('</aside>'));
  const at = (s) => { const i = main.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('<h3>Abstrakt</h3>') < at('<h3>DOI</h3>'));
  assert.ok(at('<h3>DOI</h3>') < at('Słowa kluczowe'));
  assert.ok(at('Słowa kluczowe') < at('<h3>URI</h3>'));
  assert.ok(at('<h3>URI</h3>') < at('<h3>Rekord w BPP</h3>'));
  // long links break only after "/" and "."
  assert.ok(main.includes('<a href="https://doi.org/10.70402/apoz.2026.mw.9788398070416-problematyka-ochrony-przeciwpozarowej" rel="noopener">https://<wbr>doi.<wbr>org/<wbr>10.<wbr>70402/<wbr>apoz.<wbr>2026.<wbr>mw.<wbr>9788398070416-problematyka-ochrony-przeciwpozarowej</a>'));
  assert.match(main, /<h3>Rekord w BPP<\/h3><div class="value"><a href="https:\/\/bpp\.example\.org\/bpp\/rekord\/problematyka-[^"]*\/" rel="noopener">https:\/\/<wbr>bpp\.<wbr>/);
  const en = await get(`/items/${ITEM}`, 'en');
  assert.ok(en.includes('<h3>Record in BPP</h3>'));
});

test('item page: a BPP value that is not an http(s) address is text, escaped', async () => {
  const route = `GET /api/core/items/${ITEM}`;
  dspace.on(route, () => ({ json: { ...ITEMS[0], metadata: { ...ITEMS[0].metadata, 'dc.identifier.bpp': [{ value: 'javascript:alert(1)<x>', place: 0 }] } } }));
  try {
    const page = await get(`/items/${ITEM}`);
    assert.ok(page.includes('<h3>Rekord w BPP</h3><div class="value">javascript:alert(1)&lt;x&gt;</div>'));
    assert.ok(!page.includes('href="javascript:'));
  } finally {
    dspace.off(route);
  }
});

test('item page: the cover is as wide as the narrow column, never above its own size', () => {
  const css = readFileSync(new URL('../plugins/item/item.css', import.meta.url), 'utf8');
  assert.match(css, /\.item-page aside > img\.thumb \{ width: auto; max-width: 100%; height: auto; max-height: 36rem; \}/);
  const dspaceTheme = readFileSync(new URL('../themes/dspace/theme.css', import.meta.url), 'utf8');
  assert.ok(!/img\.thumb\[width\] \{ width: 125px/.test(dspaceTheme), 'the dspace theme no longer fixes it at 125 px');
});
