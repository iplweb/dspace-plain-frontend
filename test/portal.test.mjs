// contrib/plugins/iplweb-portal: the portal home page parts, each off until
// configured in <SITE_DIR>/portal.json, against the demo backend
// (test/e2e/portal-demo.mjs); the configuration checks; the contrast pairs
// the iplweb theme adds for them.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { createApp } from '../src/core/app.mjs';
import { createServer } from '../src/core/server.mjs';
import { MEASURE, REMOVED_POPULAR_KEYS, validatePortal, WIDTH_STEPS } from '../contrib/plugins/iplweb-portal/config.mjs';
import {
  computePopular, lastSegment, popularCache, tagHref, termKey,
} from '../contrib/plugins/iplweb-portal/popular.mjs';
import { cardCount, coverIndex, formatCount, initials, layoutAttributes } from '../contrib/plugins/iplweb-portal/index.mjs';
import { createOnlineTracker, isBotAgent, ONLINE_MINUTES } from '../contrib/plugins/iplweb-portal/online.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { contrastPairs, renderTheme } from '../contrib/themes/iplweb/render.mjs';
import { COLLECTIONS, portalDemo } from './e2e/portal-demo.mjs';

let dspace;
let root;
const servers = [];

before(async () => {
  dspace = await portalDemo();
  root = mkdtempSync(path.join(tmpdir(), 'portal-'));
});
after(async () => {
  for (const s of servers) s.close();
  await dspace.close();
  rmSync(root, { recursive: true, force: true });
});

const FULL = (solr) => ({
  topbar: { links: [{ label: { pl: 'Strona uczelni', en: 'University' }, href: 'https://example.org/' }, { label: 'Kontakt', href: '/info/feedback' }] },
  brand: { title: { pl: 'Repozytorium', en: 'Repository' }, subtitle: { pl: 'Otwarte zasoby nauki', en: 'Open science' } },
  nav: { home: true, links: [{ label: { pl: 'O repozytorium', en: 'About' }, href: '/news/o-repozytorium' }] },
  hero: { eyebrow: 'Repozytorium X', title: { pl: 'Wiedza\nw otwartym dostępie', en: 'Knowledge' }, lead: 'Publikacje.' },
  popular: { queries: ['ewakuacja', { pl: 'pożary lasów', en: 'forest fires' }] },
  stats: { counters: ['items', 'authors', 'fulltext', 'downloads'], solr },
  communities: { icons: { Monografie: 'open-book', '123456789/1': 'book' } },
  recent: { covers: { label: 'APOŻ' } },
  browse: true,
  authors: { title: 'Dla autorów', text: 'Zdeponuj.', button: { label: 'Jak?', href: '/news/jak' } },
  footer: { columns: [{ lines: ['Ulica 1', '00-001 Miasto'] }, { title: 'Repozytorium', links: [{ label: 'Zbiory', href: '/community-list' }] }], copyright: '© {year} X' },
});

