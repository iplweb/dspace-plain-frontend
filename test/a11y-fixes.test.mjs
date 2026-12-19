// Fixes from the accessibility audit of 19 December 2026 (docs/status/a11y.md,
// docs/accessibility-audit.md), each kept fixed: the markup against the demo
// backend (test/e2e/portal-demo.mjs) in the stock themes, the layout rules
// that keep pages within 320 px. The audit's other fixes came with PR 69
// (accessibility statement) and have tests of their own.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import config from '../plain.config.mjs';
import { createServer } from '../src/core/server.mjs';
import { buildApp } from '../src/main.mjs';
import { portalDemo } from './e2e/portal-demo.mjs';

const PERSON = 'e0000000-0000-4000-8000-0000000000aa';
const css = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

let dspace;
const sites = {};
const servers = [];

before(async () => {
  dspace = await portalDemo();
  // a person as DSpace has them: no name of its own, the name in person.*
  dspace.on(`GET /api/core/items/${PERSON}`, () => ({
    json: {
      uuid: PERSON, id: PERSON, type: 'item', name: null, handle: '123456789/9',
      metadata: {
        'dspace.entity.type': [{ value: 'Person' }], 'person.familyName': [{ value: 'Kowalska' }],
        'person.givenName': [{ value: 'Anna' }],
      },
      _links: { self: { href: `${dspace.rest}/api/core/items/${PERSON}` } },
    },
  }));
  // the community list: one community with a collection in it, one empty
  const community = (uuid, name, collections) => ({
    uuid, id: uuid, type: 'community', name, metadata: {},
    _embedded: { subcommunities: { _embedded: { subcommunities: [] } }, collections: { _embedded: { collections } } },
  });
  dspace.on('GET /api/core/communities/search/top', () => ({
    json: {
      _embedded: {
        communities: [
          community('c1000000-0000-4000-8000-000000000001', 'Monografie', [{ uuid: 'd1000000-0000-4000-8000-000000000001', type: 'collection', name: 'Książki' }]),
          community('c1000000-0000-4000-8000-000000000002', 'Pusty zbiór', []),
        ],
      },
      page: { number: 0, size: 100, totalElements: 2, totalPages: 1 },
    },
  }));
  dspace.on('GET /api/statistics/usagereports/search/object', () => ({ json: { _embedded: { usagereports: [] } } }));
  for (const theme of ['plain', 'dspace']) {
    const app = await buildApp({
      ...config, theme, rest: dspace.rest, publicRest: dspace.rest, languages: ['pl', 'en'], cache: { max: 0 },
      siteName: 'Repozytorium Testowe',
    });
    const server = createServer(app).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.on('listening', resolve));
    servers.push(server);
    sites[theme] = `http://127.0.0.1:${server.address().port}`;
  }
});
after(async () => {
  for (const s of servers) {
    s.close();
  }
  await dspace?.close();
});

const page = async (theme, path) => {
  const response = await fetch(sites[theme] + path, { headers: { 'Accept-Language': 'pl' } });
  assert.equal(response.status, 200, `${theme} ${path}: ${response.status}`);
  return response.text();
};

test('A11Y-01: the community list has no link inside the switch that expands a community', async () => {
  for (const theme of ['plain', 'dspace']) {
    const body = await page(theme, '/community-list');
    const tree = body.slice(body.indexOf('<ul class="community-tree">'));
    const summaries = [...tree.matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1]);
    assert.equal(summaries.length, 1, `${theme}: a switch only where there is something to show`);
    for (const s of summaries) {
      assert.doesNotMatch(s, /<a[\s>]/, `${theme}: ${s}`);
      assert.match(s, /<span class="visually-hidden">Rozwiń .+<\/span>/, `${theme}: the switch is named`);
    }
    assert.match(body, /<li><a class="community-name" href="\/communities\/[^"]+">[^<]+<\/a>/, theme);
  }
});

test('A11Y-02: the statistics of a person name the person (breadcrumb and title)', async () => {
  const body = await page('plain', `/statistics/entities/person/${PERSON}`);
  assert.match(body, /<a href="\/entities\/person\/[^"]+">Kowalska/);
  assert.doesNotMatch(body, /<a href="[^"]*"><\/a>/);
  assert.match(body, /<title>[^<]*Kowalska/);
});

