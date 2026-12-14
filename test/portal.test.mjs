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
import { MEASURE, validatePortal, WIDTH_STEPS } from '../contrib/plugins/iplweb-portal/config.mjs';
import {
  computePopular, groupQueries, isShowableQuery, lastSegment, popularCache, tagHref, termKey,
} from '../contrib/plugins/iplweb-portal/popular.mjs';
import { coverIndex, formatCount, initials, layoutAttributes } from '../contrib/plugins/iplweb-portal/index.mjs';
import { presetById } from '../contrib/themes/iplweb/engine/presets.mjs';
import { contrastPairs, renderTheme } from '../contrib/themes/iplweb/render.mjs';
import { portalDemo } from './e2e/portal-demo.mjs';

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
  const page = await (await fetch(`${base}/`)).text();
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
  assert.match(page, /localStorage.getItem\("plain-text-size"\)/);
  assert.match(page, /<a href="https:\/\/example.org\/" rel="noopener">Strona uczelni<span aria-hidden="true"> ↗<\/span>/);
  assert.match(page, /<a href="\/info\/feedback">Kontakt<\/a>/);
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
  assert.match(page, /<a class="portal-tag" href="\/search\?query=po%C5%BCary%20las%C3%B3w">pożary lasów<\/a>/);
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

const tags = (page) => [...page.matchAll(/<a class="portal-tag" href="([^"]*)">([^<]*)<\/a>/g)].map((m) => [m[2], m[1].replace(/&amp;/g, '&')]);

test('popular tags from the data: frequent search queries, then subjects (keywords before disciplines)', async () => {
  const solr = `${dspace.rest}/solr`;
  const page = await (await fetch(`${await startSite({ ...FULL(solr), popular: { size: 8, queries: ['z pliku'] } })}/`)).text();
  assert.deepEqual(tags(page), [
    // queries: grouped without case/diacritics (most common spelling shown), no bots,
    // no one-off, short or wildcard ones, none that find nothing ("xyzzy")
    ['ewakuacja', '/search?query=ewakuacja'],
    ['pożary lasów', '/search?query=po%C5%BCary%20las%C3%B3w'],
    ['wentylacja pożarowa', '/search?query=wentylacja%20po%C5%BCarowa'],
    ['ochrona ludności', '/search?query=ochrona%20ludno%C5%9Bci'],
    // subjects in the page's language (pl or untagged; "fire tactics" is en),
    // not repeating a query: free keywords first, then a discipline by its
    // last part, filtered by the whole value
    ['taktyka gaśnicza', '/search?f.subject=taktyka%20ga%C5%9Bnicza,equals'],
    ['ratownictwo medyczne', '/search?f.subject=ratownictwo%20medyczne,equals'],
    ['symulacje CFD', '/search?f.subject=symulacje%20CFD,equals'],
    ['inżynieria bezpieczeństwa', `/search?f.subject=${encodeURIComponent('Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa')},equals`],
  ]);
  const stats = dspace.state.requests.filter((r) => r.path === '/solr/statistics/select' && r.query.get('facet.field') === 'query').at(-1);
  assert.match(stats.query.get('q'), /statistics_type:search AND query:\[\* TO \*\] AND -isBot:true AND time:\[NOW\/DAY-90DAYS TO NOW\]/);

  // popular.exclude never shows a term, in any spelling; the statistics of popular.solr
  const excluded = await (await fetch(`${await startSite({ popular: { size: 3, exclude: ['EWAKUACJA', 'pozary lasow'], solr } })}/`)).text();
  assert.deepEqual(tags(excluded).map(([label]) => label), ['wentylacja pożarowa', 'ochrona ludności', 'taktyka gaśnicza']);

  // without preferKeywords the facet's order; without subjects only queries
  const order = await (await fetch(`${await startSite({ popular: { size: 6, subjects: true, preferKeywords: false, solr } })}/`)).text();
  assert.deepEqual(tags(order).map(([label]) => label).slice(4), ['inżynieria bezpieczeństwa', 'taktyka gaśnicza']);
  const queriesOnly = await (await fetch(`${await startSite({ popular: { size: 6, subjects: false, solr } })}/`)).text();
  assert.equal(tags(queriesOnly).length, 4);

  // the English page: the same queries, keywords tagged en (en_US too) or untagged
  const en = await (await fetch(`${await startSite({ ...FULL(solr), popular: { size: 8 } })}/`, { headers: { Cookie: 'plain_lang=en' } })).text();
  assert.deepEqual(tags(en).map(([label]) => label), ['ewakuacja', 'pożary lasów', 'wentylacja pożarowa', 'ochrona ludności',
    'fire tactics', 'evacuation', 'fire ventilation' /* en_US */, 'symulacje CFD' /* untagged */]);
});