async function startSite(portal, { rest = dspace.rest, plugins = [] } = {}) {
  const dir = mkdtempSync(path.join(root, 'site-'));
  if (portal) {
    writeFileSync(path.join(dir, 'portal.json'), JSON.stringify(portal));
  }
  mkdirSync(path.join(dir, 'appearance'));
  writeFileSync(path.join(dir, 'appearance/theme.json'), JSON.stringify({ ...presetById('university').theme, home: { ...presetById('university').theme.home, banner: 'plain' } }));
  const app = createApp({
    port: 0, host: '127.0.0.1', rest, publicRest: rest, siteName: 'Akademia Pożarnicza', languages: ['pl', 'en'],
    colorScheme: 'auto', cache: { max: 0, ttlMs: 1, staleMs: 1 }, sharedTtlMs: 1, inlineCss: true, pageSize: 10,
    endUserAgreement: false, siteDir: dir,
  });
  for (const p of ['../src/layout/index.mjs', '../src/ui/index.mjs', '../plugins/home/index.mjs', ...plugins,
    '../contrib/plugins/iplweb-portal/index.mjs', '../contrib/themes/iplweb/index.mjs']) {
    await app.use(new URL(p, import.meta.url).href);
  }
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

test('without portal.json the home page is the stock one', async () => {
  const base = await startSite(null);
  // the plugin's style sheet and scripts are there (a Site configuration may come any time), its markup is not
  const page = (await (await fetch(`${base}/`)).text()).replace(/<style\b[\s\S]*?<\/style>|<script\b[\s\S]*?<\/script>/g, '');
  assert.ok(!page.includes('portal-'), 'no portal markup');
  assert.match(page, /<section class="top-communities">/);
  assert.match(page, /<ul class="plain comcol-list">/);
  assert.match(page, /<section class="recent">/);
});

test('every part, as configured', async () => {
  const base = await startSite(FULL(`${dspace.rest}/solr`));
  // numbers are grouped with no-break spaces (Intl); compared with plain ones here
  const page = (await (await fetch(`${base}/`)).text()).replace(/[\u00a0\u202f]/g, ' ');
  // utility bar: language menu, A+ (hidden without JavaScript), switch, links (external marked)
  assert.match(page, /<div class="portal-topbar with-langs with-scheme">/);
  assert.match(page, /<summary class="portal-chip" aria-label="Język: Polski">/);
  assert.match(page, /href="\/_plain\/lang\?l=en&amp;next=%2F" hreflang="en" lang="en" rel="nofollow">English</);
  assert.match(page, /data-text-size-toggle hidden/);
  assert.match(page, /<html data-head-text-size /, 'the text size before the first paint (text-size-head.js)');
  const head = /<script src="(\/_plain\/head\.[\w-]+\.js)"><\/script>/.exec(page)[1];
  assert.match(await (await fetch(`${base}${head}`)).text(), /localStorage\.getItem\('plain-text-size'\)/);
  assert.match(page, /<a href="https:\/\/example.org\/" rel="noopener">Strona uczelni<span aria-hidden="true"> ↗<\/span>/);
  assert.match(page, /<a href="\/info\/feedback">Kontakt<\/a>/);
  // the arrows after "all collections" and "more" are not read aloud
  assert.match(page, /<a href="\/community-list">[^<]+<span aria-hidden="true"> →<\/span><\/a>/);
  assert.doesNotMatch(page, /[^>] →</);
  // brand and menu
  assert.match(page, /<div class="portal-brand"><a class="brand" href="\/">Akademia Pożarnicza<\/a><span class="portal-brand-sep"[^>]*><\/span><a class="portal-brand-name"[^>]*>Repozytorium<small>Otwarte zasoby nauki<\/small><\/a><\/div>/);
  assert.match(page, /<nav class="main-nav" data-portal-nav[^>]*><a class="portal-home" aria-current="page" href="\/">Strona główna<\/a>/);
  assert.match(page, /<a href="\/news\/o-repozytorium">O repozytorium<\/a>/);
  // banner: texts, search with scope, chips; the stock search box hidden by CSS
  assert.match(page, /<section class="home-hero portal-hero">/);
  assert.match(page, /<h1 class="portal-title">Wiedza<br>w otwartym dostępie<\/h1>/);
  // the text box first (placeholder without "DOI"), then the button and the scope select as one control
  assert.match(page, /<form class="portal-search"[^>]*>\s*<input type="search" name="query" data-quick-search placeholder="Szukaj: tytuł, autor, słowo kluczowe…"[^>]*>\s*<div class="portal-search-go"><button type="submit">[\s\S]*?Szukaj w:<\/button><span class="portal-scope" style="--scope-ch: 32"><label class="portal-sr" for="portal-search-scope">Zakres wyszukiwania<\/label><select id="portal-search-scope" name="scope"><option value="">całym repozytorium<\/option><option value="c0000000-0000-4000-8000-000000000001" title="Wydawnictwo Akademii Pożarniczej">Wydawnictwo Akademii Pożarniczej<\/option>[\s\S]*?<\/select><\/span><\/div>\s*<\/form>/);
  // read as "Szukaj w: całym repozytorium"; the select named by a hidden label; sized for the longest name (in characters)
  assert.match(page, /<a class="portal-tag" href="\/search\?f.subject=ewakuacja,equals">ewakuacja<\/a>/);
  assert.match(page, /<a class="portal-advanced" href="\/search">Wyszukiwanie zaawansowane<\/a>/);
  // statistics (downloads from the statistics core)
  assert.match(page, /<section class="portal-stats" data-ap-after="banner"/);
  for (const [label, n] of [['pozycji w repozytorium', '7 582'], ['autorów', '1 946'], ['pozycji z pełnym tekstem', '6 412'],
    [`pobrań w ${new Date().getFullYear()} roku`, '184 300']]) {
    assert.ok(page.includes(`<dt>${label}</dt><dd>${n}</dd>`), label);
  }
  // community cards: six (size), icons by handle and name, counts with Polish plurals
  assert.equal((page.match(/<li class="portal-card">/g) ?? []).length, 6);
  assert.match(page, /<path d="M4 19.5V5a2/, 'book (by handle)');
  assert.match(page, /<path d="M2 4h7a3 3/, 'open-book (by name)');
  assert.match(page, /<b>94<\/b> pozycje/);
  assert.match(page, /<b>1 238<\/b> pozycji/);
  // recent items: type label from the form's translations, open access, covers, "First Last"
  assert.match(page, /<span class="portal-type">Książka<\/span><span class="portal-oa">Otwarty dostęp<\/span>/);
  assert.match(page, /<span class="portal-cover portal-cover-\d" aria-hidden="true"><span>APOŻ<\/span><span>2026<\/span><\/span>/);
  assert.match(page, /red\. Anna Nowak, Piotr Wiśniewski · Wydawnictwo Akademii Pożarniczej, 2026/);
  assert.equal((page.match(/class="portal-oa"/g) ?? []).length, 3, 'the report is metadata only');
  // side column: browse counts and the call to action
  assert.match(page, /<a href="\/browse\/dateissued">Daty wydania <span>1979–2026<\/span><\/a>/);
  assert.match(page, /<a href="\/browse\/subject">Słowa kluczowe <span>5 310<\/span><\/a>/);
  assert.match(page, /<div class="portal-cta">\s*<h2>Dla autorów<\/h2>\s*<p>Zdeponuj.<\/p>\s*<a class="portal-cta-button" href="\/news\/jak">Jak\?<\/a>/);
  // footer
  assert.match(page, /<p>Ulica 1<br>00-001 Miasto<\/p>/);
  assert.ok(page.includes(`© ${new Date().getFullYear()} X`));
  // English
  const en = await (await fetch(`${base}/`, { headers: { Cookie: 'plain_lang=en' } })).text();
  assert.match(en, /Repository<small>Open science<\/small>/);
  assert.match(en, /<label class="portal-sr" for="portal-search-scope">Search scope<\/label><select id="portal-search-scope" name="scope"><option value="">the whole repository<\/option><option value="c0000000-0000-4000-8000-000000000001" title="Fire University Press">Fire University Press<\/option>/);
  assert.match(en, /<dt>items in the repository<\/dt>/);
  assert.match(en, /<b>412<\/b> items/);
});

test('communities.show: the collections of a single top community as the cards, and as the search scopes', async () => {
  const single = await portalDemo(0, { single: true });
  try {
    const portal = { hero: {}, communities: { show: 'auto', icons: { Monografie: 'open-book' }, order: ['Monografie', '123456789/12'] } };
    const base = await startSite(portal, { rest: single.rest });
    const page = (await (await fetch(`${base}/`)).text()).replace(/[\u00a0\u202f]/g, ' ');
    const cards = [...page.matchAll(/<h3><a href="(\/(?:collections|communities)\/[\w-]+)">([^<]+)<\/a><\/h3>/g)].map((m) => `${m[2]} ${m[1]}`);
    // Monografie and Podręczniki first (order), then the rest by title; links to the collection pages
    assert.deepEqual(cards, [
      'Monografie /collections/f0000000-0000-4000-8000-000000000001',
      'Podręczniki i skrypty /collections/f0000000-0000-4000-8000-000000000002',
      'Inne publikacje /collections/f0000000-0000-4000-8000-000000000003',
    ]);
    assert.match(page, /<ul class="portal-cards" data-count="3">/);
    assert.match(page, /<path d="M2 4h7a3 3/, 'open-book (by name)');
    assert.match(page, /<p>Monografie naukowe.<\/p>/);
    assert.match(page, /<b>214<\/b> pozycji/);
    assert.ok(!page.includes('class="pagination"'), 'one list');
    // "Szukaj w:" offers the same collections
    assert.match(page, /<option value="">całym repozytorium<\/option><option value="f0000000-0000-4000-8000-000000000001" title="Monografie">Monografie<\/option><option value="f0000000-0000-4000-8000-000000000002"/);
    assert.ok(!page.includes('value="c0000000-0000-4000-8000-000000000001"'), 'not the community');
    const en = await (await fetch(`${base}/`, { headers: { Cookie: 'plain_lang=en' } })).text();
    assert.match(en, /<h3><a href="\/collections\/f0000000-0000-4000-8000-000000000001">Monographs<\/a><\/h3>/);
    // "communities" (the default): the one community, as before
    const before = await (await fetch(`${await startSite({ communities: {} }, { rest: single.rest })}/`)).text();
    assert.match(before, /<h3><a href="\/communities\/c0000000-0000-4000-8000-000000000001">Wydawnictwo Akademii Pożarniczej<\/a><\/h3>/);
    assert.ok(!before.includes('/collections/'));
  } finally {
    await single.close();
  }
  // "auto" with several top communities: the communities; "collections": theirs (here only the first has any)
  const auto = await (await fetch(`${await startSite({ communities: { show: 'auto' } })}/`)).text();
  assert.equal((auto.match(/<li class="portal-card">/g) ?? []).length, 6);
  assert.ok(!auto.includes('/collections/'));
  const all = await (await fetch(`${await startSite({ communities: { show: 'collections' } })}/`)).text();
  assert.equal((all.match(/<li class="portal-card">/g) ?? []).length, 3);
  assert.match(all, /<h3><a href="\/collections\/f0000000-0000-4000-8000-000000000003">Inne publikacje<\/a><\/h3>/);
});

test('search results: the collections\' sheets carry the home page cards\' icons (covers and cards views)', async () => {
  const portal = { communities: { icons: { Monografie: 'open-book', '123456789/12': 'graduation' }, defaultIcon: 'folder' } };
  const base = await startSite(portal, { plugins: ['../plugins/chrome/index.mjs', '../plugins/search/index.mjs'] });
  const get = async (q) => (await (await fetch(`${base}/search?query=kolekcje&${q}`)).text()).replace(/[\u00a0\u202f]/g, ' ');
  const sheet = (page, uuid) => new RegExp(`href="/collections/${uuid}">\\s*(<span class="cover-page cover-page-comcol"[\\s\\S]*?</span></span></span>)`).exec(page)?.[1];
  const covers = await get('view=covers');
  // by name, by handle, the default icon; the count a search in each one's scope (Polish plurals)
  const [mono, text, other] = COLLECTIONS.map((c) => sheet(covers, c.uuid));
  assert.match(mono, /<span class="cover-comcol"><span class="cover-comcol-icon"><svg [^>]*aria-hidden="true"[^>]*><path d="M2 4h7a3 3/);
  assert.match(mono, /<span class="cover-comcol-name">Monografie<\/span><span class="cover-comcol-count">120 pozycji<\/span>/);
  assert.match(text, /<path d="M2 9l10-5 10 5-10 5z"\/>/, 'graduation (by handle)');
  assert.match(text, /214 pozycji/);
  assert.match(other, /<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8/, 'folder (defaultIcon)');
  // the small sheets of the cards view too
  assert.match(await get('view=cards'), /<span class="row-card-cover cover-page cover-page-comcol" aria-hidden="true"><span class="cover-comcol"><span class="cover-comcol-icon"><svg/);
  // without an icon for it (defaultIcon ""): the sheet without one
  const bare = await (await fetch(`${await startSite({ communities: { icons: {}, defaultIcon: '' } }, { plugins: ['../plugins/chrome/index.mjs', '../plugins/search/index.mjs'] })}/search?query=kolekcje&view=covers`)).text();
  assert.match(bare, /<span class="cover-comcol"><span class="cover-comcol-name">Monografie<\/span>/);
});

test('counters below their minimum and unreachable statistics are left out', async () => {
  const base = await startSite({ stats: { counters: ['items', 'authors', 'downloads'], minimum: { authors: 5000 }, solr: 'http://127.0.0.1:9/solr' } });
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /<dt>pozycji w repozytorium<\/dt>/);
  assert.ok(!page.includes('<dt>autorów</dt>'));
  assert.ok(!page.includes('pobrań'));
});

test('nav.hide takes other plugins\' entries out of the menu; the utility bar links stay off phones', async () => {
  const stats = ['../plugins/statistics/index.mjs'];
  const menu = (page) => page.match(/<nav class="main-nav"[\s\S]*?<\/nav>/)[0];
  const shown = await (await fetch(`${await startSite(FULL(), { plugins: stats })}/`)).text();
  assert.match(menu(shown), /href="\/statistics"/, 'the statistics plugin adds its entry');
  assert.match(shown, /class="portal-topbar-links wide-only"/);
  const portal = FULL();
  portal.nav.hide = ['/statistics'];
  portal.topbar.linksOnPhone = true;
  const page = await (await fetch(`${await startSite(portal, { plugins: stats })}/`)).text();
  assert.doesNotMatch(menu(page), /\/statistics/);
  assert.match(menu(page), /href="\/community-list"/, 'the rest of the menu stays');
  assert.match(menu(page), /<a class="portal-home" aria-current="page" href="\/">/);
  assert.match(page, /class="portal-topbar-links"/);
});

test('an empty repository: no zero counts in the browse box, the box hidden below browse.minimum', async () => {
  const empty = await portalDemo(0, { empty: true });
  try {
    const page = await (await fetch(`${await startSite(FULL(), { rest: empty.rest })}/`)).text();
    const box = page.match(/<nav class="portal-browse"[\s\S]*?<\/nav>/)[0];
    assert.match(box, /href="\/browse\/author"/);
    assert.doesNotMatch(box, /<span>/, 'no 0 and no empty date range');
    assert.doesNotMatch(page, /class="portal-count"/, 'no "0 items" on the collection cards');
    const portal = FULL();
    portal.browse = { minimum: 1 };
    const hidden = await (await fetch(`${await startSite(portal, { rest: empty.rest })}/`)).text();
    assert.doesNotMatch(hidden, /portal-browse"/);
    assert.match(hidden, /class="portal-cta"/, 'the authors box stays');
    const full = await (await fetch(`${await startSite(portal)}/`)).text();
    assert.match(full, /<nav class="portal-browse"/, 'shown once there are items');
  } finally {
    await empty.close();
  }
});

// the subject facet of the demo in the page's language: free keywords first,
// then disciplines by their last part, filtered by the whole value
const EXPECT_PL = [
  ['ewakuacja', '/search?f.subject=ewakuacja,equals'],
  ['taktyka gaśnicza', '/search?f.subject=taktyka%20ga%C5%9Bnicza,equals'],
  ['ratownictwo medyczne', '/search?f.subject=ratownictwo%20medyczne,equals'],
  ['wentylacja pożarowa', '/search?f.subject=wentylacja%20po%C5%BCarowa,equals'],
  ['symulacje CFD', '/search?f.subject=symulacje%20CFD,equals'],
  ['inżynieria bezpieczeństwa', `/search?f.subject=${encodeURIComponent('Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa')},equals`],
  ['nauki o bezpieczeństwie', `/search?f.subject=${encodeURIComponent('Dziedzina nauk społecznych::nauki o bezpieczeństwie')},equals`],
];
const EXPECT_EN = ['fire tactics', 'evacuation', 'fire ventilation' /* en_US */, 'symulacje CFD' /* untagged */, 'inżynieria bezpieczeństwa', 'nauki o bezpieczeństwie'];
const tags = (page) => [...page.matchAll(/<a class="portal-tag" href="([^"]*)">([^<]*)<\/a>/g)].map((m) => [m[2], m[1].replace(/&amp;/g, '&')]);

test('popular tags from the data: keywords only (free keywords before disciplines), never visitors\' search queries', async () => {
  const solr = `${dspace.rest}/solr`;
  const before = dspace.state.requests.length;
  // the statistics core is configured (downloads counter) and holds search events: they are not read
  const page = await (await fetch(`${await startSite({ ...FULL(solr), popular: { size: 8, queries: ['z pliku'] } })}/`)).text();
  assert.deepEqual(tags(page), EXPECT_PL);
  assert.ok(!dspace.state.requests.slice(before).some((r) => r.path === '/solr/statistics/select' && r.query.get('facet.field') === 'query'),
    'the search events of the statistics core are never asked for');
  for (const query of ['wentylacja pożarowa', 'pożary lasów', 'ochrona ludności']) {
    assert.ok(!page.includes(`/search?query=${encodeURIComponent(query)}"`), `no chip from search events: ${query}`);
  }

  // popular.exclude never shows a term, in any spelling
  const excluded = await (await fetch(`${await startSite({ popular: { size: 3, exclude: ['EWAKUACJA'] } })}/`)).text();
  assert.ok(!tags(excluded).some(([label]) => label === 'ewakuacja'));
  assert.equal(tags(excluded).length, 3);

  // without preferKeywords the facet's order; without subjects the configured chips
  const order = await (await fetch(`${await startSite({ popular: { size: 8, preferKeywords: false } })}/`)).text();
  assert.deepEqual(tags(order).map(([label]) => label).sort(), EXPECT_PL.map(([label]) => label).sort());
  const off = await (await fetch(`${await startSite({ popular: { subjects: false, queries: ['z pliku'] } })}/`)).text();
  assert.deepEqual(tags(off), [['z pliku', '/search?query=z%20pliku']]);

  // the English page: keywords tagged en (en_US too) or untagged
  const en = await (await fetch(`${await startSite({ ...FULL(solr), popular: { size: 8 } })}/`, { headers: { Cookie: 'plain_lang=en' } })).text();
  assert.deepEqual(tags(en).map(([label]) => label), EXPECT_EN);
});

test('popular tags: the configured list with source "manual" or without data; the keys of the removed query source are reported', async () => {
  const manual = await (await fetch(`${await startSite({ popular: { source: 'manual', queries: ['ewakuacja', 'pożary'] } })}/`)).text();
  assert.deepEqual(tags(manual).map(([label]) => label), ['ewakuacja', 'pożary']);
  assert.equal(validatePortal({ popular: { queries: ['a'] } }).config.popular.source, 'auto');
  const subjectsOnly = await (await fetch(`${await startSite({ popular: { size: 2 } })}/`)).text();
  assert.deepEqual(tags(subjectsOnly).map(([label]) => label), ['ewakuacja', 'taktyka gaśnicza']);
  // the search-query source is gone: its keys are ignored and reported, nothing reads Solr
  const old = validatePortal({ popular: { solr: 'http://solr:8983/solr', solrCore: 'statistics', days: 30, minCount: 3, maxLength: 20, checkResults: false } });
  assert.match(old.errors.join(), /popular: solr, solrCore, days, minCount, maxLength, checkResults ignored/);
  for (const key of REMOVED_POPULAR_KEYS) {
    assert.equal(old.config.popular[key], undefined, key);
  }
  // an empty repository: no data yet, the configured chips
  const empty = await portalDemo(0, { empty: true });
  try {
    const page = await (await fetch(`${await startSite({ popular: { queries: ['z pliku'] } }, { rest: empty.rest })}/`)).text();
    assert.deepEqual(tags(page).map(([label]) => label), ['z pliku']);
  } finally {
    await empty.close();
  }
});

test('popular tags: helpers and the hourly cache (mocked discovery answers)', async () => {
  assert.equal(termKey('  Pożary   LASÓW '), 'pozary lasow');
  assert.equal(termKey('Łódź'), 'lodz');
  assert.equal(lastSegment('Dziedzina nauk społecznych::nauki o bezpieczeństwie'), 'nauki o bezpieczeństwie');
  assert.equal(lastSegment('ewakuacja'), 'ewakuacja');
  assert.equal(tagHref({ kind: 'subject', value: 'a::b' }), '/search?f.subject=a%3A%3Ab,equals');

  // REST mocked: the subject facet and one search per candidate (its language, a discipline's whole value)
  const calls = [];
  const facet = { _embedded: { values: [{ label: 'nauki o bezpieczeństwie', count: 9 }, { label: 'fires', count: 5 }, { label: 'pożary', count: 3 }, { label: 'Ab', count: 2 }] } };
  const subjects = {
    'nauki o bezpieczeństwie': { value: 'Dziedzina nauk społecznych::nauki o bezpieczeństwie', language: null },
    fires: { value: 'fires', language: 'en' },
    'pożary': { value: 'pożary', language: 'pl' },
  };
  const found = (s) => ({ _embedded: { searchResult: { _embedded: { objects: [{ _embedded: { indexableObject: { metadata: { 'dc.subject.other': [{ value: 'x', language: 'pl' }, s] } } } }] } } } });
  const ctx = {
    shared: 1,
    lang: 'pl',
    publicApi: {
      get: async (url) => {
        calls.push(url);
        const f = new URL(url, 'http://x').searchParams.get('f.subject')?.replace(/,equals$/, '');
        return { ok: true, body: f ? found(subjects[f]) : facet };
      },
    },
  };
  const { config } = validatePortal({ popular: { source: 'auto', size: 5, cacheMinutes: 60 } });
  const silent = { log() {}, error() {} };
  assert.deepEqual((await computePopular(ctx, config.popular, silent)).tags, [
    { kind: 'subject', label: 'pożary', value: 'pożary' },
    { kind: 'subject', label: 'nauki o bezpieczeństwie', value: 'Dziedzina nauk społecznych::nauki o bezpieczeństwie' },
  ]);
  assert.ok(calls.some((u) => u.includes('f.subject=fires,equals&size=1&projection=allLanguages')));
  assert.deepEqual((await computePopular({ ...ctx, lang: 'en' }, config.popular, silent)).tags.map((t) => t.label), ['fires', 'nauki o bezpieczeństwie']);
  const get = popularCache(config.popular, silent);
  const first = await get(ctx);
  const n = calls.length;
  assert.deepEqual(await get(ctx), first);
  assert.equal(calls.length, n, 'kept for cacheMinutes: no more requests');
  assert.deepEqual((await get({ ...ctx, lang: 'en' })).map((t) => t.label), ['fires', 'nauki o bezpieczeństwie'], 'a list per UI language');
  assert.ok(calls.length > n);

  // the subject facet failing: logged, nothing to show (the configured chips then)
  const logged = [];
  const failing = { shared: 1, publicApi: { get: async () => ({ ok: false, status: 500, body: null }) } };
  assert.deepEqual(await computePopular(failing, config.popular, { log() {}, error: (m) => logged.push(m) }), { tags: [], failed: true });
  assert.match(logged[0], /^portal: popular tags: REST \/api\/discover\/facets\/subject\?size=100: HTTP 500$/);

});

test('the configuration: unsafe links, unknown parts and icons are reported and left out', () => {
  const { config, errors } = validatePortal({
    topbar: { links: [{ label: 'x', href: 'javascript:alert(1)' }, { label: 'ok', href: '/a' }] },
    communities: { icons: { A: 'nope' }, show: 'kolekcje', order: 'Monografie' },
    stats: { counters: ['items', 'downloads', 'bogus'] },
    nav: { hide: ['statistics'] },
    whatever: 1,
    $comment: 'fine',
  });
  assert.deepEqual(config.topbar.links.map((l) => l.href), ['/a']);
  assert.deepEqual(config.communities.icons, {});
  assert.equal(config.communities.show, 'communities');
  assert.deepEqual(config.communities.order, []);
  assert.deepEqual(config.stats.counters, ['items'], 'downloads need solr');
  assert.deepEqual(config.nav.hide, [], 'a path starts with /');
  assert.equal(errors.length, 8, errors.join('\n'));
  assert.ok(errors.some((e) => e.includes('"whatever"')));
});

test('helpers: grouping, initials, covers', () => {
  assert.equal(formatCount(7582, 'pl').replace(/\s/g, ' '), '7 582');
  assert.equal(formatCount(7582, 'en'), '7,582');
  assert.equal(initials('Akademia Pożarnicza'), 'AP');
  assert.equal(initials('Repozytorium'), 'REPO');
  assert.equal(coverIndex('Book'), coverIndex('Book'));
  assert.ok([1, 2, 3, 4].includes(coverIndex('x')));
});

test('"colors": "banner" paints the utility bar, banner and authors box with the banner colour', async () => {
  const plainPage = await (await fetch(`${await startSite(FULL())}/`)).text();
  assert.doesNotMatch(plainPage, /data-colors="banner">/, 'the primary colour by default');
  const portal = FULL();
  portal.topbar.colors = 'banner';
  portal.hero.colors = 'banner';
  portal.authors.colors = 'banner';
  const page = await (await fetch(`${await startSite(portal)}/`)).text();
  assert.match(page, /<div class="portal-topbar[^"]*" data-colors="banner">/);
  assert.match(page, /<section class="home-hero portal-hero" data-colors="banner">/);
  assert.match(page, /<div class="portal-cta" data-colors="banner">/);
  assert.match(renderTheme(presetById('university').theme).css, /--ap-on-banner-bg:/, 'the theme defines the colours');
  const { config, errors } = validatePortal({ hero: { colors: 'navy' } });
  assert.equal(config.hero.colors, 'primary');
  assert.match(errors.join(), /hero\.colors/);
});

test('topbar: the other language as a flag link, small capitals', async () => {
  const portal = FULL();
  portal.topbar.language = 'flags';
  portal.topbar.style = 'smallcaps';
  const base = await startSite(portal);
  const pl = await (await fetch(`${base}/`)).text();
  assert.match(pl, /<div class="portal-topbar[^"]* portal-smallcaps"/);
  assert.doesNotMatch(pl, /<details class="portal-langs"/, 'no menu');
  const flag = pl.match(/<a class="portal-flag"[^>]*>[\s\S]*?<\/a>/)[0];
  assert.match(flag, /hreflang="en" lang="en"/);
  assert.match(flag, /title="English" aria-label="English"/);
  assert.match(flag, /<svg viewBox="0 0 60 30" aria-hidden="true"/);
  assert.doesNotMatch(flag, /style=/, 'nothing the CSP would block');
  const href = flag.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&');
  const en = await (await fetch(new URL(href, base), { redirect: 'manual' }));
  const enPage = en.status >= 300 && en.status < 400
    ? await (await fetch(new URL(en.headers.get('location'), base), { headers: { cookie: en.headers.get('set-cookie') ?? '' } })).text()
    : await en.text();
  assert.match(enPage, /<a class="portal-flag"[^>]*hreflang="pl" lang="pl"[^>]*title="Polski"/);
  const stock = await (await fetch(`${await startSite(FULL())}/`)).text();
  assert.match(stock, /<details class="portal-langs"/, 'the menu by default');
  assert.doesNotMatch(stock, /<a class="portal-flag"/);
  assert.doesNotMatch(stock, /class="portal-topbar[^"]*portal-smallcaps/);
  assert.match(validatePortal({ topbar: { language: 'emoji' } }).errors.join(), /topbar\.language/);
});

test('layout: the column steps to wider widths (Tailwind\'s container), reading text keeps its measure', async () => {
  const portal = FULL();
  portal.layout = { widths: [1536, 1280] };
  portal.topbar.size = 'large';
  portal.nav.size = 'large';
  const base = await startSite(portal);
  for (const path of ['/', '/community-list']) {
    const page = await (await fetch(`${base}${path}`)).text();
    const tag = page.match(/<html\b[^>]*>/)[0];
    assert.match(tag, / data-portal-width="1280" data-portal-steps="1536"/, path);
    assert.match(tag, / data-portal-measure style="--portal-measure: 75ch"/, path);
    assert.match(tag, / data-ap=/, 'the theme\'s attributes stay');
    assert.match(page, /<div class="portal-topbar[^"]* portal-large"/, path);
    assert.match(page, /<nav class="main-nav" data-portal-nav[^>]* data-portal-size="large"/, path);
    assert.match(page, /<header class="site-header" data-portal-size="large">/, path);
  }
  const stock = await (await fetch(`${await startSite(FULL())}/`)).text();
  assert.doesNotMatch(stock.match(/<html\b[^>]*>/)[0], /data-portal-|style=/, 'nothing without layout');
  assert.doesNotMatch(stock, /class="portal-topbar[^"]*portal-large|<nav class="main-nav"[^>]*data-portal-size/);
  assert.match(stock, /<header class="site-header">/);

  // a rule in portal.css for every allowed width, at its base and as a step
  const css = readFileSync(new URL('../contrib/plugins/iplweb-portal/portal.css', import.meta.url), 'utf8');
  for (const w of WIDTH_STEPS) {
    assert.ok(css.includes(`html[data-portal-width="${w}"]:root:root { --width: ${w}px; --ap-cw: min(${w}px, 100%); }`), `base ${w}`);
    assert.ok(css.includes(`@media (min-width: ${w}px) { html[data-portal-steps~="${w}"]:root:root { --width: ${w}px; --ap-cw: min(${w}px, 100%); } }`), `step ${w}`);
  }
  assert.equal(css.match(/data-portal-width="\d+"/g).length, WIDTH_STEPS.length);

  assert.deepEqual(validatePortal({ layout: { widths: [1280, 1536], measure: 70 } }).config.layout, { widths: [1280, 1536], measure: 70 });
  assert.deepEqual(validatePortal({ layout: { widths: 1440, measure: false } }).config.layout, { widths: [1440], measure: null });
  assert.equal(validatePortal({ layout: true }).config.layout.measure, MEASURE.default);
  const bad = validatePortal({ layout: { widths: [1234], measure: 200 }, topbar: { size: 'huge' }, nav: { size: 'xl' } });
  assert.equal(bad.config.layout.widths, null);
  assert.equal(bad.config.layout.measure, MEASURE.default);
  assert.equal(bad.config.topbar.size, 'normal');
  assert.equal(bad.config.nav.size, 'normal');
  assert.match(bad.errors.join(), /layout\.widths.*layout\.measure.*topbar\.size.*nav\.size/s);
  assert.equal(layoutAttributes({ widths: null, measure: null }), '');
  // the community cards fill the row whatever their number
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 12].map(cardCount), ['1', '1', '2', '3', '4', 'many', 'many', 'many']);
  assert.match(stock, /<ul class="portal-cards" data-count="(\d|many)">/);
  assert.equal(layoutAttributes({ widths: [1280], measure: null }), ' data-portal-width="1280"');
});

test('nav.search false: no search box in the header on any page (the home page header everywhere)', async () => {
  const portal = FULL();
  portal.nav.search = false;
  const base = await startSite(portal);
  for (const path of ['/', '/community-list']) {
    const page = await (await fetch(`${base}${path}`)).text();
    assert.match(page, /<nav class="main-nav" data-portal-nav data-portal-no-search/, path);
  }
  const stock = await (await fetch(`${await startSite(FULL())}/community-list`)).text();
  assert.doesNotMatch(stock, /<nav class="main-nav"[^>]*data-portal-no-search/, 'the search box stays by default');
  // a magnifier opens the hidden box (a link to /search without JavaScript), before the login menu
  const page = await (await fetch(`${base}/community-list`)).text();
  const tools = page.slice(page.indexOf('<div class="tools">'));
  assert.match(tools, /<a class="portal-search-toggle" href="\/search" data-quick-search-open data-placeholder="Wpisz, aby wyszukać tytuły, autorów, kolekcje…" data-placeholder-keys="[^"]*„\/”[^"]*" title="Szukaj \(\/\)" aria-label="Szukaj">/);
  if (tools.includes('login-menu')) {
    assert.ok(tools.indexOf('<a class="portal-search-toggle"') < tools.indexOf('<details class="menu login-menu'), 'the magnifier comes before the login menu');
  }
  assert.doesNotMatch(stock, /<a class="portal-search-toggle"/, 'no magnifier while the header has its box');
});

test('hero search: "Szukaj w:" before the scope, plain "Szukaj" without one', async () => {
  const withScope = await (await fetch(`${await startSite(FULL())}/`, { headers: { Cookie: 'plain_lang=en' } })).text();
  assert.match(withScope, /<\/svg>Search in:<\/button><span class="portal-scope"/);
  const without = await (await fetch(`${await startSite({ hero: { scope: false } })}/`)).text();
  assert.match(without, /<div class="portal-search-go"><button type="submit">[\s\S]*?<\/svg>Szukaj<\/button><\/div>/);
  assert.ok(!without.includes('portal-search-scope'));
});

test('the iplweb theme checks the contrast of the portal colours', () => {
  const names = contrastPairs(presetById('dspace').theme, 'light').map((p) => p.what);
  for (const what of ['utility bar text', 'banner eyebrow (portal)', 'open-access badges', 'generated covers (4)', 'call-to-action box button',
    'banner-coloured parts: text (portal)', 'banner-coloured parts: utility bar buttons (portal)', 'banner-coloured parts: box button (portal)',
    'banner search scope select (portal)', 'banner search button and scope focus ring (portal)', 'banner search scope options (portal)']) {
    assert.ok(names.includes(what), what);
  }
});

test('nav.phone "menu": one header row on a phone, the rest under a menu button (no JavaScript needed)', async () => {
  const portal = FULL();
  portal.nav.phone = 'menu';
  portal.topbar.scheme = true;
  const base = await startSite(portal);
  const page = await (await fetch(`${base}/community-list`)).text();
  assert.match(page, /<header class="site-header" data-portal-phone="menu"/);
  const buttons = page.match(/<div class="portal-phone-buttons">[\s\S]*?<\/details>\s*<\/div>/)[0];
  assert.match(buttons, /<a class="portal-phone-search" href="\/search" data-portal-phone-search title="Szukaj" aria-label="Szukaj">/, 'without JavaScript the search page');
  assert.match(buttons, /<details class="portal-phone-menu"><summary title="Menu" aria-label="Menu">/);
  assert.ok(page.indexOf('portal-phone-buttons') < page.indexOf('<nav class="main-nav"'), 'the buttons before the menu');
  // the utility bar's tools and links in the menu, before the end of the header
  const extra = page.match(/<div class="portal-phone-extra">[\s\S]*?<\/header>/)[0];
  assert.match(extra, /data-scheme-toggle/);
  assert.match(extra, /<nav class="portal-phone-links" aria-label="Więcej"><a href="https:\/\/example.org\/"/);
  assert.doesNotMatch(extra, /data-instant-region/, 'one instant region per page');
  const bundle = page.match(/<script src="([^"]+)" defer><\/script>/)?.[1];
  assert.ok(bundle, 'the script bundle');
  assert.match(await (await fetch(new URL(bundle, base))).text(), /\[data-portal-phone-search\]/, 'the script of the search button and Escape');
  const css = readFileSync(new URL('../contrib/plugins/iplweb-portal/portal.css', import.meta.url), 'utf8');
  assert.match(css, /\.site-header\[data-portal-phone="menu"\]:not\(:has\(\.portal-phone-menu\[open\]\)\) :is\(\.main-nav, \.quick-search, \.tools, \.portal-phone-extra\) \{ display: none; \}/);
  assert.match(css, /\.portal-topbar:has\(\+ \.site-header\[data-portal-phone="menu"\]\) \{ display: none; \}/);

  const stock = await (await fetch(`${await startSite(FULL())}/community-list`)).text();
  assert.doesNotMatch(stock, /<header class="site-header" data-portal-phone|<div class="portal-phone-(buttons|extra)">/, '"stack" by default: nothing changes');
  assert.match(validatePortal({ nav: { phone: 'drawer' } }).errors.join(), /nav\.phone/);
  assert.equal(validatePortal({ nav: {} }).config.nav.phone, 'stack');
});