test('A11Y-05: dspace theme: search highlights in the page text colour (4.5:1 in dark mode, also inside links)', () => {
  assert.match(css('themes/dspace/theme.css'), /\nmark \{ background: var\(--mark\); color: var\(--text\);/);
});

test('A11Y-08: nothing wider than a 320 px window: the rules that keep it so', () => {
  const layout = css('src/layout/layout.css');
  assert.match(layout, /\.card-body \{ min-width: 0; overflow-wrap: anywhere; \}/);
  assert.match(layout, /\.menu:not\(\[open\]\) > ul \{ display: none; \}/);
  const search = css('plugins/search/search.css');
  assert.match(search, /@media \(max-width: 800px\) \{ \.search-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(search, /\.sort select \{ max-width: 100%;/);
  const dspaceCss = css('themes/dspace/theme.css');
  assert.doesNotMatch(dspaceCss, /right: -300px|left: -300px/, 'the home shade never past the window');
  assert.match(dspaceCss, /\.home-news \.d-flex > \* \{ min-width: 0;/);
});

test('A11Y-10: the home page has exactly one level-1 heading in every stock theme', async () => {
  for (const theme of ['plain', 'dspace']) {
    const body = await page(theme, '/');
    assert.equal((body.match(/<h1[\s>]/g) ?? []).length, 1, theme);
  }
  assert.match(await page('plain', '/'), /<h1 class="visually-hidden">Repozytorium Testowe<\/h1>/);
});

test('Escape closes the header menus for every visitor, not only logged-in ones (2.1.1, 1.4.13)', async () => {
  for (const theme of ['plain', 'dspace']) {
    const body = await page(theme, '/');
    const scripts = [...body.matchAll(/<script src="(\/_plain\/[^"]+\.js)"/g)].map((m) => m[1]);
    const code = (await Promise.all(scripts.map((s) => fetch(sites[theme] + s).then((r) => r.text())))).join('\n');
    assert.match(code, /querySelectorAll\('\.site-header details\[open\]'\)/, `${theme}: ${scripts.join(', ')}`);
  }
});

test('no "disabled" link anywhere: a control with nothing to do is a disabled button (4.1.2, 1.4.3)', () => {
  const dirs = ['plugins', 'contrib/plugins', 'themes', 'src'];
  const files = dirs.flatMap((d) => readdirSync(new URL(`../${d}`, import.meta.url), { recursive: true })
    .filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`));
  const found = files.filter((f) => /<a class="[^"]*\$\{[^}]*' disabled'[^}]*\}"[^>]*href=/.test(css(f)));
  assert.deepEqual(found, []);
});

test('dspace theme: links in texts from DSpace (.cms, also without a paragraph) are underlined (1.4.1)', () => {
  assert.match(css('themes/dspace/theme.css'), /main :is\(p, \.cms, \.a11y-statement li\) a\[href\]/);
});

// Heard with NVDA (tools/a11y/nvda, 19 December 2026): signs read aloud,
// the language switch read as two letters in the page's voice.

test('NVDA: decorative signs from CSS have empty alternative text, so NVDA does not name them', () => {
  // each after a plain declaration: a browser without the "/ alt" syntax drops
  // that one and keeps the sign
  const hidden = (file, selector, sign) => assert.ok(
    css(file).includes(`${selector} { content: "${sign}"; content: "${sign}" / "";`), `${file} ${selector}`);
  hidden('src/layout/layout.css', '.menu summary::after', ' ▾');
  hidden('src/layout/layout.css', '.breadcrumbs li + li::before', '›');
  hidden('contrib/plugins/iplweb-portal/portal.css', '.portal-langs > summary::after', ' ▾');
  hidden('plugins/communities/communities.css', '.community-tree summary::before', '▸');
  hidden('plugins/communities/communities.css', '.community-tree details[open] > summary::before', '▾');
  hidden('plugins/communities/communities.css', '.community-tree li.sub::before', '▣ ');
  hidden('plugins/communities/communities.css', '.community-tree li.col::before', '▤ ');
  hidden('plugins/admin-menu/sidebar.css', '.admin-sidebar .group summary::after', '›');
  hidden('themes/dspace/theme.css', '.breadcrumbs li + li::before', '•');
  hidden('themes/dspace/theme.css', '.facet summary::after', '+');
  hidden('themes/dspace/theme.css', '.facet[open] summary::after', '−');
});

test('NVDA: plain\'s language switch: the code, the language\'s name for a screen reader, its language, the current one', async () => {
  const body = await page('plain', '/');
  assert.match(body, /<strong lang="pl" aria-current="true">PL<span class="visually-hidden"> \(Polski\)<\/span><\/strong>/);
  assert.match(body, /<a href="\/_plain\/lang\?l=en&amp;next=%2F" hreflang="en" lang="en" rel="nofollow">EN<span class="visually-hidden"> \(English\)<\/span><\/a>/);
});

test('NVDA: dspace theme: the logo link is named by where it leads', async () => {
  assert.match(await page('dspace', '/'), /<a class="brand" href="\/"><img class="header-logo" [^>]*alt="Repozytorium Testowe: Strona główna"/);
});

test('NVDA: Solr hit highlights are escaped once ("patient&#x27;s" was shown and read as "hash x 27")', async () => {
  const { solrHighlight } = await import('../src/core/html.mjs');
  assert.equal(String(solrHighlight('the patient&#x27;s <em>health</em> &amp; care')), 'the patient&#39;s <mark>health</mark> &amp; care');
  // still safe: markup in the data stays text, also when Solr sent it escaped
  assert.equal(String(solrHighlight('<script>x</script> &lt;em&gt;no&lt;/em&gt;')), '&lt;script&gt;x&lt;/script&gt; &lt;em&gt;no&lt;/em&gt;');
  assert.equal(String(solrHighlight('&#1;a\u0001b')), '&amp;#1;ab', 'no control characters, so no forged marks');
});