test('popular tags: the configured list with source "manual", without data, or when both sources fail', async () => {
  const solr = `${dspace.rest}/solr`;
  const manual = await (await fetch(`${await startSite({ popular: { source: 'manual', queries: ['ewakuacja', 'pożary'], solr } })}/`)).text();
  assert.deepEqual(tags(manual).map(([label]) => label), ['ewakuacja', 'pożary']);
  // no statistics address: manual unless asked for; "auto" alone fills from the subjects
  assert.deepEqual(validatePortal({ popular: { queries: ['a'] } }).config.popular.source, 'manual');
  assert.deepEqual(validatePortal({ popular: true, stats: { solr } }).config.popular.source, 'auto');
  const subjectsOnly = await (await fetch(`${await startSite({ popular: { source: 'auto', size: 2 } })}/`)).text();
  assert.deepEqual(tags(subjectsOnly).map(([label]) => label), ['ewakuacja', 'taktyka gaśnicza']);
  // Solr unreachable, subjects off: the configured chips, the failure logged
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  let failed;
  try {
    failed = await (await fetch(`${await startSite({ popular: { queries: ['z pliku'], exclude: ['ukryte'], subjects: false, solr: 'http://127.0.0.1:9/solr' } })}/`)).text();
  } finally {
    console.error = original;
  }
  assert.deepEqual(tags(failed), [['z pliku', '/search?query=z%20pliku']]);
  assert.ok(errors.some((e) => /popular tags: statistics Solr http:\/\/127.0.0.1:9\/solr\/statistics: TypeError/.test(e)), errors.join('\n'));
  // an empty repository: no data yet, the configured chips
  const empty = await portalDemo(0, { empty: true });
  try {
    const page = await (await fetch(`${await startSite({ popular: { queries: ['z pliku'], solr: `${empty.rest}/solr` } }, { rest: empty.rest })}/`)).text();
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
  for (const q of ['', '*', '*:*', 'ab', 'dc.title:ogień', 'https://example.org', 'x'.repeat(41), '!!!']) {
    assert.equal(isShowableQuery(q), false, q);
  }
  assert.ok(isShowableQuery('COVID-19: skutki'));
  assert.deepEqual(groupQueries(['Pożar', 2, 'pozar', 1, 'POŻAR', 2, 'raz', 1, 'dwa razy', 2]), [
    { query: 'Pożar', key: 'pozar', count: 5 }, { query: 'dwa razy', key: 'dwa razy', count: 2 },
  ]);
  assert.deepEqual(groupQueries(['raz', 1], { minCount: 1 }).map((q) => q.query), ['raz']);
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

  // the statistics core mocked (fetch): one query, checked against Discovery
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ facet_counts: { facet_fields: { query: ['gaszenie', 3, 'nic', 2] } } }));
  try {
    const p = validatePortal({ popular: { size: 2, subjects: false, solr: 'http://solr:8983/solr' } }).config.popular;
    const found = { ...ctx, publicApi: { get: async (url) => ({ ok: true, body: { _embedded: { searchResult: { page: { totalElements: url.includes('query=nic') ? 0 : 4 } } } } }) } };
    assert.deepEqual((await computePopular(found, p, silent)).tags, [{ kind: 'query', label: 'gaszenie', value: 'gaszenie' }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('the configuration: unsafe links, unknown parts and icons are reported and left out', () => {
  const { config, errors } = validatePortal({
    topbar: { links: [{ label: 'x', href: 'javascript:alert(1)' }, { label: 'ok', href: '/a' }] },
    communities: { icons: { A: 'nope' } },
    stats: { counters: ['items', 'downloads', 'bogus'] },
    nav: { hide: ['statistics'] },
    whatever: 1,
    $comment: 'fine',
  });
  assert.deepEqual(config.topbar.links.map((l) => l.href), ['/a']);
  assert.deepEqual(config.communities.icons, {});
  assert.deepEqual(config.stats.counters, ['items'], 'downloads need solr');
  assert.deepEqual(config.nav.hide, [], 'a path starts with /');
  assert.equal(errors.length, 6, errors.join('\n'));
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
  }
  const stock = await (await fetch(`${await startSite(FULL())}/`)).text();
  assert.doesNotMatch(stock.match(/<html\b[^>]*>/)[0], /data-portal-|style=/, 'nothing without layout');
  assert.doesNotMatch(stock, /class="portal-topbar[^"]*portal-large|<nav class="main-nav"[^>]*data-portal-size/);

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