test('the Site\'s dspace.cms.portal replaces portal.json, without a restart; not valid JSON: the file', async () => {
  const base = await startSite({ hero: { title: 'Z pliku' }, communities: true });
  const home = async () => (await fetch(`${base}/`)).text();
  try {
    assert.match(await home(), /<h1 class="portal-title">Z pliku<\/h1>/);
    dspace.siteMetadata = { 'dspace.cms.portal': [{ value: JSON.stringify({ hero: { title: { pl: 'Z DSpace', en: 'From DSpace' } } }), language: null }] };
    let page = await home();
    assert.match(page, /<h1 class="portal-title">Z DSpace<\/h1>/);
    // the Site's configuration is the whole one: no cards without "communities"
    assert.doesNotMatch(page, /<ul class="portal-cards"/);
    dspace.siteMetadata = { 'dspace.cms.portal': [{ value: '{"hero": ', language: null }] };
    page = await home();
    assert.match(page, /<h1 class="portal-title">Z pliku<\/h1>/);
    assert.match(page, /<ul class="portal-cards"/);
  } finally {
    dspace.siteMetadata = {};
  }
});

test('stats.solr of the Site\'s configuration is ignored: the server\'s own (file, PORTAL_SOLR)', async () => {
  const { parsePortalJson } = await import('../contrib/plugins/iplweb-portal/source.mjs');
  const json = JSON.stringify({ stats: { counters: ['items', 'downloads'], solr: 'http://evil.example/solr' } });
  let r = parsePortalJson(json, { solr: null });
  assert.deepEqual(r.config.stats.counters, ['items']);
  assert.equal(r.config.stats.solr, null);
  r = parsePortalJson(json, { solr: 'http://solr:8983/solr/', solrCore: 'statistics' });
  assert.deepEqual(r.config.stats.counters, ['items', 'downloads']);
  assert.equal(r.config.stats.solr, 'http://solr:8983/solr');
  assert.equal(parsePortalJson('[1]', {}).config, null);
  assert.match(parsePortalJson('{', {}).errors[0], /not valid JSON/);
});

test('stats: the new counters, solr-needing ones left out without the server\'s Solr, onlineMinutes', () => {
  const all = ['online', 'items', 'collections', 'newThisYear', 'new30', 'downloads', 'downloadsTotal', 'views', 'viewsTotal'];
  let r = validatePortal({ stats: { counters: [...all, 'visitors'] } });
  assert.deepEqual(r.config.stats.counters, ['online', 'items', 'collections', 'newThisYear', 'new30'], 'the order kept');
  assert.ok(r.errors.some((e) => e.includes('unknown counter "visitors"')), r.errors.join('\n'));
  assert.ok(r.errors.some((e) => e.includes('"downloads", "downloadsTotal", "views", "viewsTotal" need "solr"')), r.errors.join('\n'));
  assert.equal(r.config.stats.onlineMinutes, ONLINE_MINUTES.default);
  assert.equal(r.config.stats.minimum.online, 2, 'online counts the visitor too');
  assert.equal(r.config.stats.minimum.items, 1);
  // from the Site: the server's Solr only
  r = validatePortal({ stats: { counters: all, solr: 'http://evil.example/solr' } }, { server: { solr: 'http://solr:8983/solr', solrCore: 'statistics' } });
  assert.deepEqual(r.config.stats.counters, all);
  assert.equal(r.config.stats.solr, 'http://solr:8983/solr');
  // minimum: a number for all, or per counter; onlineMinutes 5–60
  r = validatePortal({ stats: { counters: ['online', 'items'], minimum: 3, onlineMinutes: 30 } });
  assert.deepEqual(r.config.stats.minimum, { online: 3, items: 3 });
  assert.equal(r.config.stats.onlineMinutes, 30);
  assert.deepEqual(r.errors, []);
  r = validatePortal({ stats: { counters: ['online'], minimum: { online: 1 } } });
  assert.equal(r.config.stats.minimum.online, 1);
  for (const bad of [4, 61, 7.5, '15']) {
    r = validatePortal({ stats: { counters: ['online'], onlineMinutes: bad } });
    assert.equal(r.config.stats.onlineMinutes, 15, String(bad));
    assert.match(r.errors.join(), /stats.onlineMinutes: a whole number of minutes from 5 to 60/);
  }
  r = validatePortal({ stats: { labels: { online: { pl: 'czytelników w ostatnich {minutes} min', en: 'readers' }, nope: 'x' } } });
  assert.deepEqual(Object.keys(r.config.stats.labels), ['online']);
  assert.match(r.errors.join(), /stats.labels.nope ignored/);
});

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

test('online tracker: distinct visitors in a sliding window, robots skipped, salt of the day, memory capped', () => {
  let t = Date.UTC(2026, 11, 15, 10, 0);
  let salts = 0;
  const online = createOnlineTracker({ now: () => t, random: () => Buffer.from(`salt-${++salts}`) });
  assert.equal(online.record('10.0.0.1', BROWSER), true);
  online.record('10.0.0.1', BROWSER); // the same visitor again
  online.record('10.0.0.2', BROWSER);
  online.record('10.0.0.1', `${BROWSER} Edg/131`); // another browser of the same address
  assert.equal(online.count(15), 3);
  for (const ua of ['Googlebot/2.1 (+http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'curl/8.5.0',
    'python-requests/2.32', 'Mozilla/5.0 HeadlessChrome/120', 'facebookexternalhit/1.1', '', undefined]) {
    assert.equal(online.record('10.0.0.9', ua), false, String(ua));
    assert.ok(isBotAgent(ua));
  }
  assert.ok(!isBotAgent(BROWSER));
  assert.equal(online.count(15), 3, 'robots not counted');
  // the window slides: 10 minutes later the first two are still there in 15 minutes, not in 5
  t += 10 * 60_000;
  online.record('10.0.0.3', BROWSER);
  assert.equal(online.count(15), 4);
  assert.equal(online.count(5), 1);
  t += 6 * 60_000; // 16 minutes after the first ones
  assert.equal(online.count(15), 1);
  online.record('10.0.0.2', BROWSER); // seen again: counted again, once
  assert.equal(online.count(15), 2);
  // older than the longest window (60 minutes): forgotten
  t += 61 * 60_000;
  assert.equal(online.count(60), 0);
  assert.equal(online.size, 0);
  // a new day: a new salt (the same visitor gets another key)
  assert.equal(salts, 1);
  t = Date.UTC(2026, 11, 15, 23, 58);
  online.record('10.0.0.1', BROWSER);
  t = Date.UTC(2026, 11, 16, 0, 1);
  online.record('10.0.0.1', BROWSER);
  assert.equal(salts, 2);
  assert.equal(online.count(15), 2, 'not linked across days (counted twice around midnight)');
  // the cap: the oldest keys go first
  const small = createOnlineTracker({ now: () => t, cap: 100 });
  for (let i = 0; i < 250; i += 1) {
    small.record(`192.0.2.${i}`, BROWSER);
  }
  assert.equal(small.size, 100);
  assert.equal(small.count(15), 100);
});

test('stats: every new counter on the page (fake DSpace and statistics core), online after two visitors', async () => {
  const counters = ['online', 'items', 'collections', 'newThisYear', 'new30', 'downloads', 'downloadsTotal', 'views', 'viewsTotal'];
  const base = await startSite({ stats: { counters, solr: `${dspace.rest}/solr`, labels: { new30: { pl: 'nowości ({minutes} min online)', en: 'new' } } } });
  const visit = (ua, extra = {}) => fetch(`${base}/`, { headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': ua, ...extra } })
    .then((r) => r.text()).then((t) => t.replace(/[\u00a0\u202f]/g, ' '));
  // the first visitor alone: below the minimum of 2 (the visitor counts too)
  let page = await visit(BROWSER);
  assert.ok(!page.includes('teraz online'));
  // robots, scripts, files and fragments are not visitors
  await visit('Googlebot/2.1');
  await fetch(`${base}/`, { headers: { 'User-Agent': `${BROWSER} Other` } }); // no text/html in Accept
  await fetch(`${base}/robots.txt`, { headers: { Accept: 'text/html', 'User-Agent': `${BROWSER} Third` } });
  page = await visit(BROWSER);
  assert.ok(!page.includes('teraz online'), 'still one visitor');
  page = await visit(`${BROWSER} Second`);
  const year = new Date().getFullYear();
  const tiles = [...page.matchAll(/<div class="(portal-stat[^"]*)"><dt>([^<]*)<\/dt><dd>([^<]*)<\/dd><\/div>/g)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(tiles, [
    ['portal-stat portal-stat-online', 'teraz online', '2'],
    ['portal-stat', 'pozycji w repozytorium', '7 582'],
    ['portal-stat', 'kolekcji', '57'],
    ['portal-stat', `nowych pozycji w ${year} roku`, '318'],
    ['portal-stat', 'nowości (15 min online)', '23'],
    ['portal-stat', `pobrań w ${year} roku`, '184 300'],
    ['portal-stat', 'pobrań łącznie', '1 203 554'],
    ['portal-stat', `wyświetleń w ${year} roku`, '52 140'],
    ['portal-stat', 'wyświetleń łącznie', '391 022'],
  ]);
  assert.match(page, /<dl class="portal-stats-list" data-count="9">/);
  // the queries asked: accessioned since the 1st of January and in the last 30 days (the _dt field), item views (type:2)
  const asked = dspace.state.requests.map((r) => r.query.get('query') ?? r.query.get('q')).filter(Boolean);
  assert.ok(asked.includes(`dc.date.accessioned_dt:[${year}-01-01T00:00:00Z TO *]`));
  assert.ok(asked.includes('dc.date.accessioned_dt:[NOW/DAY-30DAYS TO *]'));
  assert.ok(asked.includes(`type:2 AND statistics_type:view AND -isBot:true AND time:[${year}-01-01T00:00:00Z TO NOW]`));
  const en = await visit(`${BROWSER} Second`, { Cookie: 'plain_lang=en' });
  for (const label of ['online now', 'collections', `new items in ${year}`, 'new', `downloads in ${year}`, 'downloads in total',
    `item views in ${year}`, 'item views in total']) {
    assert.ok(en.includes(`<dt>${label}</dt>`), label);
  }
});

test('stats: the grid wraps 5–8 tiles in even rows and clips the rules of the first row and column', () => {
  const css = readFileSync(new URL('../contrib/plugins/iplweb-portal/portal.css', import.meta.url), 'utf8');
  assert.match(css, /\.portal-stats-list:is\(\[data-count="7"\], \[data-count="8"\]\) \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.portal-stats \{[^}]*overflow: hidden/);
  assert.ok(!/\.portal-stat:first-child/.test(css), 'no first-child rule: a wrapped row starts with a clipped rule too');
});
